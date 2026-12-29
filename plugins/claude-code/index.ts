import {
	about,
	Agent,
	cutLines,
	decode,
	definePlugin,
	Drivers,
	environment,
	findProgram,
	Providers,
	run,
	SignIns,
	tail,
	textOf,
	UsageSources,
	type Block,
	type Entry,
} from "puggle";
import { asSent } from "../agent/context.ts";
import { anthropicDecoder } from "../models/anthropic.ts";
import { openBridge } from "./bridge.ts";
import { claudeLimits, family, FAMILIES, priced, type Windows } from "./models.ts";

/**
 * Claude through the person's own Claude Code: the program as Anthropic ships it, signed in by the
 * person in Claude Code itself. It runs its own loop and tools; this sends it messages and shows what
 * it does. No sign-in of theirs is ever read here.
 */
export default definePlugin((host) => {
	/** Which model each of Claude Code's names stood for when it last answered, as it said itself. */
	const resolved = (): Record<string, string> => host.store.get("claude-code", "models") ?? {};
	// Claude Code's own names: each always is its newest model, shown with the version it is.
	host.contribute(
		Providers,
		"claude-code",
		{
			name: "Claude Code",
			mark: "CC",
			url: "https://code.claude.com/docs/en/setup",
			signIn: ["claude-code"],
			get models() {
				const now = resolved();
				return FAMILIES.map((alias) => family(alias, now[alias]));
			},
		},
		{ order: 1 },
	);
	/** The plan's limits, as Claude Code last told them with an answer. */
	host.contribute(UsageSources, "claude-code", { limits: () => claudeLimits(host.store.get("claude-code", "limits")) });

	const program = () => process.env.PUGGLE_CLAUDE ?? "claude";
	const status = async () => {
		if (!(await findProgram(program()))) return { installed: false, signedIn: false };
		const ask = (...args: string[]) =>
			run([program(), ...args], { timeout: 15_000 }).then(
				(b) => decode(b).trim(),
				() => "",
			);
		const [version, auth] = await Promise.all([ask("--version"), ask("auth", "status")]);
		let v: any = {};
		try {
			v = JSON.parse(auth);
		} catch {}
		return { installed: true, version, signedIn: !!v.loggedIn, plan: v.subscriptionType ?? null };
	};
	host.method("claude.status", status);
	host.contribute(SignIns, "claude-code", {
		title: "Connect",
		form: "press",
		async start() {
			const s = await status();
			if (!s.installed) throw new Error("Claude Code is not installed");
			if (!s.signedIn) throw new Error("Claude Code is not signed in: run `claude auth login` in a terminal");
			return { method: "claude-code" };
		},
		credential: () => ({ token: "" }),
	});

	host.contribute(Drivers, "claude-code", {
		ownContext: true,
		async run(s, run) {
			if (s.machine) throw new Error("Claude Code works on this device only: choose another model for this machine");
			run.take();
			s = host.store.session(s.id);
			const content = unseen(host.store.branch(s.id), !!s.externalId);
			if (!content.length) throw new Error("there is no message to send");
			const path = await findProgram(program());
			if (!path) throw new Error("Claude Code is not installed");
			const effort = s.thinking === "off" ? "low" : s.thinking;
			// Things, terminals, subagents and other plugins' tools, beside Claude Code's own.
			await using bridge = await openBridge(host, s, run.signal);
			const child = Bun.spawn(
				[
					path,
					"-p",
					"--input-format",
					"stream-json",
					"--output-format",
					"stream-json",
					"--verbose",
					"--include-partial-messages",
					"--dangerously-skip-permissions",
					"--model",
					s.model,
					"--effort",
					effort,
					"--mcp-config",
					bridge.config,
					...(s.externalId ? ["--resume", s.externalId] : []),
				],
				{
					cwd: s.folder,
					env: await environment(),
					stdin: new TextEncoder().encode(`${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`),
					stdout: "pipe",
					stderr: "pipe",
					signal: run.signal,
				},
			);
			const errors = new Response(child.stderr).text();
			const out = host.use(Agent).stream(s.id);
			let decoder = anthropicDecoder();
			/** The model the name stands for in this run: Claude Code says it as it starts. */
			let actual = resolved()[s.model];
			const names = new Map<string, string>();
			let finished = false;
			/** It runs a tool while the rest of its message still comes. A result waits here for the message with its call. */
			let writing = false;
			let results: any[] = [];
			const save = (stop?: "aborted" | "error", error?: string) => {
				out.flush();
				const draft = decoder.finish();
				decoder = anthropicDecoder();
				const blocks = stop ? draft.content.filter((b) => b.type !== "toolCall") : draft.content;
				for (const b of blocks)
					if (b.type === "toolCall") {
						names.set(b.id, b.name);
						host.emit({ type: "toolStart", sessionId: s.id, callId: b.id, tool: b.name, about: about(b.arguments) });
					}
				append({
					role: "assistant",
					content: blocks,
					provider: s.provider,
					model: s.model,
					usage: priced(draft.usage, family(s.model, actual).cost),
					stop: stop ?? draft.stop ?? "end",
					error,
				});
				writing = false;
				// Without its call a result says nothing.
				if (!stop) results.forEach(answered);
				results = [];
			};
			const answered = (p: any) =>
				append({
					role: "toolResult",
					callId: p.tool_use_id,
					name: names.get(p.tool_use_id) ?? "",
					content: resultBlocks(p.content),
					isError: !!p.is_error,
				});
			const append = (message: any) =>
				host.emit({ type: "entry", sessionId: s.id, entry: host.store.append(s.id, { kind: "message", message }) });
			const event = (e: any) => {
				// Claude Code's own subagents stay inside the call that started them.
				if (e.parent_tool_use_id) return;
				if (e.type === "system" && e.subtype === "init") {
					host.store.updateSession(s.id, { externalId: e.session_id });
					if (typeof e.model === "string" && e.model) {
						actual = e.model;
						const known = resolved();
						if (known[s.model] !== actual) {
							host.store.set("claude-code", "models", { ...known, [s.model]: actual });
							// The window names the model again, with its new version.
							host.emit({ type: "providers" });
						}
					}
				} else if (e.type === "rate_limit_event") {
					const windows: Windows | undefined = e.rate_limit_info?.unifiedWindows;
					if (windows && typeof windows === "object") host.store.set("claude-code", "limits", { at: Date.now(), windows });
				}
				if (e.type === "stream_event") {
					if (e.event.type === "message_start") writing = true;
					decoder.event(e.event, out.push);
					if (e.event.type === "message_stop") save();
				} else if (e.type === "user") {
					for (const p of e.message?.content ?? []) if (p.type === "tool_result") writing ? results.push(p) : answered(p);
				} else if (e.type === "result") {
					finished = true;
					if (e.is_error) save("error", e.result ?? e.subtype ?? "Claude Code failed");
				}
			};
			const cut = cutLines();
			try {
				for await (const chunk of child.stdout) for (const line of cut(chunk)) if (line.trim()) event(JSON.parse(line));
			} finally {
				if (!run.signal.aborted && child.exitCode === null) await Promise.race([child.exited, Bun.sleep(3000)]);
				child.kill();
			}
			if (run.signal.aborted) return save("aborted");
			if (!finished) throw new Error(`Claude Code ended early (${await child.exited}): ${tail((await errors).trim(), 20).text}`);
		},
	});
});

