// Draws the app's icon and writes it in every form the systems want: bun run icon.
// macOS 26 gives an app its glass icon only when the drawing is a vector layer over the color, so the Mac's icon is
// the drawing alone, compiled by Xcode's actool. It is the one Puggle Browser has, upright.
// The results are in git: a normal build does not need Xcode.
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { puggle } from "../page/mascot.tsx";

const root = join(import.meta.dir, "..");
const icons = join(root, "app/icon");

const [black, white] = ["#0b0b0c", "#ffffff"];
/** The icons before this one are in design/icons. */
const glyph = `<g transform="translate(0 -14)">${puggle(white, black)}</g>`;
const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${body}</svg>\n`;

// A continuous corner, as systems draw their own.
const points = Array.from({ length: 360 }, (_, i) => {
	const at = (v: number) => (512 + 412 * Math.sign(v) * Math.abs(v) ** 0.4).toFixed(1);
	return `${at(Math.cos((i * Math.PI) / 180))} ${at(Math.sin((i * Math.PI) / 180))}`;
});
const run = (program: string, args: string[]) => {
	const r = Bun.spawnSync([program, ...args], {
		cwd: root,
		env: { DEVELOPER_DIR: "/Applications/Xcode.app/Contents/Developer", ...process.env },
	});
	if (r.exitCode) throw new Error(`${program}: ${r.stdout}${r.stderr}`);
};
const work = mkdtempSync(join(tmpdir(), "icon-"));
run("swiftc", ["-O", join(root, "scripts/svg.swift"), "-o", join(work, "svg")]);
/** A drawing as a PNG, by WebKit. */
const make = (name: string, body: string, out: string) => {
	writeFileSync(join(work, `${name}.svg`), svg(body));
	run(join(work, "svg"), [join(work, `${name}.svg`), out]);
};
make("icon", `<path d="M${points.join("L")}Z" fill="${black}"/>\n${glyph}`, join(work, "icon.png"));
run(process.execPath, ["x", "tauri", "icon", join(work, "icon.png"), "-o", work]);
for (const file of ["32x32.png", "128x128.png", "128x128@2x.png", "icon.icns", "icon.ico"]) cpSync(join(work, file), join(icons, file));

const layers = join(work, "AppIcon.icon/Assets");
mkdirSync(layers, { recursive: true });
// The system cuts the corners, so the color fills the square and the drawing grows with it.
const big = `<g transform="translate(512 512) scale(1.2427) translate(-512 -512)">${glyph}</g>`;
writeFileSync(join(layers, "puggle.svg"), svg(big));
const group = {
	layers: [{ glass: false, "image-name": "puggle.svg", name: "puggle" }],
	shadow: { kind: "none", opacity: 0 },
	translucency: { enabled: false, value: 0 },
};
writeFileSync(
	join(work, "AppIcon.icon/icon.json"),
	JSON.stringify({
		fill: { solid: "srgb:0.04314,0.04314,0.04706,1.00000" },
		groups: [group],
		"supported-platforms": { squares: ["macOS"] },
	}),
);
const out = join(work, "out");
mkdirSync(out);
run("xcrun", [
	"actool",
	join(work, "AppIcon.icon"),
	"--compile",
	out,
	"--app-icon",
	"AppIcon",
	"--platform",
	"macosx",
	"--minimum-deployment-target",
	"26.0",
	"--output-partial-info-plist",
	join(work, "partial.plist"),
	"--errors",
	"--warnings",
]);
cpSync(join(out, "Assets.car"), join(icons, "Assets.car"));
