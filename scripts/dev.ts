/** The app from the sources, in a home of its own. Plugins, built-in ones too, reload as you save them. */
import { cpSync, rmSync, symlinkSync, watch } from "node:fs";
import { basename, join } from "node:path";
import { buildWindow, program } from "./app.ts";
import { fetchBun } from "./bun.ts";
import { buildPage } from "./page.ts";

const root = join(import.meta.dir, "..");
await buildWindow();
const home = process.env.PUGGLE_HOME ?? join(root, "build/home");
const here = join(root, "build/dev");
rmSync(here, { recursive: true, force: true });
await buildPage(join(here, "page"));
await Bun.build({ entrypoints: [join(root, "engine/main.ts")], outdir: join(here, "engine"), target: "bun" });
for (const [name, to] of [
	["plugins", join(root, "plugins")],
	["docs", join(root, "docs")],
])
	symlinkSync(to, join(here, name), "junction");
cpSync(join(root, "app.config.json"), join(here, "app.config.json"));
const bun = await fetchBun();
cpSync(bun, join(here, "bin", basename(bun)));
const child = Bun.spawn([program], {
	stdio: ["inherit", "inherit", "inherit"],
	env: { ...process.env, PUGGLE_RESOURCES: here, PUGGLE_HOME: home, PUGGLE_WATCH: "1", PUGGLE_INSPECT: "1" },
});
let timer: Timer | undefined;
watch(join(root, "page"), { recursive: true }, () => {
	clearTimeout(timer);
	timer = setTimeout(
		() =>
			void buildPage(join(here, "page")).then(
				() => console.log("page built: ⇧⌘R does not load it, open a new window (⇧⌘O)"),
				console.error,
			),
		100,
	);
});
process.exit(await child.exited);
