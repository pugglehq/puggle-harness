import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { page, pictures } from "./page.ts";
import { said } from "./world.ts";
import type { EntryData } from "../engine/api.ts";

// Steps run in the page: they see `u`, `document` and `__NATIVE__`, and nothing of this file.
declare const __NATIVE__: any[], __EMIT__: (e: any) => void;
const mac = process.platform === "darwin";
const t = (name: string, run: () => Promise<void>) => test.skipIf(!mac)(name, run, 40_000);

t("a session from its first message to its changes", async () => {
	await using p = await page((b) => {
		const last = b.messages.at(-1);
		if (last.content === "make a file") return { tool: "write", input: { path: "src/index.ts", content: "const a = 1;\nconst b = 3;\n" } };
		return last.role === "tool" ? "Done. **Two** lines.\n\n```ts\nconst a = 1;\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |" : "ok";
	});
	Bun.spawnSync(["git", "init", "-q"], { cwd: p.folder });
	const r = await p.run("session", async (u) => {
		(globalThis as any).__ANSWER__ = () => null;
		await u.type(".composer textarea", "make a file");
		await u.key("Enter");
		const answer = await u.find(".answer", "Done.");
		// A small change shows by itself.
		await u.find(".diff-line.add", "const b = 3;");
		await u.find(".hljs-keyword");
		return {
			answer: answer.querySelector("strong").textContent,
			title: document.querySelector(".title")!.textContent,
			tab: u.texts(".tab.on"),
			cells: u.texts("td"),
		};
	});
	expect(r).toEqual({ answer: "Two", title: "make a file", tab: ["make a file"], cells: ["1", "2"] });
});

t("a model's HTML stays text, and its links do nothing dangerous", async () => {
	await using p = await page(
		() => "<img src=x onerror='window.HACKED=1'> <script>window.HACKED=1</script> [a](javascript:window.HACKED=1)",
	);
	const r = await p.run("safe", async (u) => {
		await u.type(".composer textarea", "x");
		await u.key("Enter");
		const answer = await u.find(".answer .markdown");
		answer.querySelector("a")?.click();
		await u.wait(100);
		return {
			hacked: !!(window as any).HACKED,
			images: answer.querySelectorAll("img").length,
			opened: __NATIVE__.filter((n) => n[0] === "openUrl").length,
		};
	});
	expect(r).toEqual({ hacked: false, images: 0, opened: 0 });
});

t("what could not be sent goes back, and a stop gives waiting messages back", async () => {
	await using p = await page(() => ({ hang: true }));
	const r = await p.run("stop", async (u) => {
		await u.type(".composer textarea", "go");
		await u.key("Enter");
		await u.find(".row-live", "partial");
		await u.type(".composer textarea", "later");
		await u.key("Enter");
		await u.find(".queued", "later");
		await u.click(".send.stop");
		await u.gone(".send.stop");
		const back = document.querySelector<HTMLTextAreaElement>(".composer textarea")!.value;
		return { back, notes: u.texts(".row-note") };
	});
	expect(r).toEqual({ back: "later", notes: ["Stopped"] });
});

t("sessions side by side", async () => {
	await using p = await page((b) => `re ${said(b)}`);
	const ids: string[] = [];
	for (const name of ["one", "two", "three"]) {
		ids.push(await p.session());
		await p.ask(ids.at(-1)!, name);
	}
	const r = await p.run("panes", async (u) => {
		const titles = () => u.texts(".pane .title");
		await u.click(".tab-main", "one");
		await u.find(".answer", "re one");
		await u.click(".tab-main", "two", { metaKey: true });
		await u.find(".answer", "re two");
		const two = titles();
		const data = new DataTransfer();
		data.setData("text/x-session", (await u.call("app.state")).sessions.find((s: any) => s.title === "three").id);
		const first = document.querySelector(".pane")!;
		const box = first.getBoundingClientRect();
		for (const type of ["dragover", "drop"]) {
			first.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data, clientX: box.left + 5, clientY: 50 }));
			await u.wait(50);
		}
		await u.find(".answer", "re three");
		const three = titles();
		await u.key("w", { metaKey: true, shiftKey: true });
		return { two, three, left: titles() };
	});
	expect(r).toEqual({ two: ["one", "two"], three: ["three", "one", "two"], left: ["one", "two"] });
});

t("the command bar pays no heed to accents", async () => {
	await using p = await page(() => "fine");
	await p.ask(await p.session(), "Translate the São Paulo menü");
	await p.ask(await p.session(), "Fix the cafe page");
	const r = await p.run("accents", async (u) => {
		await u.key("k", { metaKey: true });
		const found: string[][] = [];
		for (const query of ["sao MENU", "fix café", "sa\u0303o"]) {
			await u.type(".palette input", query);
			// The messages come a moment later, below the session.
			await u.find(".palette .group", "Messages");
			found.push([u.texts(".palette .group")[0], u.texts(".palette-row span")[0]]);
		}
		return found;
	});
	expect(r).toEqual([
		["Sessions", "Translate the São Paulo menü"],
		["Sessions", "Fix the cafe page"],
		["Sessions", "Translate the São Paulo menü"],
	]);
});

