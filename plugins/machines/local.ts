import { existsSync, realpathSync } from "node:fs";
import { chmod, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { bash, decode, findProgram, newId, run, shellPath, windows, type Machine } from "puggle";
import { exec } from "./process.ts";

const shell = async () => (windows ? [(await findProgram("pwsh")) ?? "powershell.exe", "-NoLogo"] : [process.env.SHELL ?? "/bin/sh", "-l"]);
const check = (folder: string) => {
	if (!existsSync(folder)) throw new Error(`the folder ${folder} does not exist`);
};

export const local = (): Machine => ({
	id: "local",
	title: "This device",
	path: (folder, path) => (path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : resolve(folder, path)),
	async exec(folder, command, options) {
		check(folder);
		return exec([await bash(), "-c", command], folder, options);
	},
	async run(folder, command, input) {
		check(folder);
		return run([await bash(), "-c", command], { cwd: folder, input });
	},
	async read(path) {
		const info = await stat(path);
		if (info.isDirectory()) throw new Error(`${path} is a folder`);
		if (info.size > 50 * 1024 * 1024) throw new Error(`${path} is larger than 50 MB`);
		return Bun.file(path).bytes();
	},
	/** Through a temporary file, so a crash never leaves half a file. */
	async write(path, bytes) {
		// Writing through a link changes its target, and keeps the link.
		const target = existsSync(path) ? realpathSync(path) : path;
		await mkdir(dirname(target), { recursive: true });
		const draft = join(dirname(target), `.${newId()}.tmp`);
		try {
			await Bun.write(draft, bytes);
			if (existsSync(target)) await chmod(draft, (await stat(target)).mode);
			await rename(draft, target);
		} catch (error) {
			await rm(draft, { force: true });
			throw error;
		}
	},
	async list(path) {
		const rows = await readdir(path, { withFileTypes: true });
		return sorted(
			await Promise.all(
				rows.map(async (r) => ({
					name: r.name,
					dir:
						r.isDirectory() ||
						(r.isSymbolicLink() &&
							(await stat(join(path, r.name)).then(
								(s) => s.isDirectory(),
								() => false,
							))),
				})),
			),
		);
	},
	files: async (folder) => listFiles(async (command) => run([await bash(), "-c", command], { cwd: folder }), !!(await findProgram("rg"))),
	async terminal(folder) {
		check(folder);
		return { command: await shell(), cwd: folder, env: { PATH: await shellPath() } };
	},
});

export const sorted = (rows: { name: string; dir: boolean }[]) =>
	rows.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
export async function listFiles(run: (command: string) => Promise<Uint8Array>, rg = false): Promise<string[]> {
	const find = "find . -type f -not -path '*/.git/*' -not -path '*/node_modules/*' | head -60000";
	const text = decode(
		await run(
			rg
				? `rg --files --hidden -g '!.git' | head -60000`
				: `git -c core.quotePath=false ls-files -co --exclude-standard 2>/dev/null || ${find}`,
		),
	);
	return text
		.split("\n")
		.filter(Boolean)
		.map((l) => l.replace(/^\.\//, ""));
}
