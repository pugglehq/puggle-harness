import { expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { tail } from "../engine/util.ts";
import { answerEveryCall, contextOf, cutPoint } from "../plugins/agent/context.ts";
import { accountOf } from "../plugins/auth/chatgpt.ts";
import { sourceName } from "../plugins/control/source.ts";
import { rank } from "../plugins/files/rank.ts";
import { wellKnown, safe } from "../plugins/mcp/oauth.ts";
import { sse } from "../plugins/models/shared.ts";
import { stripAnsi } from "../plugins/terminals/ansi.ts";
import { applyEdits, diffOf } from "../plugins/tools/edit.ts";

test("events survive any chunking", () => {
	const raw = new TextEncoder().encode('event: x\r\ndata: {"é":1}\r\n\r\n: ping\n\ndata: a\ndata: b\n\ndata: last');
	for (let size = 1; size < raw.length; size++) {
		const d = sse();
		const events: string[] = [];
		for (let i = 0; i < raw.length; i += size) events.push(...d.push(raw.slice(i, i + size)));
		expect([...events, ...d.end()]).toEqual(['{"é":1}', "a\nb", "last"]);
	}
});

test("edits match the original and keep line ends", () => {
	const e = (...pairs: [string, string][]) => pairs.map(([oldText, newText]) => ({ oldText, newText }));
	expect(applyEdits("a b c", e(["c", "a"], ["a", "c"]))).toBe("c b a");
	expect(applyEdits("a\r\nb\r\n", e(["a\nb", "x\ny"]))).toBe("x\r\ny\r\n");
	expect(applyEdits("cost: $1", e(["$1", "$&$2"]))).toBe("cost: $&$2");
	expect(() => applyEdits("a a", e(["a", "b"]))).toThrow("more than once");
	expect(() => applyEdits("abc", e(["ab", "x"], ["bc", "y"]))).toThrow("overlap");
});

test.skipIf(process.platform === "win32")("diffs apply: patch agrees", async () => {
	const { mkdtempSync } = await import("node:fs");
	const folder = mkdtempSync(`${tmpdir()}/diff-`);
	let seed = 7;
	const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
	for (let round = 0; round < 40; round++) {
		const a = Array.from({ length: 5 + random(40) }, () => `line ${random(9)}`);
		const b = a.flatMap((l) => (random(6) === 0 ? [] : random(6) === 0 ? [l, `new ${random(5)}`] : [l]));
		const [x, y] = [`${a.join("\n")}\n`, `${b.join("\n")}${round % 3 ? "\n" : ""}`];
		if (x === y || !b.length) continue;
		await Bun.write(`${folder}/f`, x);
		await Bun.write(`${folder}/p`, `--- f\n+++ f\n${diffOf(x, y)}`);
		const r = Bun.spawnSync(["patch", "-s", "f", "p"], { cwd: folder });
		expect(r.exitCode, r.stdout.toString()).toBe(0);
		expect(await Bun.file(`${folder}/f`).text()).toBe(y);
	}
});

test("a tail is whole lines and valid text", () => {
	const text = Array.from({ length: 3000 }, (_, i) => `${i}\n`).join("");
	expect(tail(text).text.startsWith("1000\n")).toBe(true);
	expect(tail(text).text.endsWith("2999\n")).toBe(true);
	const wide = tail("é".repeat(50_000));
	expect(wide.cut && wide.text.startsWith("é") && Buffer.byteLength(wide.text) <= 51_200).toBe(true);
	expect(tail("ok")).toEqual({ text: "ok", cut: false });
});

const entry = (id: string, message: any) => ({ id, parentId: null, createdAt: 0, kind: "message", message }) as any;
const user = (text: string) => ({ role: "user", content: [{ type: "text", text }] });
const calls = (...ids: string[]) => ({
	role: "assistant",
	provider: "p",
	model: "m",
	stop: "tools",
	usage: {},
	content: ids.map((id) => ({ type: "toolCall", id, name: "t", arguments: {} })),
});
const result = (callId: string) => ({
	role: "toolResult",
	callId,
	name: "t",
	isError: false,
	content: [{ type: "text", text: "x".repeat(400) }],
});

test("every call gets one result, and a cut never starts at one", () => {
	const out = answerEveryCall(
		contextOf([entry("1", user("go")), entry("2", calls("a", "b")), entry("3", result("b")), entry("4", user("next"))]),
	);
	expect(out.map((m: any) => m.callId ?? m.role)).toEqual(["user", "assistant", "b", "a", "user"]);
	const all = [entry("1", user("go")), entry("2", calls("a")), entry("3", result("a")), entry("4", calls("b")), entry("5", result("b"))];
	expect(cutPoint(all, 0, 50)).toBe(3);
	expect(cutPoint(all.slice(0, 1), 0, 50)).toBe(-1);
});

test("small things", () => {
	expect(stripAnsi("\x1b[31mred\x1b[0m \x1b]0;title\x07x\r\n")).toBe("red x\n");
	expect(rank(["main/other.rs", "src/main.rs", "src/lib.rs"], "main", 9)).toEqual(["src/main.rs", "main/other.rs"]);
	expect(sourceName("npm:@me/thing@1.2.0")).toBe("me-thing");
	expect(sourceName("git@host:me/thing.git")).toBe("thing");
	for (const bad of ["npm:--registry=x", "npm:../x", "npm:", "npm:a b", "/etc", "file:///x"]) expect(() => sourceName(bad), bad).toThrow();
	expect(() => safe("http://example.com/mcp")).toThrow();
	expect(wellKnown(new URL("https://a.b/c/d"), "x").href).toBe("https://a.b/.well-known/x/c/d");
	expect(accountOf(`h.${Buffer.from('{"https://api.openai.com/auth":{"chatgpt_account_id":"acc"}}').toString("base64url")}.s`)).toBe("acc");
	expect(accountOf("nonsense")).toBeUndefined();
});