t("the command bar, mentions and messages of other agents", async () => {
	await using p = await page((b) =>
		said(b) === "delegate"
			? { tool: "subagent", input: { name: "Helper", task: "t", background: true } }
			: said(b) === "t"
				? "All **done**"
				: "fine",
	);
	const a = await p.session();
	await p.ask(a, "the redirect loses its state");
	const b = await p.session();
	await p.ask(b, "delegate");
	while (p.kernel.store.branch(b).length < 6) await Bun.sleep(20);
	const r = await p.run("mentions", async (u) => {
		await u.key("k", { metaKey: true });
		await u.type(".palette input", "redirect");
		await u.find(".palette .group", "Messages");
		const groups = u.texts(".palette .group");
		await u.type(".palette input", "delegate");
		await u.key("Enter");
		const from = await u.find(".from-agent", "All done");
		await u.type(".composer textarea", "@redir");
		await u.click(".suggestions button", "the redirect");
		await u.key("Enter");
		await u.find(".mentions .chip", "the redirect");
		return { groups, bold: !!from.querySelector("strong") };
	});
	expect(r).toEqual({ groups: ["Sessions", "Messages"], bold: true });
});

t("a personal plugin changes the window while it is open", async () => {
	await using p = await page((b) => (said(b) === "roll" ? { tool: "dice", input: {} } : "ok"));
	const s = await p.session();
	await p.ask(s, "hello");
	const code = `import { call, definePage, useEffect, useState } from "puggle/page";
import { Big } from "./big.tsx";
function Panel({ session }) { const [n, set] = useState(0); useEffect(() => void call("mine.double", 21).then(set), []); return <p id="mine">{session.title} {n}</p>; }
export default definePage((page) => {
	page.panel({ id: "mine", title: "Mine", component: Panel });
	page.app({ id: "board", title: "Whole", component: () => <p id="whole">whole page</p> });
	page.slot("composer.controls", { id: "wave", component: ({ insert }) => <button id="wave" onClick={() => insert("wave")}>w</button> });
	page.slot("sidebar.bottom", { id: "foot", component: () => <p id="foot">foot</p> });
	page.replace("answer", ({ BuiltIn, ...props }) => <div className="wrapped"><BuiltIn {...props} /></div>);
	page.toolCard("dice", ({ result }) => <Big text={result.content[0].text} />);
	page.entry("note", ({ data }) => <p id="entry">{data.text}</p>);
	page.theme({ id: "night", name: "Night", dark: true, vars: { "--card": "rgb(1, 2, 3)" } });
	page.settings({ id: "mine", title: "Mine", component: () => <p id="page">my page</p> });
});`;
	await Bun.write(join(p.root, "ready/page.tsx"), code);
	await Bun.write(join(p.root, "ready/big.tsx"), `export const Big = ({ text }: { text: string }) => <h2 id="big">{text}</h2>;`);
	await Bun.write(
		join(p.root, "ready/index.ts"),
		`import { definePlugin } from "puggle"; export default definePlugin((host) => { host.method("double", (n) => n * 2); host.method("install", () => {}); host.tool({ name: "dice", description: "", parameters: {}, run: () => "six" }); });`,
	);
	writeFileSync(
		join(p.root, "config/plugins/installer.ts"),
		`import { definePlugin } from "puggle"; import { cpSync, rmSync } from "node:fs";
export default definePlugin((host) => { host.method("add", async () => { cpSync(${JSON.stringify(join(p.root, "ready"))}, host.paths.config + "/plugins/mine", { recursive: true }); await host.call("plugins.reload"); }); host.method("drop", async () => { rmSync(host.paths.config + "/plugins/mine", { recursive: true }); await host.call("plugins.reload"); }); });`,
	);
	await p.call("plugins.reload");
	const r = await p.run("plugin", async (u) => {
		await u.click(".tab-main", "hello");
		await u.find(".answer", "ok");
		await u.call("installer.add");
		await u.click(".titlebar [aria-label=Mine]");
		const panel = (await u.find("#mine", "42")).textContent;
		await u.find("#foot");
		await u.find(".wrapped .answer");
		await u.click("#wave");
		const field = document.querySelector<HTMLTextAreaElement>(".composer textarea")!.value;
		const session = (await u.call("app.state")).sessions[0].id;
		await u.call("session.append", { sessionId: session, name: "note", data: { text: "drawn" } });
		const entry = (await u.find("#entry")).textContent;
		await u.type(".composer textarea", "roll");
		await u.key("Enter");
		await u.click(".step-head", "dice");
		const card = (await u.find("#big")).textContent;
		await u.click(".app-tile", "Whole");
		await u.find("#whole");
		await u.key(",", { metaKey: true });
		await u.click(".settings .tab", "Mine");
		await u.find("#page");
		await u.click(".settings .tab", "Appearance");
		await u.click(".levels button", "Night");
		const color = getComputedStyle(document.querySelector(".modal")!).getPropertyValue("--card").trim();
		await u.key("Escape");
		await u.call("installer.drop");
		await u.gone("#foot");
		await u.gone("#whole");
		return {
			panel,
			field,
			entry,
			card,
			color,
			wrapped: document.querySelectorAll(".wrapped").length,
			answers: document.querySelectorAll(".answer").length > 0,
		};
	});
	expect(r).toEqual({ panel: "hello 42", field: "wave", entry: "drawn", card: "six", color: "rgb(1, 2, 3)", wrapped: 0, answers: true });
});

