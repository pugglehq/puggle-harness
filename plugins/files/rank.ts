/** Lower is better; null when the letters are not all there, in order. */
export function score(path: string, needle: string): number | null {
	if (!needle) return path.split("/").length * 100 + path.length;
	const lower = path.toLowerCase();
	const name = lower.slice(lower.lastIndexOf("/") + 1);
	if (name.startsWith(needle)) return path.length;
	if (name.includes(needle)) return 1000 + name.indexOf(needle) + path.length;
	if (lower.includes(needle)) return 2000 + path.length;
	let at = 0;
	for (const c of lower) if (c === needle[at]) at++;
	return at >= needle.length ? 5000 + path.length : null;
}
export const rank = (files: string[], text: string, limit: number) =>
	files
		.flatMap((f) => {
			const s = score(f, text.toLowerCase());
			return s === null ? [] : [[s, f] as const];
		})
		.sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1))
		.slice(0, limit)
		.map(([, f]) => f);
