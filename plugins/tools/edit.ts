export function applyEdits(text: string, edits: { oldText: string; newText: string }[]): string {
	if (!Array.isArray(edits) || !edits.length) throw new Error("no edits");
	// Models write \n; a file may use \r\n. Match on \n and put the file's own ends back.
	const crlf = text.includes("\r\n");
	const normal = (t: string) => t.replaceAll("\r\n", "\n");
	const source = crlf ? normal(text) : text;
	const places = edits
		.map(({ oldText, newText }, i) => {
			const n = i + 1;
			if (typeof oldText !== "string" || typeof newText !== "string") throw new Error(`edit ${n}: oldText and newText are both needed`);
			const old = normal(oldText);
			if (!old) throw new Error(`edit ${n}: oldText is empty`);
			const at = source.indexOf(old);
			if (at < 0) throw new Error(`edit ${n}: oldText is not in the file. Read it again and copy the text exactly.`);
			if (source.indexOf(old, at + 1) >= 0) throw new Error(`edit ${n}: oldText occurs more than once. Add lines around it.`);
			return { at, end: at + old.length, text: normal(newText) };
		})
		.sort((a, b) => a.at - b.at);
	let out = "";
	let from = 0;
	for (const p of places) {
		if (p.at < from) throw new Error("edits overlap: merge them");
		out += source.slice(from, p.at) + p.text;
		from = p.end;
	}
	out += source.slice(from);
	return crlf ? out.replaceAll("\n", "\r\n") : out;
}

/** A unified diff with three lines around each change. Lines both ends share are skipped first, so big files stay quick. */
export function diffOf(before: string, after: string): string {
	// The last line break ends a line. A last line without one is another line than the same with it: a zero marks it.
	const lines = (text: string) => {
		const all = text.split("\n");
		return all.at(-1) === "" ? all.slice(0, -1) : [...all.slice(0, -1), `${all.at(-1)}\0`];
	};
	const [a, b] = [lines(before), lines(after)];
	let start = 0;
	while (start < a.length && start < b.length && a[start] === b[start]) start++;
	let end = 0;
	while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
	const [x, y] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
	const steps: { kind: " " | "-" | "+"; text: string }[] = a.slice(0, start).map((text) => ({ kind: " ", text }));
	if (x.length * y.length > 4_000_000)
		steps.push(...x.map((text) => ({ kind: "-" as const, text })), ...y.map((text) => ({ kind: "+" as const, text })));
	else {
		// The longest common lines, from the end.
		const width = y.length + 1;
		const table = new Uint32Array((x.length + 1) * width);
		for (let i = x.length - 1; i >= 0; i--)
			for (let j = y.length - 1; j >= 0; j--)
				table[i * width + j] =
					x[i] === y[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
		let [i, j] = [0, 0];
		while (i < x.length || j < y.length) {
			if (i < x.length && j < y.length && x[i] === y[j]) steps.push({ kind: " ", text: x[(j++, i++)] });
			else if (i < x.length && (j >= y.length || table[(i + 1) * width + j] >= table[i * width + j + 1]))
				steps.push({ kind: "-", text: x[i++] });
			else steps.push({ kind: "+", text: y[j++] });
		}
	}
	steps.push(...a.slice(a.length - end).map((text) => ({ kind: " " as const, text })));
	const near = new Uint8Array(steps.length);
	steps.forEach((s, i) => s.kind !== " " && near.fill(1, Math.max(0, i - 3), i + 4));
	const out: string[] = [];
	let [oldLine, newLine] = [1, 1];
	for (let i = 0; i < steps.length; ) {
		if (!near[i]) {
			oldLine++;
			newLine++;
			i++;
			continue;
		}
		const hunk: typeof steps = [];
		while (i < steps.length && near[i]) hunk.push(steps[i++]);
		const [removed, added] = [hunk.filter((s) => s.kind !== "+").length, hunk.filter((s) => s.kind !== "-").length];
		out.push(
			`@@ -${removed ? oldLine : 0},${removed} +${added ? newLine : 0},${added} @@`,
			...hunk.map((s) => (s.kind + s.text).replace("\0", "\n\\ No newline at end of file")),
		);
		oldLine += removed;
		newLine += added;
	}
	return out.length ? `${out.join("\n")}\n` : "";
}