t("things, boards and a space's instructions", async () => {
	await using p = await page((b) =>
		said(b) === "draw"
			? {
					tool: "things",
					input: {
						action: "make",
						kind: "board",
						title: "Plan",
						data: {
							shapes: [
								{ id: "1", type: "rect", x: 20, y: 30, w: 130, h: 60, text: "Folder" },
								{ id: "2", type: "rect", x: 240, y: 30, w: 130, h: 60, text: "Index", color: "#246d8c" },
								{ id: "3", type: "arrow", x: 155, y: 60, w: 80, h: 0 },
							],
						},
					},
				}
			: "ok",
	);
	const s = await p.session();
	await p.ask(s, "draw");
	const r = await p.run("board", async (u) => {
		await u.click(".tab-main", "draw");
		await u.click(".step-line .chip", "Documents");
		await u.find("[data-shape] text", "Folder");
		await u.click("[title='Group sessions']", "");
		await u.click(".menu-row", "Edit space");
		await u.click(".place-things .button", "New");
		await u.click(".menu-row", "Instructions");
		await u.type(".ask input", "House rules");
		(document.activeElement as HTMLInputElement).form!.requestSubmit();
		await u.type(".thing-dialog .editor", "Be brief.");
		await u.click(".thing-dialog .button", "Save");
		await u.find(".thing-dialog .markdown", "Be brief.");
		return (await u.call("things.inEffect", { kind: "instructions", sessionId: (await u.call("app.state")).sessions[0].id })).map(
			(x: any) => x.data.text,
		);
	});
	expect(r).toEqual(["Be brief."]);
});

t("a terminal drawn by Ghostty", async () => {
	await using p = await page();
	const s = await p.session();
	await p.ask(s, "hi");
	const r = await p.run("terminal", async (u) => {
		await u.click(".tab-main", "hi");
		await u.click(".titlebar [aria-label=Terminal]");
		await u.find(".terminal canvas");
		const id = (await u.call("app.state")).sessions[0].id;
		const [{ id: terminal }] = await u.until(async () => {
			const l = await u.call("terminal.list", { sessionId: id });
			return l.length && l;
		});
		await u.wait(300);
		await u.call("terminal.write", { id: terminal, text: "printf '\\033[32mgreen\\033[0m '; stty size\n" });
		await u.until(async () => /\d+ \d+\r?\n/.test(atob(await u.call("terminal.scrollback", { id: terminal }))));
		await u.wait(300);
		return atob(await u.call("terminal.scrollback", { id: terminal }))
			.match(/green\S* (\d+) (\d+)/)
			?.slice(1)
			.map(Number);
	});
	expect(r[0]).toBeGreaterThan(24); // it took the panel's height
});

t("a long session stays quick", async () => {
	await using p = await page();
	const s = await p.session();
	p.kernel.store.sql.transaction(() => {
		for (let i = 0; i < 4000; i++)
			p.kernel.store.append(s, {
				kind: "message",
				message:
					i % 2
						? {
								role: "assistant",
								provider: "p",
								model: "m",
								stop: "end",
								usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: 0 },
								content: [{ type: "text", text: `Answer **${i}** with \`code\` and text. `.repeat(12) }],
							}
						: { role: "user", content: [{ type: "text", text: `Question ${i}` }] },
			});
	})();
	p.kernel.store.updateSession(s, { title: "long" });
	const r = await p.run("long", async (u) => {
		const begin = performance.now();
		(await u.find(".tab-main", "long")).click();
		while (!document.querySelector(".answer")) await new Promise((r) => setTimeout(r, 1));
		document.querySelector<HTMLElement>(".column")!.offsetHeight;
		const open = performance.now() - begin;
		const id = (await u.call("app.state")).sessions[0].id;
		__EMIT__({ type: "run", sessionId: id, running: true });
		let [worst, total] = [0, 0];
		for (let i = 0; i < 600; i++) {
			const at = performance.now();
			__EMIT__({ type: "stream", sessionId: id, deltas: [{ type: "text", text: i % 40 ? "some words here " : "\n\nA new paragraph. " }] });
			await new Promise((r) => queueMicrotask(() => r(0)));
			document.querySelector<HTMLElement>(".column")!.offsetHeight;
			worst = Math.max(worst, performance.now() - at);
			total += performance.now() - at;
		}
		return {
			open: Math.round(open),
			mean: +(total / 600).toFixed(2),
			worst: +worst.toFixed(1),
			rows: document.querySelectorAll(".row").length,
		};
	});
	console.log("long session:", r);
	expect(r.open).toBeLessThan(1000);
	expect(r.mean).toBeLessThan(8);
});

