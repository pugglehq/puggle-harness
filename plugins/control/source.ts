/** The folder's name for `npm:package@version` or a git address. */
export function sourceName(source: string): string {
	if (source.startsWith("npm:")) {
		const m = source.slice(4).match(/^(@[a-z0-9~][\w.~-]*\/)?([a-z0-9~][\w.~-]*)(@[\w.^~-]+)?$/i);
		if (!m) throw new Error(`not a package: ${source.slice(4)}`);
		return `${m[1]?.slice(1, -1) ? `${m[1].slice(1, -1)}-` : ""}${m[2]}`;
	}
	if (!/^(https:\/\/|ssh:\/\/|git@)/.test(source)) throw new Error("give a git address, or npm:package");
	return source
		.replace(/\/+$/, "")
		.replace(/\.git$/, "")
		.split(/[/:]/)
		.pop()!;
}
