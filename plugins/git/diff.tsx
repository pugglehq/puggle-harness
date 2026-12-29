import { cx, memo, t, useMemo, type ReactNode } from "puggle/page";

export interface Line {
	kind: "add" | "del" | "same" | "hunk";
	text: string;
	old?: number;
	new?: number;
}
export interface FileDiff {
	path: string;
	lines: Line[];
	added: number;
	removed: number;
	binary: boolean;
}

export function parseDiff(diff: string): FileDiff[] {
	const files: FileDiff[] = [];
	let file: FileDiff | undefined;
	let [oldLine, newLine, oldLeft, newLeft] = [0, 0, 0, 0];
	const begin = (path: string) => files.push((file = { path, lines: [], added: 0, removed: 0, binary: false }));
	for (const line of diff.split("\n")) {
		// Inside a hunk its header's counts say what a line is: a removed "-- x" is no file header.
		if (file && (oldLeft > 0 || newLeft > 0) && line[0] !== "\\") {
			const text = line.slice(1);
			if (line[0] === "+") {
				file.lines.push({ kind: "add", text, new: newLine++ });
				file.added++;
				newLeft--;
			} else if (line[0] === "-") {
				file.lines.push({ kind: "del", text, old: oldLine++ });
				file.removed++;
				oldLeft--;
			} else {
				file.lines.push({ kind: "same", text, old: oldLine++, new: newLine++ });
				oldLeft--;
				newLeft--;
			}
			continue;
		}
		const hunk = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)/);
		if (hunk) {
			if (!file) begin("");
			[oldLine, newLine, oldLeft, newLeft] = [Number(hunk[1]), Number(hunk[3]), Number(hunk[2] ?? 1), Number(hunk[4] ?? 1)];
			// Where it begins at the first line, nothing is left out.
			if (Number(hunk[1]) > 1 || hunk[5]) file!.lines.push({ kind: "hunk", text: hunk[5].trim() });
		} else if (line.startsWith("diff --git ")) begin(line.replace(/^.* "?b\//, "").replace(/"$/, ""));
		else if (line.startsWith("+++ b/") && file) file.path = line.slice(6).replace(/\t$/, "");
		else if (line.startsWith("Binary files") && file) file.binary = true;
	}
	return files;
}

export const Diff = memo(function Diff({
	diff,
	onLine,
	below,
}: {
	diff: string;
	onLine?(file: string, line: Line): void;
	below?(file: string, line: Line): ReactNode;
}) {
	const files = useMemo(() => parseDiff(diff), [diff]);
	const body = (file: FileDiff) =>
		file.binary ? (
			<p className="muted pad">{t("files.binary")}</p>
		) : (
			<div className="diff-lines">
				{file.lines.map((line, i) => {
					const n = line.new ?? line.old;
					return (
						<div key={i}>
							<div className={cx("diff-line", line.kind)}>
								{onLine && line.kind !== "hunk" ? (
									<button
										type="button"
										className="number"
										title={t("changes.comment")}
										aria-label={`${t("changes.comment")} ${n}`}
										onClick={() => onLine(file.path, line)}
									>
										{n}
									</button>
								) : (
									<span className="number">{n}</span>
								)}
								<code>{line.kind === "hunk" ? `⋯ ${line.text}` : line.text || " "}</code>
							</div>
							{below?.(file.path, line)}
						</div>
					);
				})}
			</div>
		);
	return (
		<>
			{files.map((file, i) =>
				file.path ? (
					<details key={file.path + i} className="diff" open={file.lines.length < 600}>
						<summary>
							<span className="path">{file.path}</span>
							<span className="added">+{file.added}</span>
							<span className="removed">−{file.removed}</span>
						</summary>
						{body(file)}
					</details>
				) : (
					<div key={i} className="diff">
						{body(file)}
					</div>
				),
			)}
		</>
	);
});