t("projects, activity, tabs and panels", async () => {
	await using p = await page((b) => {
		const last = b.messages.at(-1);
		if (said(b) === "Redesign the pricing page") return { tool: "read", input: { path: "README.md" } };
		if (last.role === "tool" && b.messages.filter((m: any) => m.role === "tool").length === 1)
			return {
				tool: "edit",
				input: {
					path: "src/Checkout.tsx",
					edits: [{ oldText: "pay} />", newText: "confirm} />\n\t\t{canPay && <ApplePay onPay={confirm} />}" }],
				},
			};
		if (last.role === "tool" && b.messages.filter((m: any) => m.role === "tool").length === 2)
			return { tool: "bash", input: { command: "printf 'ok 1\\nok 2\\nok 3\\nok 4\\n12 passed'" } };
		if (said(b) === "Roll out the new region") return { tool: "bash", input: { command: "sleep 20" } };
		return "Apple Pay shows on supported devices and the card form still works everywhere else:\n\n- `ApplePay` sits above the form\n- **both** ways are covered by tests";
	});
	mkdirSync(join(p.folder, "src"));
	writeFileSync(join(p.folder, "README.md"), "a\nb\nc\n");
	writeFileSync(
		join(p.folder, "src/Checkout.tsx"),
		"export const Checkout = () => (\n\t<Sheet open={open}>\n\t\t<CardForm onSubmit={pay} />\n\t</Sheet>\n);\n",
	);
	Bun.spawnSync(["sh", "-c", "git init -q; git add .; git -c user.name=t -c user.email=t@t commit -qm first"], { cwd: p.folder });
	const other = join(p.root, "infra");
	mkdirSync(other);
	const spaceId = p.kernel.store.spaces()[0].id;
	const make = async (folder: string | undefined, title: string, provider = "test") => {
		const s = (await p.call("session.create", { spaceId, folder, provider: "test", model: "m", title })).id;
		p.kernel.store.sql.query("UPDATE sessions SET provider=? WHERE id=?").run(provider, s);
		return s;
	};
	const child = await make(p.folder, "Helper");
	const main = await make(p.folder, "Redesign the pricing page");
	p.kernel.store.sql.query("UPDATE sessions SET parent_id=? WHERE id=?").run(main, child);
	await p.ask(main, "Redesign the pricing page");
	p.kernel.store.sql.query("UPDATE sessions SET provider='claude-code' WHERE id=?").run(main);
	const news = await make(p.folder, "Write migration tests", "chatgpt");
	await p.call("session.update", { sessionId: news, unread: true });
	const busy = await make(other, "Roll out the new region");
	await make(undefined, "What is a monad?", "opencode-go");
	const started = p.until((e) => e.type === "toolStart" && e.sessionId === busy);
	await p.call("session.prompt", { sessionId: busy, text: "Roll out the new region" });
	await started;
	const steps = async (u: any) => {
		await u.click(".tab-main", "Redesign");
		await u.find(".answer", "Apple Pay");
		const outcomes = u.texts(".outcome");
		await u.click(".titlebar [aria-label=Changes]");
		await u.find(".side .diff-line");
		await u.click(".titlebar [aria-label=Terminal]");
		await u.find(".terminal canvas");
		const cards = [...document.querySelectorAll(".side > .card-surface")].map((e) => e.getBoundingClientRect());
		await u.wait(900);
		return {
			outcomes,
			projects: u.texts(".project-head"),
			working: document.querySelectorAll(".tab .dots").length,
			news: document.querySelectorAll(".tab .dotted").length,
			layers: document.querySelectorAll(".tab .layers").length,
			stacked: cards.length === 2 && cards[1].top > cards[0].bottom,
			eye: !!document.querySelector(".icon-button.news"),
		};
	};
	const r = await p.run("window-light", steps);
	expect(r).toEqual({
		outcomes: ["3 lines", "+2 −1", "5 lines"],
		projects: ["infra", "project", "No folder"],
		working: 1,
		news: 1,
		layers: 1,
		stacked: true,
		eye: true,
	});
	await p.run("window-dark", steps, { settings: { theme: "dark" } });
	const recent = await p.run(
		"start",
		async (u) => {
			await u.find(".recent button");
			return u.texts(".recent .tab-title").length;
		},
		{ settings: { theme: "dark" } },
	);
	expect(recent).toBe(4);
	await p.run(
		"start-light",
		async (u) => {
			await u.find(".recent button");
		},
		{ settings: { theme: "light" } },
	);
	const activity = await p.run(
		"activity",
		async (u) => {
			await u.click(".tab-main", "Redesign");
			await u.click("[aria-label=Activity]");
			await u.find(".detailed");
			return { groups: u.texts(".project-head") };
		},
		{ settings: { theme: "dark" } },
	);
	expect(activity.groups).toEqual(["Working", "Done", "Idle"]);
	const tabs = await p.run(
		"tabs",
		async (u) => {
			await u.key("k", { metaKey: true });
			await u.type(".palette input", "Redesign");
			await u.key("Enter");
			await u.find(".answer", "Apple Pay");
			return u.texts(".strip .tab-title");
		},
		{ settings: { theme: "light", sidebar: false } },
	);
	expect(tabs).toEqual(["Write migration tests", "Redesign the pricing page"]);
	await p.call("session.stop", { sessionId: busy });
});

