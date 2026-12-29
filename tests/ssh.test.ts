/** SSH hosts, against a real sshd on this device that lives for the test. It touches no key or setting of the person's. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sourceHash } from "../scripts/helper.ts";
import { world } from "./world.ts";

const sshd = "/usr/sbin/sshd";
const can = existsSync(sshd);
let folder: string;
let server: ReturnType<typeof Bun.spawn>;
let w: Awaited<ReturnType<typeof world>>;
const oldPath = process.env.PATH;

beforeAll(async () => {
	if (!can) return;
	folder = mkdtempSync("/tmp/hns-ssh-");
	for (const name of ["bin", "project"]) mkdirSync(join(folder, name));
	const run = (cmd: string[], cwd = folder) => {
		const r = Bun.spawnSync(cmd, { cwd });
		if (r.exitCode) throw new Error(r.stderr.toString());
	};
	for (const name of ["host", "id"]) run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", join(folder, name)]);
	copyFileSync(join(folder, "id.pub"), join(folder, "allowed"));
	const probe = Bun.serve({ port: 0, fetch: () => new Response() });
	const { port } = probe;
	await probe.stop(true);
	writeFileSync(
		join(folder, "sshd.conf"),
		`Port ${port}\nListenAddress 127.0.0.1\nHostKey ${folder}/host\nAuthorizedKeysFile ${folder}/allowed\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nUsePAM no\nStrictModes no\nPidFile none\n`,
	);
	const begin = () => Bun.spawn([sshd, "-D", "-e", "-f", join(folder, "sshd.conf")], { stdio: ["ignore", "ignore", "ignore"] });
	writeFileSync(
		join(folder, "config"),
		`Host testbox\n HostName 127.0.0.1\n Port ${port}\n IdentityFile ${folder}/id\n IdentitiesOnly yes\n UserKnownHostsFile ${folder}/known\n StrictHostKeyChecking accept-new\n`,
	);
	writeFileSync(join(folder, "bin/ssh"), `#!/bin/sh\nexec /usr/bin/ssh -F ${folder}/config "$@"\n`);
	// The helper goes into a cache folder of the test's own.
	writeFileSync(join(folder, "sshd.conf"), `${readFileSync(join(folder, "sshd.conf"), "utf8")}SetEnv XDG_CACHE_HOME=${folder}/cache\n`);
	chmodSync(join(folder, "bin/ssh"), 0o755);
	writeFileSync(join(folder, "project/a.txt"), "one\n");
	for (const args of [
		["init", "-q"],
		["add", "."],
		["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first"],
	])
		run(["git", ...args], join(folder, "project"));
	writeFileSync(join(folder, "project/a.txt"), "one\ntwo\n");
	server = begin();
	process.env.PUGGLE_PATH = `${folder}/bin:${oldPath}`;
	w = await world();
});
afterAll(async () => {
	if (!can) return;
	Bun.spawnSync([join(folder, "bin/ssh"), "-o", `ControlPath=/tmp/hns-${process.getuid!()}/%C`, "-O", "exit", "testbox"], {
		stderr: "ignore",
	});
	await w?.[Symbol.asyncDispose]();
	server.kill();
	process.env.PUGGLE_PATH = oldPath;
	rmSync(folder, { recursive: true, force: true });
});

test("the compiled helper is of the sources", () => {
	expect(readFileSync(join(import.meta.dir, "../plugins/machines/helper/SOURCE"), "utf8")).toBe(sourceHash());
});

for (const how of ["helper", "plain"])
	test.skipIf(!can)(
		`files, git, terminals and ports on an SSH host: ${how}`,
		async () => {
			const { call } = w;
			await call("settings.set", { key: "sshHelper", value: how === "helper" });
			rmSync(join(folder, "project/sp ace"), { recursive: true, force: true });
			for (let i = 0; ; i++) {
				const r = await call("machine.check", { machine: "ssh:testbox" }).catch((e) => e);
				if (r.home) break;
				if (i === 20) throw r;
				await Bun.sleep(100);
			}
			expect((await call("machine.check", { machine: "ssh:testbox" })).how).toBe(how);
			expect(existsSync(join(folder, "cache/puggle"))).toBe(true);
			const { id: sessionId } = await call("session.create", {
				spaceId: w.kernel.store.spaces()[0].id,
				folder: join(folder, "project"),
				machine: "ssh:testbox",
				provider: "test",
				model: "m",
			});
			const path = "sp ace/it's $HOME.txt";
			await call("files.write", { sessionId, path, text: "über ssh\n" });
			expect((await call("files.read", { sessionId, path })).text).toBe("über ssh\n");
			expect(readFileSync(join(folder, "project", path), "utf8")).toBe("über ssh\n");
			expect((await call("files.list", { sessionId, path: "." })).map((r: any) => r.name)).toEqual([".git", "sp ace", "a.txt"]);
			expect(await call("files.find", { sessionId, text: "it's" })).toEqual([path]);
			const changes = await call("vcs.changes", { sessionId });
			expect(changes.diff).toContain("+two");
			expect(changes.files.map((f: any) => f.path).sort()).toEqual(["a.txt", path]);

			const id = await call("terminal.open", { sessionId, rows: 24, cols: 80 });
			await call("terminal.write", { id, text: "pwd; echo $((40+2))x\n" });
			let text = "";
			for (let i = 0; i < 100 && !text.includes("42x"); i++) {
				await Bun.sleep(100);
				text = Buffer.from(await call("terminal.scrollback", { id }), "base64").toString();
			}
			expect(text).toMatch(/project[\s\S]*42x/);

			const web = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("through") });
			const f = await call("forward.open", { host: "testbox", port: web.port });
			expect(await (await fetch(f.url)).text()).toBe("through");
			await call("forward.close", { id: f.id });
			await Bun.sleep(300);
			expect(fetch(f.url)).rejects.toThrow();
			await web.stop(true);
			expect(call("machine.check", { machine: "ssh:-oProxyCommand=touch /tmp/x" })).rejects.toThrow("not an SSH host");
		},
		60_000,
	);

test.skipIf(!can)(
	"the helper: stops reach the host, many at once, large files, a lost connection",
	async () => {
		await w.call("settings.set", { key: "sshHelper", value: true });
		const { ssh } = await import("../plugins/machines/ssh.ts");
		const machine = ssh("testbox", { folder: join(import.meta.dir, "../plugins/machines/helper"), wanted: () => true });
		const project = join(folder, "project");
		const alive = (mark: string) => Bun.spawnSync(["pgrep", "-f", mark]).exitCode === 0;

		// Stopped here means ended there, children too.
		const controller = new AbortController();
		let seen = "";
		const long = machine.exec(project, "echo started; (sleep 71.5 & sleep 71.5) ", {
			signal: controller.signal,
			onOutput: (t) => (seen += t),
		});
		while (!seen.includes("started")) await Bun.sleep(10);
		expect(alive("sleep 71.5")).toBe(true);
		controller.abort();
		expect(await long).toMatchObject({ ended: "cancelled", code: null, output: "started\n" });
		await Bun.sleep(100);
		expect(alive("sleep 71.5")).toBe(false);
		expect(await machine.exec(project, "sleep 5", { timeout: 150 })).toMatchObject({ ended: "timeout" });
		const at = Date.now();
		expect(await machine.exec(project, "echo é; sleep 3 & exit 3")).toMatchObject({ ended: "exited", code: 3, output: "é\n" });
		expect(Date.now() - at).toBeLessThan(1500);

		const big = new Uint8Array(20 * 1024 * 1024).map((_, i) => (i * 7) ^ (i >> 9));
		await machine.write(join(project, "big.bin"), big);
		expect(Bun.hash(await machine.read(join(project, "big.bin")))).toBe(Bun.hash(big));
		rmSync(join(project, "big.bin"));
		const began = performance.now();
		const all = await Promise.all(Array.from({ length: 300 }, () => machine.read(join(project, "a.txt"))));
		console.log("300 files over ssh:", Math.round(performance.now() - began), "ms");
		expect(all.every((b) => b.length === 8)).toBe(true);
		expect(machine.read(join(project, "none"))).rejects.toThrow("none");
		expect(machine.run(project, "echo no >&2; exit 1")).rejects.toThrow("no");
		expect(new TextDecoder().decode(await machine.run(project, "wc -c", big))).toContain(String(big.length));

		// The connection breaks: what ran there ends, what waited here fails, and the next call connects again.
		const lost = machine.exec(project, "sleep 72.5");
		while (!alive("sleep 72.5")) await Bun.sleep(20);
		Bun.spawnSync([join(folder, "bin/ssh"), "-o", `ControlPath=/tmp/hns-${process.getuid!()}/%C`, "-O", "exit", "testbox"], {
			stderr: "ignore",
		});
		expect(lost).rejects.toThrow("lost");
		for (let i = 0; i < 100 && alive("sleep 72.5"); i++) await Bun.sleep(50);
		expect(alive("sleep 72.5")).toBe(false);
		expect(new TextDecoder().decode(await machine.read(join(project, "a.txt")))).toBe("one\ntwo\n");
		machine.close();

		// A host that cannot run it is served all the same.
		const poor = ssh("testbox", { folder: join(folder, "nothing-here"), wanted: () => true });
		expect(await poor.how()).toBe("plain");
		expect(new TextDecoder().decode(await poor.read(join(project, "a.txt")))).toBe("one\ntwo\n");
	},
	60_000,
);
