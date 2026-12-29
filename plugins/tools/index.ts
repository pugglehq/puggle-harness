import { join } from "node:path";
import { tmpdir } from "node:os";
import { app, decode, definePlugin, Images, newId, tail, type Place } from "puggle";
import { applyEdits, diffOf } from "./edit.ts";

const path = { type: "string", description: "Path, relative to the folder or absolute" };
const tools = (properties: object, required: string[]) => ({ type: "object", properties, required });

export default definePlugin((host) => {
	/** Calls that change one file wait for each other, whatever sessions they come from. */
	const locks = new Map<string, Promise<unknown>>();
	const locked = <T>(place: Place, file: string, work: () => Promise<T>): Promise<T> => {
		const key = `${place.machine.id}:${file}`;
		const next = (locks.get(key) ?? Promise.resolve()).catch(() => {}).then(work);
		locks.set(key, next);
		void next.catch(() => {}).finally(() => locks.get(key) === next && locks.delete(key));
		return next;
	};

	host.tool<{ path: string; offset?: number; limit?: number }>({
		name: "read",
		description: "Read a text file or an image. Text is cut at 2000 lines or 50 KB: go on with `offset`.",
		parameters: tools({ path, offset: { type: "integer", description: "First line, from 1" }, limit: { type: "integer" } }, ["path"]),
		async run({ path: name, offset = 1, limit = 2000 }, { place }) {
			const file = place.path(name);
			const bytes = await place.machine.read(file);
			const images = host.use(Images);
			if (images.type(bytes)) {
				const fitted = await images.fit(bytes);
				return {
					content: [
						{ type: "text", text: `${images.type(bytes)}, ${bytes.length} bytes` },
						{ type: "image", ...fitted },
					],
				};
			}
			if (bytes.subarray(0, 8000).includes(0)) throw new Error(`${file} is a binary file (${bytes.length} bytes)`);
			const lines = decode(bytes).split("\n");
			if (lines.at(-1) === "") lines.pop();
			const start = Math.max(1, offset);
			if (start > Math.max(1, lines.length)) throw new Error(`the file has ${lines.length} lines`);
			let out = "";
			let last = start - 1;
			for (const line of lines.slice(start - 1, start - 1 + Math.min(limit, 2000))) {
				if (out && out.length + line.length > 50 * 1024) break;
				out += `${line.slice(0, 50 * 1024)}\n`; // one line larger than all allowed: a minified file
				last++;
			}
			return last < lines.length
				? `${out}\n[Lines ${start} to ${last} of ${lines.length}. Go on with offset=${last + 1}.]`
				: out || "(empty)";
		},
	});

	host.tool<{ path: string; content: string }>({
		name: "write",
		description: "Write a whole file, making its folders. Replaces a file that exists.",
		parameters: tools({ path, content: { type: "string" } }, ["path", "content"]),
		run({ path: name, content }, { place }) {
			const file = place.path(name);
			if (typeof content !== "string") throw new Error("`content` is missing");
			return locked(place, file, async () => {
				const old = await place.machine.read(file).then(decode, () => null);
				await place.machine.write(file, new TextEncoder().encode(content));
				return {
					content: `Wrote ${file} (${content.split("\n").length} lines)`,
					details: { path: file, created: old === null, diff: diffOf(old ?? "", content) },
				};
			});
		},
	});

	host.tool<{ path: string; edits: { oldText: string; newText: string }[] }>({
		name: "edit",
		description: "Replace exact text in a file. Each oldText must occur exactly once in the file as it is now; edits must not overlap.",
		parameters: tools(
			{
				path,
				edits: { type: "array", items: tools({ oldText: { type: "string" }, newText: { type: "string" } }, ["oldText", "newText"]) },
			},
			["path", "edits"],
		),
		run({ path: name, edits }, { place }) {
			const file = place.path(name);
			return locked(place, file, async () => {
				const old = decode(await place.machine.read(file));
				const next = applyEdits(old, edits);
				if (next === old) throw new Error("the edits change nothing");
				await place.machine.write(file, new TextEncoder().encode(next));
				return { content: `Edited ${file} (${edits.length} replaced)`, details: { path: file, diff: diffOf(old, next) } };
			});
		},
	});

	host.tool<{ command: string; timeout?: number }>({
		name: "bash",
		description:
			"Run a command line in the folder. Output is cut to its last 2000 lines or 50 KB. A long-running program belongs in a terminal.",
		parameters: tools({ command: { type: "string" }, timeout: { type: "number", description: "Seconds; none by default" } }, ["command"]),
		async run({ command, timeout }, { place, signal, output }) {
			const seconds = timeout && timeout > 0 ? Math.min(timeout, 86_400) : undefined;
			const r = await place.machine.exec(place.folder, command, { timeout: seconds && seconds * 1000, signal, onOutput: output });
			let { text, cut } = tail(r.output);
			if (cut) {
				const file = join(tmpdir(), `${app.slug}-${newId()}.log`);
				await Bun.write(file, r.output);
				text = `[Earlier output cut; all of it is in ${file} on this device]\n${text}`;
			}
			const note =
				r.ended === "timeout"
					? `[Stopped after ${seconds} seconds]`
					: r.ended === "cancelled"
						? "[Stopped by the person]"
						: r.code === null
							? "[Ended by a signal]"
							: r.code
								? `[Exit code ${r.code}]`
								: "";
			return {
				content: [text.trimEnd(), note].filter(Boolean).join("\n") || "(no output)",
				isError: !!note,
				details: { exitCode: r.code },
			};
		},
	});
});