t("title bars are in line with the window's buttons", async () => {
	await using p = await page();
	const s = await p.session();
	await p.ask(s, "hi");
	// Where macOS draws them: app/src/main.rs places them.
	const lights = `addEventListener("load", () => { for (const [i, c] of ["#ec6a5e", "#f4bf4f", "#61c554"].entries()) document.body.append(Object.assign(document.createElement("i"), { style: "position:fixed;z-index:99;width:14px;height:14px;border-radius:50%;top:19px;left:" + (19 + i * 23) + "px;background:" + c })); });`;
	for (const sidebar of [true, false]) {
		const r = await p.run(
			`bar-${sidebar ? "open" : "hidden"}`,
			async (u) => {
				if (document.querySelector(".tab-main")) await u.click(".tab-main", "hi");
				const toggle = (await u.find("[aria-label='Show or hide the sidebar']")).getBoundingClientRect();
				return {
					y: toggle.top + toggle.height / 2,
					free: toggle.left >= 19 + 2 * 23 + 14 + 6,
					bars: [...document.querySelectorAll(document.querySelector(".topbar") ? ".topbar" : ".titlebar")].map((e) => {
						const b = e.getBoundingClientRect();
						return b.top + b.height / 2;
					}),
				};
			},
			{ before: lights, settings: { theme: "dark", sidebar } },
		);
		expect(r).toEqual({ y: 26, free: true, bars: r.bars.map(() => 26) });
	}
});

t("menus stay inside the window, with every text whole", async () => {
	await using p = await page();
	await p.call("login.start", { provider: "opencode-go", method: "api-key", key: "k" });
	for (const size of [undefined, [700, 460]]) {
		const r = await p.run(
			`menu${size ? "-small" : ""}`,
			async (u) => {
				const out: any = {};
				for (const button of [...document.querySelectorAll<HTMLElement>(".composer-bar .pill")]) {
					button.click();
					await u.find(".surface");
					await u.wait(80);
					const box = document.querySelector(".surface")!.getBoundingClientRect();
					const wide = [...document.querySelectorAll<HTMLElement>(".surface .levels, .surface .levels button")]
						.filter((e) => e.scrollWidth > e.clientWidth + 1)
						.map((e) => e.textContent);
					const field = document.querySelector(".surface input")?.getBoundingClientRect();
					out[button.title || "place"] = {
						inside: box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth,
						wide,
						field: !field || (field.top >= box.top && field.bottom <= box.bottom),
					};
					if (button !== [...document.querySelectorAll(".composer-bar .pill")].at(-1))
						document.querySelector(".surface")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
					await u.wait(50);
				}
				const [card, composer] = [
					document.querySelector(".card-surface")!.getBoundingClientRect(),
					document.querySelector(".composer")!.getBoundingClientRect(),
				];
				out.composer = {
					inside:
						composer.left >= card.left &&
						composer.right <= card.right &&
						document.querySelector<HTMLElement>(".composer-bar")!.scrollWidth <=
							document.querySelector<HTMLElement>(".composer-bar")!.clientWidth,
					wide: [],
					field: true,
				};
				return Object.values(out);
			},
			{ settings: { theme: "dark" }, size: size as any },
		);
		expect(r, String(size)).toEqual(r.map(() => ({ inside: true, wide: [], field: true })));
		expect(r.length).toBe(3);
	}
});

