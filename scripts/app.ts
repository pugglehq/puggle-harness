/**
 * Builds the app for the system it runs on: `bun run app`. macOS gets an .app, Windows an installer, Linux a .deb and a
 * .rpm; `--bundles dmg` or another of Tauri's kinds chooses.
 * They are in build/window/release/bundle.
 */
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { build } from "../engine/kernel.ts";
import { fetchBun } from "./bun.ts";
import { buildPage } from "./page.ts";

const root = join(import.meta.dir, "..");
const app = JSON.parse(readFileSync(join(root, "app.config.json"), "utf8"));
const { version, dependencies } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const resources = join(root, "build/resources");
const target = join(root, "build/window");
export const program = join(target, "debug", process.platform === "win32" ? `${app.slug}.exe` : app.slug);

/** What Tauri reads. The names are app.config.json's. */
function configure() {
	writeFileSync(
		join(root, "app/tauri.conf.json"),
		JSON.stringify(
			{
				productName: app.name,
				mainBinaryName: app.slug,
				version,
				identifier: app.identifier,
				// The page is a file beside the engine: app/src/schemes.rs serves it, with a policy of its own.
				app: { windows: [], security: { csp: null } },
				bundle: {
					active: true,
					category: "DeveloperTool",
					shortDescription: "A hackable app for coding agents",
					publisher: app.name,
					icon: ["32x32.png", "128x128.png", "128x128@2x.png", "icon.icns", "icon.ico"].map((f) => `icon/${f}`),
					resources: { "../build/resources/": "app/" },
					macOS: {
						minimumSystemVersion: "26.0",
						signingIdentity: process.env.PUGGLE_SIGN ?? "-",
						files: { "Resources/Assets.car": "icon/Assets.car" },
					},
					windows: { nsis: { installMode: "currentUser" } },
					linux: { deb: { recommends: ["git", "openssh-client", "libsecret-1-0"] } },
				},
			},
			null,
			"\t",
		),
	);
	mkdirSync(resources, { recursive: true });
}
const run = async (command: string[], cwd: string) => {
	const child = Bun.spawn(command, { cwd, stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, CARGO_TARGET_DIR: target } });
	if (await child.exited) throw new Error(`${command.join(" ")} failed`);
};
export async function buildWindow() {
	configure();
	await run(["cargo", "build", "--quiet"], join(root, "app"));
	cpSync(join(target, "debug", process.platform === "win32" ? "window.exe" : "window"), program);
}

async function gather() {
	rmSync(resources, { recursive: true, force: true });
	for (const folder of ["bin", "engine"]) mkdirSync(join(resources, folder), { recursive: true });
	await buildPage(join(resources, "page"));
	const engine = await Bun.build({ entrypoints: [join(root, "engine/main.ts")], outdir: join(resources, "engine"), target: "bun" });
	if (!engine.success) throw new AggregateError(engine.logs, "the engine does not build");
	const bun = await fetchBun();
	cpSync(bun, join(resources, "bin", basename(bun)));
	cpSync(join(root, "app.config.json"), join(resources, "app.config.json"));

	// The plugins: their sources, to read and copy, and each already built.
	const plugins = join(resources, "plugins");
	cpSync(join(root, "plugins"), plugins, { recursive: true });
	for (const name of readdirSync(plugins)) {
		const made = join(root, "build/plugins");
		const { engine, page, hash } = await build({ name, path: join(root, "plugins", name), layer: "builtin" } as any, made);
		mkdirSync(join(plugins, name, "dist"));
		const files = { engine: engine && basename(engine), page, hash: hash.split(":").pop() };
		for (const file of [files.engine, files.page]) if (file) cpSync(join(made, "build", file), join(plugins, name, "dist", file));
		writeFileSync(join(plugins, name, "dist/build.json"), JSON.stringify(files));
	}
	const packages = join(root, "node_modules");
	cpSync(join(packages, "@silvia-odwyer/photon/photon_rs_bg.wasm"), join(plugins, "images/photon.wasm"));
	cpSync(join(packages, "quickjs-wasi/quickjs.wasm"), join(plugins, "codemode/quickjs.wasm"));
	// The packages the plugins use, for someone's own copy of one.
	for (const name of Object.keys(dependencies))
		if (!name.startsWith("react")) cpSync(join(packages, name), join(resources, "node_modules", name), { recursive: true });
	for (const folder of ["docs", "examples"]) cpSync(join(root, folder), join(resources, folder), { recursive: true });
	mkdirSync(join(resources, "types"));
	for (const folder of ["engine", "page"]) cpSync(join(root, folder), join(resources, "types", folder), { recursive: true });
	// What a plugin's own types are checked against: the packages the sources are checked with. bun-types' docs and
	// nothing else are left out.
	const typed = join(resources, "types", "node_modules");
	for (const name of ["bun-types", "csstype", "undici-types", "@types/node", "@types/react", "@types/react-dom", "@types/trusted-types"]) {
		cpSync(join(packages, name), join(typed, name), { recursive: true, filter: (from) => !/[\\/]docs([\\/]|$)/.test(from) });
	}
}

if (import.meta.main) {
	const began = performance.now();
	configure();
	await gather();
	const given = process.argv.indexOf("--bundles");
	const bundles = given > 0 ? process.argv[given + 1] : ({ darwin: "app", win32: "nsis" }[process.platform as string] ?? "deb,rpm");
	await run([process.execPath, "x", "tauri", "build", "--bundles", bundles], join(root, "app"));
	const made = join(target, "release/bundle");
	if (bundles.split(",").includes("app")) {
		const r = Bun.spawnSync(["codesign", "--verify", "--strict", join(made, "macos", `${app.name}.app`)]);
		if (r.exitCode) throw new Error(r.stderr.toString());
	}
	console.log(`${made} (${Math.round((performance.now() - began) / 1000)} s)`);
}
