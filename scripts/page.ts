/** Builds the window's page into a folder: index.html, main.js and styles.css. */
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
export async function buildPage(out: string) {
	rmSync(out, { recursive: true, force: true });
	mkdirSync(out, { recursive: true });
	const result = await Bun.build({
		entrypoints: [join(root, "page/main.tsx")],
		outdir: out,
		target: "browser",
		format: "esm",
		splitting: true,
		minify: true,
		define: { "process.env.NODE_ENV": '"production"' },
		naming: { entry: "[name].js", chunk: "[name]-[hash].js" },
	});
	if (!result.success) throw new AggregateError(result.logs, "the page does not build");
	for (const file of ["index.html", "styles.css"]) cpSync(join(root, "page", file), join(out, file));
}
if (import.meta.main) await buildPage(process.argv[2] ?? join(root, "build/page"));