t("finding in a conversation: what is old, folded away or cut by bold", async () => {
	await using p = await page();
	const s = await p.session();
	const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: 0 };
	const say = (message: any) => p.kernel.store.append(s, { kind: "message", message });
	const agent = (...content: any[]) => say({ role: "assistant", provider: "p", model: "m", stop: "end", usage, content });
	agent({ type: "text", text: "The oldest Needle, far above." });
	for (let i = 0; i < 300; i++)
		agent({ type: "text", text: `Filler ${i}` }), say({ role: "user", content: [{ type: "text", text: `Go on ${i}` }] });
	agent({ type: "toolCall", id: "c", name: "bash", arguments: { command: "ls" } });
	say({
		role: "toolResult",
		callId: "c",
		name: "bash",
		isError: false,
		content: [{ type: "text", text: "a\nb\nc\na needle in the output\n" }],
	});
	agent({ type: "text", text: "A **nee**dle cut by bold, and one more needle.\n\nnee\n\ndle" });
	p.kernel.store.updateSession(s, { title: "long" });
	const r = await p.run("find", async (u) => {
		await u.click(".tab-main", "long");
		await u.find(".answer", "cut by bold");
		await u.key("f", { metaKey: true });
		await u.type(".find input", "needle");
		const count = () => document.querySelector(".find small")!.textContent;
		const marks = (name: string) => [...((CSS as any).highlights.get(name) ?? [])].map(String);
		const inView = () => {
			const [range] = (CSS as any).highlights.get("found-now");
			const [a, b] = [range.getBoundingClientRect(), document.querySelector(".transcript")!.getBoundingClientRect()];
			return a.top >= b.top && a.bottom <= b.bottom && a.height > 0;
		};
		await u.wait(100);
		const newest = { count: count(), now: marks("found-now"), inView: inView() };
		await u.key("Enter");
		await u.find(".step-body pre", "a needle in the output");
		await u.wait(100);
		const folded = { count: count(), now: marks("found-now"), inView: inView() };
		await u.key("Enter");
		await u.find(".answer", "The oldest");
		await u.wait(150);
		const oldest = { count: count(), now: marks("found-now"), inView: inView() };
		await u.key("Enter", { shiftKey: true });
		const back = count();
		await u.type(".find input", "nothing like it");
		const none = count();
		await u.type(".find input", "Filler 299");
		await u.wait(100);
		const single = { count: count(), now: marks("found-now") };
		await u.key("Escape");
		return {
			newest,
			folded,
			oldest,
			back,
			none,
			single,
			closed: !document.querySelector(".find") && !(CSS as any).highlights.size,
			focus: document.activeElement?.tagName,
		};
	});
	expect(r).toEqual({
		newest: { count: "3/3", now: ["needle", "needle"], inView: true },
		folded: { count: "2/3", now: ["needle"], inView: true },
		oldest: { count: "1/3", now: ["Needle"], inView: true },
		back: "2/3",
		none: "0/0",
		single: { count: "1/1", now: ["Filler 299"] },
		closed: true,
		focus: "TEXTAREA",
	});
	await p.run(
		"find-look",
		async (u) => {
			await u.click(".tab-main", "long");
			await u.key("f", { metaKey: true });
			await u.type(".find input", "needle");
			await u.wait(200);
		},
		{ settings: { theme: "dark" } },
	);
});

t("a part that breaks leaves the rest, and panels can be closed in a small window", async () => {
	await using p = await page((b) => (b.messages.at(-1).role === "tool" ? "ok" : { tool: "bash", input: { command: "echo hi" } }));
	await p.ask(await p.session(), "one");
	mkdirSync(join(p.root, "config/plugins/bad"));
	writeFileSync(
		join(p.root, "config/plugins/bad/page.tsx"),
		`import { definePage } from "puggle/page"; export default definePage((page) => { page.panel({ id: "bad", title: "Bad", component: () => { throw new Error("boom"); } }); page.replace("answer", () => { throw new Error("no"); }); });`,
	);
	await p.call("plugins.reload");
	const r = await p.run(
		"broken",
		async (u) => {
			await u.click(".tab-main", "one");
			await u.find(".outcome", "1 line");
			await u.click(".titlebar [aria-label=Bad]");
			await u.find(".side .broken", "boom");
			await u.click(".titlebar [aria-label=Files]");
			await u.wait(300);
			const reached = [...document.querySelectorAll(".side [aria-label=Close]")].map((e) => {
				const b = e.getBoundingClientRect();
				return document.elementFromPoint(b.left + 8, b.top + 8)?.closest("button") === e;
			});
			return { reached, broken: u.texts(".broken span") };
		},
		{ settings: { theme: "light" }, size: [760, 520], before: "console.error = () => {};" },
	);
	expect(r).toEqual({ reached: [true, true], broken: ["Couldn’t display this: bad: no", "Couldn’t display this: bad: boom"] });
});

t("a plugin made when one panel was open at a time, and titles had languages", async () => {
	await using p = await page(undefined, {
		plugins: (f) => (
			mkdirSync(join(f, "old")),
			writeFileSync(
				join(f, "old/page.tsx"),
				`import { app, definePage } from "puggle/page"; export default definePage((page) => {
		page.panel({ id: "old", title: { en: "Old", fr: "Vieux" } as any, anywhere: true, component: () => <p className="old">here</p> });
		page.command({ id: "old", title: "Old", keys: "mod+shift+t", run: () => app.set((s: any) => ({ side: s.side[0] === "old" ? null : "old" })) });
	});`,
			)
		),
	});
	const s = await p.session();
	await p.ask(s, "hello");
	const r = await p.run("old-plugin", async (u) => {
		// On the start page, where most panels cannot open and say so.
		await u.key("t", { metaKey: true, shiftKey: true });
		await u.find(".side .old", "here");
		await u.key("t", { metaKey: true, shiftKey: true });
		await u.gone(".side");
		await u.key("e", { metaKey: true, shiftKey: true });
		await u.find(".toast", "Open a session");
		await u.click(".tab-main", "hello");
		await u.key("t", { metaKey: true, shiftKey: true });
		await u.find(".side .old", "here");
		await u.key("t", { metaKey: true, shiftKey: true });
		await u.gone(".side .old");
		return document.body.innerText.includes("not a function");
	});
	expect(r).toBe(false);
});

