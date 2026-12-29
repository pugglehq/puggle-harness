/** The Bun the app carries: downloaded from its makers, checked, and kept in .cache/. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const version = "1.5.0";
export async function fetchBun(): Promise<string> {
	const windows = process.platform === "win32";
	const name = `bun-${windows ? "windows" : process.platform}-${process.arch === "arm64" ? "aarch64" : "x64"}`;
	const cache = join(import.meta.dir, "../.cache/bun", version);
	const program = join(cache, name, windows ? "bun.exe" : "bun");
	if (existsSync(program)) return program;
	mkdirSync(cache, { recursive: true });
	const get = async (file: string) => {
		const r = await fetch(`https://github.com/oven-sh/bun/releases/download/bun-v${version}/${file}`);
		if (!r.ok) throw new Error(`${file}: ${r.status}`);
		return r.bytes();
	};
	const [zip, sums] = await Promise.all([get(`${name}.zip`), get("SHASUMS256.txt")]);
	const wanted = new TextDecoder()
		.decode(sums)
		.split("\n")
		.find((l) => l.endsWith(`  ${name}.zip`))
		?.split(" ")[0];
	if (!wanted || wanted !== createHash("sha256").update(zip).digest("hex")) throw new Error(`${name}.zip does not match its checksum`);
	writeFileSync(join(cache, "bun.zip"), zip);
	// Windows has no unzip, and its tar reads zip files.
	const r = Bun.spawnSync(
		windows
			? ["C:\\Windows\\System32\\tar.exe", "-xf", join(cache, "bun.zip"), "-C", cache]
			: ["unzip", "-qo", join(cache, "bun.zip"), "-d", cache],
	);
	if (r.exitCode || !existsSync(program)) throw new Error("unzip failed");
	return program;
}
