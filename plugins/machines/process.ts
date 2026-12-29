import { environment, windows, type ExecResult } from "puggle";

/** The end of a long output is what counts. */
export const kept = (output: string) => (output.length > 4 * 1024 * 1024 ? output.slice(-2 * 1024 * 1024) : output);

/** Runs a command, stdout and stderr together, passing output on as it comes. Its whole group ends with it. */
export async function exec(
	command: string[],
	cwd: string | undefined,
	options: { timeout?: number; signal?: AbortSignal; onOutput?(text: string): void } = {},
): Promise<ExecResult> {
	const child = Bun.spawn(command, {
		cwd,
		env: await environment(),
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
		detached: !windows,
		windowsHide: true,
	});
	let output = "";
	let ended: ExecResult["ended"] = "exited";
	const kill = () => {
		if (windows)
			return void Bun.spawn(["taskkill", "/T", "/F", "/PID", String(child.pid)], {
				stdio: ["ignore", "ignore", "ignore"],
				windowsHide: true,
			});
		try {
			process.kill(-child.pid, "SIGKILL");
		} catch {
			child.kill("SIGKILL");
		}
	};
	const stop = (why: ExecResult["ended"]) => () => {
		ended = why;
		kill();
	};
	const timer = options.timeout ? setTimeout(stop("timeout"), options.timeout) : undefined;
	const cancel = stop("cancelled");
	options.signal?.addEventListener("abort", cancel, { once: true });
	if (options.signal?.aborted) cancel();
	const pump = async (stream: ReadableStream<Uint8Array>) => {
		const decoder = new TextDecoder();
		for await (const chunk of stream) {
			const text = decoder.decode(chunk, { stream: true });
			output = kept(output + text);
			options.onOutput?.(text);
		}
	};
	const pumps = Promise.all([pump(child.stdout), pump(child.stderr)]).catch(() => {});
	const code = await child.exited;
	// A background process may hold the pipes open after the shell ended: wait for it only briefly.
	await Promise.race([pumps, Bun.sleep(250)]);
	clearTimeout(timer);
	options.signal?.removeEventListener("abort", cancel);
	return { output, code: ended === "exited" ? (child.signalCode ? null : code) : null, ended };
}