t("a long session: its end, what is before, and finding in all of it", async () => {
	await using p = await page();
	const s = await p.session();
	p.kernel.store.sql.transaction(() => {
		for (let i = 0; i < 1000; i++)
			p.kernel.store.append(s, {
				kind: "message",
				message: { role: "user", content: [{ type: "text", text: i ? `line ${i}` : "the very first" }] },
			});
	})();
	p.kernel.store.updateSession(s, { title: "long" });
	const r = await p.run("long", async (u) => {
		await u.click(".tab-main", "long");
		await u.find(".bubble", "line 999");
		const rows = () => document.querySelectorAll("[data-row]").length;
		const counts = [rows()];
		for (let i = 0; i < 3; i++) {
			const before = rows();
			await u.click(".transcript .ghost.center");
			await u.until(() => rows() > before);
			counts.push(rows());
		}
		await u.key("f", { metaKey: true });
		await u.type(".find input", "the very first");
		await u.find(".row.now .bubble", "the very first");
		return { counts, found: (await u.find(".find small")).textContent };
	});
	expect(r).toEqual({ counts: [120, 240, 360, 480], found: "1/1" });
});

t("the context ring opens on what the session and the month cost, and the limits of the conversation's provider", async () => {
	await using p = await page(() => "ok", {
		plugins: (f) =>
			writeFileSync(
				join(f, "plans.ts"),
				`import { definePlugin, UsageSources } from "puggle";\nexport default definePlugin((host) => {\n\thost.contribute(UsageSources, "test", { limits: () => ({ at: Date.now(), limits: [{ id: "five_hour", title: "5-hour limit", percent: 40 }] }) });\n});\n`,
			),
	});
	const spaceId = p.kernel.store.spaces()[0].id;
	const s = (await p.call("session.create", { spaceId, folder: p.folder, provider: "test", model: "m", title: "Costs" })).id;
	await p.ask(s, "how much is this?");
	// Two more answers, on two providers and at their prices: the month counts them all.
	const answer = (provider: string, cost: number): EntryData => ({
		kind: "message",
		message: {
			role: "assistant",
			content: [{ type: "text", text: "x" }],
			provider,
			model: "m",
			usage: { input: 1000, output: 10, cacheRead: 0, cacheWrite: 0, cost },
			stop: "end",
		},
	});
	p.kernel.store.append(s, answer("anthropic", 0.25));
	p.kernel.store.append(s, answer("opencode-go", 0.5));
	const r = await p.run("meter", async (u) => {
		await u.click(".tab-main", "Costs");
		await u.find(".row .bubble", "how much");
		await u.click(".meter");
		const panel = await u.find(".meter-panel");
		await u.find(".meter-limit");
		return {
			note: panel.querySelector(".meter-note")!.textContent,
			amounts: u.texts(".meter-amount"),
			providers: [...panel.querySelectorAll(".meter-provider")].map((e) => ({
				line: e.querySelector(".meter-line")!.textContent,
				limits: [...e.querySelectorAll(".meter-limit")].map((l) => l.textContent),
			})),
			others: u.texts(".meter-other"),
			title: document.querySelector(".meter")!.getAttribute("title"),
			pills: document.querySelectorAll(".composer-bar .usg-pill").length,
		};
	});
	expect(r.note).toBe("1K of 128K tokens");
	expect(r.amounts).toEqual(["$0.75", "$0.75"]);
	// The conversation's provider with its limits, then what the others cost — and no button beside the ring.
	expect(r.providers).toEqual([{ line: "test1 answer$0.00", limits: ["5-hour limit40%—"] }]);
	expect(r.others).toEqual(["OpenCode Go$0.50", "Anthropic API$0.25"]);
	expect(r.title).toBe("1K of 128K tokens used · $0.75");
	expect(r.pills).toBe(0);
});

t("what the window prints is in the engine's log", async () => {
	await using p = await page(() => "ok");
	const said: string[] = [];
	const own = console.error;
	console.error = (...args: unknown[]) => void said.push(args.join(" "));
	try {
		await p.run("logs", async (u) => {
			console.warn("from the page", { a: 1 });
			await u.wait(100);
			return null;
		});
		for (let i = 0; i < 40 && !said.some((line) => line.includes("from the page")); i++) await Bun.sleep(50);
	} finally {
		console.error = own;
	}
	expect(said.join("\n")).toContain('[page:warn] from the page {"a":1}');
});

t("sign-in and every page of settings", async () => {
	await using p = await page();
	const r = await p.run("settings", async (u) => {
		await u.key(",", { metaKey: true });
		const pages = u.texts(".settings .tab");
		for (const name of pages) {
			await u.click(".settings .tab", name);
			await u.find(".settings h1", name);
		}
		await u.click(".settings .tab", "Models");
		await u.click(".card-head", "ChatGPT");
		await u.find(".method", "Sign in with ChatGPT");
		await u.click(".card-head", "OpenCode Go");
		await u.type(".card-body input", "a-key");
		await u.click(".card-body .button", "Sign in");
		await u.find(".card.open .good", "Signed in");
		return pages;
	});
	expect(r).toEqual(["Models", "Appearance", "Everywhere", "Plugins", "MCP servers", "Machines", "Data", "Shortcuts", "About"]);
	console.log("pictures:", pictures);
});

