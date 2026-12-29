/**
 * Compiles the helper for SSH hosts, for Linux and macOS on both kinds of processors: `bun run helper`.
 * It needs Rust with these targets. The results are in git, so building the app needs no Rust.
 */
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const from = join(root, "helper");
const to = join(root, "plugins/machines/helper");
/** `uname -sm` there, and Rust's name for it. */
const targets: Record<string, string> = {
	"Linux-x86_64": "x86_64-unknown-linux-musl",
	"Linux-aarch64": "aarch64-unknown-linux-musl",
	"Darwin-arm64": "aarch64-apple-darwin",
	"Darwin-x86_64": "x86_64-apple-darwin",
};

/** Of the sources: a test compares it, so nobody forgets to compile. */
export const sourceHash = () =>
	createHash("sha256")
		.update(readFileSync(join(from, "Cargo.toml")))
		.update(readFileSync(join(from, "src/main.rs")))
		.digest("hex");

if (import.meta.main) {
	mkdirSync(to, { recursive: true });
	for (const [name, target] of Object.entries(targets)) {
		const linux = target.includes("linux");
		const r = Bun.spawnSync(["cargo", "build", "--release", "--target", target], {
			cwd: from,
			stdio: ["ignore", "inherit", "inherit"],
			// Rust links Linux programs itself; its own C library is in them, so they run on any Linux.
			env: {
				...process.env,
				CARGO_TARGET_DIR: join(root, "build/helper"),
				MACOSX_DEPLOYMENT_TARGET: "11.0",
				...(linux && {
					[`CARGO_TARGET_${target.toUpperCase().replaceAll("-", "_")}_LINKER`]: "rust-lld",
					RUSTFLAGS: "-C link-self-contained=yes -C target-feature=+crt-static",
				}),
			},
		});
		if (r.exitCode) throw new Error(`${target} does not build: rustup target add ${target}`);
		copyFileSync(join(root, "build/helper", target, "release/helper"), join(to, name));
		chmodSync(join(to, name), 0o755);
	}
	writeFileSync(join(to, "SOURCE"), sourceHash());
	for (const f of readdirSync(to)) console.log(f, readFileSync(join(to, f)).length);
}
