import { createServer } from "node:net";
import { posix } from "node:path";
import { decode, environment, findProgram, quote, run, shellPath, socketFolder, type Machine } from "puggle";
import { Helper, Lost, Unsupported } from "./helper.ts";
import { listFiles, sorted } from "./local.ts";
import { exec } from "./process.ts";

/** `ssh` reads a host that starts with a dash as an option. */
function check(box: string) {
	if (!box || box.startsWith("-") || /\s/.test(box)) throw new Error(`not an SSH host: ${box}`);
}

function options(): string[] {
	// One connection for all calls, kept a while after the last, and given up when the network is gone.
	const shared = (() => {
		try {
			return ["-o", "ControlMaster=auto", "-o", "ControlPersist=120", "-o", `ControlPath=${socketFolder()}/%C`];
		} catch {
			return [];
		}
	})();
	return ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3", ...shared];
}

async function program(): Promise<string> {
	const found = await findProgram("ssh");
	if (!found) throw new Error("ssh is not installed");
	return found;
}

/** Any host your `ssh` reaches without a password: with the helper, or, where it cannot run, with plain commands. */
export function ssh(
	box: string,
	helpers: { folder: string; wanted(): boolean },
): Machine & { close(): void; how(): Promise<"helper" | "plain"> } {
	check(box);
	const line = (folder: string, command: string) => [
		"-T",
		...options(),
		"--",
		box,
		`cd ${quote(folder)} && exec bash -c ${quote(command)}`,
	];
	const plain = {
		run: (folder: string, command: string, input?: Uint8Array) => run(["ssh", ...line(folder, command)], { input }),
		async list(path: string) {
			const text = decode(await plain.run("/", `ls -1Ap -- ${quote(path)}`));
			return text
				.split("\n")
				.filter(Boolean)
				.map((l) => ({ name: l.replace(/\/$/, ""), dir: l.endsWith("/") }));
		},
	};
	let open: Promise<Helper | null> | null = null;
	/** A host that cannot run it is asked again after a while: someone may have changed it. */
	let not = 0;
	const helper = (): Promise<Helper | null> => {
		if (!helpers.wanted() || Date.now() < not) return Promise.resolve(null);
		return (open ??= program()
			.then((p) => Helper.connect([p, "-T", ...options(), "--", box], helpers.folder, () => (open = null)))
			.catch((error) => {
				open = null;
				if (!(error instanceof Unsupported)) throw error;
				console.error(`${box}: ${error.message}: using plain ssh`);
				not = Date.now() + 600_000;
				return null;
			}));
	};
	/** Asks the helper, once more on a new connection when the old one was gone. What may have begun is asked again only if twice does no harm. */
	const withHelper = async <T>(harmless: boolean, work: (h: Helper) => Promise<T>, without: () => Promise<T>): Promise<T> => {
		for (let again = false; ; again = true) {
			const h = await helper();
			if (!h) return without();
			try {
				return await work(h);
			} catch (error) {
				if (again || !(error instanceof Lost) || (error.sent && !harmless)) throw error;
			}
		}
	};
	return {
		id: `ssh:${box}`,
		title: box,
		path: (folder, path) => (path.startsWith("/") ? posix.normalize(path) : posix.join(folder, path)),
		exec: (folder, command, options) =>
			withHelper(
				false,
				(h) => h.exec(folder, command, options),
				async () => exec([await program(), ...line(folder, command)], undefined, options),
			),
		run: (folder, command, input) =>
			withHelper(
				false,
				(h) => h.run(folder, command, input),
				() => plain.run(folder, command, input),
			),
		read: (path) =>
			withHelper(
				true,
				(h) => h.read(path),
				() => plain.run("/", `cat -- ${quote(path)}`),
			),
		write: (path, bytes) =>
			withHelper(
				true,
				(h) => h.write(path, bytes),
				async () => {
					const file = quote(path);
					await plain.run("/", `mkdir -p -- "$(dirname -- ${file})" && cat > ${file}`, bytes);
				},
			),
		list: async (path) =>
			sorted(
				await withHelper(
					true,
					(h) => h.list(path),
					() => plain.list(path),
				),
			),
		files: (folder) =>
			withHelper(
				true,
				(h) => h.files(folder),
				() => listFiles((command) => plain.run(folder, command)),
			),
		async terminal(folder) {
			return {
				command: [await program(), "-t", ...options(), "--", box, `cd ${quote(folder)} && exec "\${SHELL:-sh}" -l`],
				env: { PATH: await shellPath() },
			};
		},
		close: () => void open?.then((h) => h?.close()).catch(() => {}),
		how: async () => ((await helper()) ? "helper" : "plain"),
	};
}

export async function forward(box: string, port: number) {
	check(box);
	if (!(port > 0 && port < 65536)) throw new Error(`not a port: ${port}`);
	const local = await new Promise<number>((resolve, reject) => {
		const s = createServer()
			.on("error", reject)
			.listen(0, "127.0.0.1", () => {
				const { port: free } = s.address() as { port: number };
				s.close(() => resolve(free));
			});
	});
	const child = Bun.spawn(
		[
			await program(),
			"-N",
			"-o",
			"BatchMode=yes",
			"-o",
			"ExitOnForwardFailure=yes",
			"-L",
			`127.0.0.1:${local}:127.0.0.1:${port}`,
			"--",
			box,
		],
		{ stdin: "ignore", stdout: "ignore", stderr: "pipe", env: await environment() },
	);
	for (let i = 0; i < 100; i++) {
		if (child.exitCode !== null) throw new Error((await new Response(child.stderr).text()).trim() || "ssh ended");
		try {
			(await Bun.connect({ hostname: "127.0.0.1", port: local, socket: { data() {} } })).end();
			return { id: String(local), url: `http://127.0.0.1:${local}`, close: () => child.kill() };
		} catch {
			await Bun.sleep(100);
		}
	}
	child.kill();
	throw new Error("no connection in 10 seconds");
}
