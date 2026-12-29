import { existsSync } from "node:fs";
import { join } from "node:path";
import { QuickJS } from "quickjs-wasi";
import { Agent, definePlugin, errorText, tail, textOf, type Tool } from "puggle";

const LEFT_OUT = new Set(["run_script", "handoff"]);

export default definePlugin((host) => {
	let module: Promise<WebAssembly.Module> | undefined;
	const wasm = () =>
		(module ??= (async () => {
			const own = join(host.folder, "quickjs.wasm");
			return WebAssembly.compile(
				(await Bun.file(existsSync(own) ? own : Bun.resolveSync("quickjs-wasi/quickjs.wasm", host.folder)).bytes()) as BufferSource,
			);
		})());

	host.tool<{ code: string }>({
		name: "run_script",
		description:
			"Run JavaScript that calls your other tools: `const text = await tools.read({ path })`. Each answers its text and throws when it fails. Loop, filter and combine here instead of making many calls; only what you `return` or `print()` comes back. No files, network or modules but through tools. `tools.names()` lists them.",
		parameters: {
			type: "object",
			properties: { code: { type: "string", description: "The body of an async function" } },
			required: ["code"],
		},
		async run({ code }, call) {
			const agent = host.use(Agent);
			const tools = new Map((await agent.tools(call.session)).filter((t) => !LEFT_OUT.has(t.name)).map((t): [string, Tool] => [t.name, t]));
			using vm = await QuickJS.create({ wasm: await wasm(), memoryLimit: 128 * 1024 * 1024 } as any);
			let printed = "";
			let steps = 0;
			let active = true;
			const settle = Promise.withResolvers<void>();
			const turn = () => {
				if (active) vm.executePendingJobs();
			};
			{
				using print = vm.newFunction("print", (...args) => {
					const line = `${args
						.map((a) => {
							const v = vm.dump(a);
							return typeof v === "string" ? v : JSON.stringify(v);
						})
						.join(" ")}\n`;
					printed += line;
					call.output(line);
					return vm.undefined;
				});
				vm.setProp(vm.global, "print", print);
				using invoke = vm.newFunction("__call", (...args) => {
					const [name, input] = [args[0].toString(), JSON.parse(args[1].toString())];
					const deferred = vm.newPromise();
					const tool = tools.get(name);
					const work = !tool
						? Promise.reject(new Error(`no tool ${name}`))
						: ++steps > 500
							? Promise.reject(new Error("a script makes at most 500 calls"))
							: agent.call(call.session, tool, `${call.callId}.${steps}`, input, call.signal);
					work.then(
						(r) => {
							if (!active) return;
							if (r.isError) deferred.reject(vm.newError(textOf(r.content)));
							else deferred.resolve(vm.newString(textOf(r.content)));
							turn();
						},
						(error) => {
							if (!active) return;
							deferred.reject(vm.newError(errorText(error)));
							turn();
						},
					);
					return deferred.handle;
				});
				vm.setProp(vm.global, "__call", invoke);
				using done = vm.newFunction("__done", (...args) => {
					const [ok, value] = [args[0].toString() === "true", args[1].toString()];
					if (ok) printed += value;
					else settle.reject(new Error(value));
					settle.resolve();
					return vm.undefined;
				});
				vm.setProp(vm.global, "__done", done);
			}
			const stop = () => settle.reject(new Error("Stopped by the person"));
			call.signal.addEventListener("abort", stop, { once: true });
			try {
				vm.evalCode(`globalThis.tools = new Proxy({}, { get: (_, name) => name === "names" ? () => ${JSON.stringify([...tools.keys()])} : (input = {}) => __call(String(name), JSON.stringify(input)) });
(async () => {\n${code}\n})().then((v) => __done(true, v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v, null, 1)), (e) => __done(false, e && e.stack ? e + "\\n" + e.stack : String(e)));`).dispose();
				turn();
				await settle.promise;
				return tail(printed).text || "(no output)";
			} catch (error) {
				return { content: `${printed}${errorText(error)}`, isError: true };
			} finally {
				active = false;
				call.signal.removeEventListener("abort", stop);
			}
		},
	});
});