t("an app's message shows in the conversation, and a board asks the agent", async () => {
	await using p = await page((b) => (said(b).includes("check the layout") ? "seen the board" : "ok"));
	const s = await p.session();
	await p.ask(s, "hello");
	const board = await p.call("things.make", {
		kind: "board",
		place: `session:${s}`,
		title: "Sketch",
		data: { shapes: [{ id: "a", type: "rect", x: 0, y: 0, w: 10, h: 10 }] },
	});
	const ended = p.until((e) => e.type === "run" && e.sessionId === s && !e.running);
	await p.call("apps.send", {
		sessionId: s,
		app: { id: "board", name: "Sketch" },
		text: "look **here**",
		data: { thingId: board.id, title: "Sketch" },
	});
	await ended;
	const r = await p.run("app-message", async (u) => {
		await u.click(".tab-main", "hello");
		const card = await u.find(".from-app", "look");
		const shown = {
			text: card.textContent.replace(/\s+/g, " "),
			bold: !!card.querySelector("strong"),
			raw: document.body.innerText.includes("<sender") || document.body.innerText.includes("<app-data"),
		};
		await u.click(".from-app .chip", "Sketch");
		await u.find(".board .board-send", "Ask the agent");
		await u.click(".board-send", "Ask the agent");
		await u.type(".question input.field", "check the layout");
		await u.click(".question .buttons .primary", "OK");
		const sent = (await u.find(".from-app", "check the layout")).textContent.replace(/\s+/g, " ");
		await u.find(".answer", "seen the board");
		// An app or the agent opens a thing again: the apps plugin shows the panel beside the conversation.
		const sid = (await u.call("app.state")).sessions.find((x: any) => x.title === "hello").id;
		const thing = (await u.call("things.list", { place: `session:${sid}` }))[0];
		await u.click(".side .titlebar .icon-button");
		await u.gone(".board");
		await u.call("apps.open", { sessionId: sid, panel: "things", value: thing.id });
		await u.find(".board .board-send");
		return { ...shown, sent };
	});
	expect(r).toEqual({ text: "Sketchlook here Sketch", bold: true, raw: false, sent: "Sketchcheck the layout Sketch" });
	const body = p.requests.at(-1);
	expect(body.messages.at(-1).content).toContain('<sender kind="app" app="board" name="Sketch"/>');
	expect(body.messages.at(-1).content).toContain("check the layout");
	expect(body.messages.at(-1).content).toContain("<app-data>");
	expect(body.messages.at(-1).content).toContain('"shapes":[{"id":"a"');
});

t("a widget's bridge runs the agent's code under the widget's policy, which has no eval", async () => {
	await using p = await page();
	const s = await p.session();
	const html = "<!doctype html><html><head></head><body><p id=n>41</p><script>window.add = (a) => a + 1;</script></body></html>";
	const widget = await p.call("things.make", { kind: "widget", place: `session:${s}`, title: "Calc", data: { text: html } });
	const r = await p.run(
		"widget-bridge",
		async (u) => {
			const page: string = await u.call("widget.page", { id: (globalThis as any).__WIDGET__ });
			// The policy the window serves a widget with, but for the sandbox, which is the frame's own here.
			const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">`;
			const frame = document.createElement("iframe");
			frame.setAttribute("sandbox", "allow-scripts");
			frame.srcdoc = page.replace("<head>", `<head>${policy}`);
			document.body.append(frame);
			const next = (type: string, id?: string) =>
				new Promise<any>((resolve) => {
					const heard = (e: MessageEvent) => {
						if (e.source !== frame.contentWindow || e.data?.puggle !== "widget" || e.data.type !== type || (id && e.data.id !== id)) return;
						removeEventListener("message", heard);
						resolve(e.data);
					};
					addEventListener("message", heard);
				});
			const ready = next("ready");
			const ping = setInterval(() => frame.contentWindow?.postMessage({ puggle: "app", type: "ping" }, "*"), 50);
			await ready;
			clearInterval(ping);
			let n = 0;
			const run = async (code: string) => {
				const id = `r${++n}`;
				const answer = next("result", id);
				frame.contentWindow!.postMessage({ puggle: "app", type: "run", id, code }, "*");
				const { ok, value, error } = await answer;
				return ok ? { value } : { error };
			};
			const sent = next("send");
			await run("pi.send({ hello: 1 })");
			return {
				page: await run("return add(Number(document.getElementById('n').textContent))"),
				later: await run("await new Promise((r) => setTimeout(r, 10)); return { list: [1, 2] }"),
				broken: await run("this is not code"),
				thrown: await run("throw new Error('no')"),
				evalBlocked: await run("return eval('1 + 1')"),
				sent: (await sent).text,
			};
		},
		{ before: `globalThis.__WIDGET__ = ${JSON.stringify(widget.id)};` },
	);
	expect(r.page).toEqual({ value: 42 });
	expect(r.later).toEqual({ value: { list: [1, 2] } });
	expect(r.broken.error).toBeString();
	expect(r.thrown).toEqual({ error: "no" });
	expect(r.evalBlocked.error).toBeString();
	expect(r.sent).toBe('{"hello":1}');
});