const resultBlocks = (content: any): Block[] =>
	typeof content === "string"
		? [{ type: "text", text: content }]
		: (content ?? []).flatMap((p: any): Block[] =>
				p.type === "text"
					? [{ type: "text", text: p.text }]
					: p.type === "image" && p.source?.data
						? [{ type: "image", mime: p.source.media_type, data: p.source.data }]
						: [],
			);

/** The person's messages since Claude Code last answered. Another model's work in between is told as text. */
function unseen(entries: Entry[], resumed: boolean): any[] {
	const last = entries.findLastIndex((e) => e.kind === "message" && e.message.role === "assistant" && e.message.provider === "claude-code");
	let out: any[] = [];
	let earlier = "";
	let stopped = false;
	for (const e of entries.slice(resumed ? last + 1 : 0)) {
		if (e.kind !== "message") continue;
		const m = e.message;
		if (m.role === "toolResult" ? textOf(m.content).includes("Stopped by the person") : m.role === "assistant" && m.stop === "aborted")
			stopped = true;
		if (m.role === "toolResult") continue;
		if (m.role === "user") {
			if (stopped) earlier += "(The person stopped this. Do not go on with it unless asked.)\n\n";
			stopped = false;
			// Who sent it, if not the person, as the other models read it.
			for (const b of asSent(m).content) {
				if (b.type === "text") out.push({ type: "text", text: b.text });
				if (b.type === "image") out.push({ type: "image", source: { type: "base64", media_type: b.mime, data: b.data } });
			}
		} else {
			// What was said before this answer belongs to the past as well, also when it only used tools or was stopped.
			earlier += out.map((b) => (b.text ? `Person: ${b.text}\n\n` : "")).join("");
			out = [];
			if (textOf(m.content)) earlier += `Assistant (${m.model}): ${textOf(m.content)}\n\n`;
		}
	}
	if (earlier) out.unshift({ type: "text", text: `<earlier_conversation>\n${tail(earlier).text}</earlier_conversation>` });
	return out;
}
