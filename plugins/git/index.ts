import { decode, definePlugin, Machines, VersionControl, type Place } from "puggle";

const MOST = 2_000_000;

export default definePlugin((host) => {
	const git = async (p: Place, args: string) =>
		decode(await p.machine.run(p.folder, `git --no-optional-locks -c core.quotePath=false ${args}`));
	host.contribute(VersionControl, "git", {
		async changes(p) {
			// An unreachable machine is an error, a folder without git is not.
			const inside = decode(await p.machine.run(p.folder, "git rev-parse --is-inside-work-tree 2>/dev/null || true"));
			if (!inside.startsWith("true")) return null;
			const [branch, status, diff, log] = await Promise.all([
				git(p, "branch --show-current").catch(() => ""),
				git(p, "status --porcelain=v1 -z -uall"),
				git(p, "diff HEAD --no-color --no-ext-diff -M").catch(() => git(p, "diff --cached --no-color --no-ext-diff").catch(() => "")), // no commit yet
				git(p, "log -n 30 --format=%h%x1f%s%x1f%an%x1f%ct").catch(() => ""),
			]);
			const files: { state: string; path: string }[] = [];
			const parts = status.split("\0").filter(Boolean);
			for (let i = 0; i < parts.length; i++) {
				files.push({ state: parts[i].slice(0, 2).trim(), path: parts[i].slice(3) });
				if (/^[RC]/.test(parts[i])) i++; // the old name follows
			}
			const commits = log
				.split("\n")
				.filter(Boolean)
				.map((l) => {
					const [id, title, author, time] = l.split("\x1f");
					return { id, title, author, time: Number(time) };
				});
			return { branch: branch.trim(), files, diff: diff.slice(0, MOST), cut: diff.length > MOST, commits };
		},
		commit(p, id) {
			if (!/^[0-9a-f]+$/i.test(id)) throw new Error(`not a commit: ${id}`);
			return git(p, `show --no-color --no-ext-diff --format= ${id}`);
		},
	});
	const place = (id: string) => host.use(Machines).place(host.store.session(id));
	/** The first version control that knows the folder. */
	host.method("vcs.changes", async ({ sessionId }) => {
		const p = await place(sessionId);
		for (const { id, value } of host.all(VersionControl)) {
			const changes = await value.changes(p);
			if (changes) return { repository: true, vcs: id, ...changes };
		}
		return { repository: false };
	});
	host.method("vcs.commit", async ({ sessionId, vcs, id }) => host.get(VersionControl, vcs ?? "git")!.commit(await place(sessionId), id));
});
