import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { definePlugin, errorText } from "puggle";

export default definePlugin((host) => {
	const folder = join(host.paths.data, "backups");
	/** Keeps a copy of each of the last seven days the app was used. */
	const daily = async () => {
		mkdirSync(folder, { recursive: true });
		const today = join(folder, `${Math.floor(Date.now() / 86_400_000)}.db`);
		if (existsSync(today)) return;
		const draft = join(folder, "draft.tmp");
		rmSync(draft, { force: true });
		await host.store.backup(draft);
		renameSync(draft, today);
		// Copies made before a restore have other names, and stay.
		for (const old of readdirSync(folder)
			.filter((f) => /^\d+\.db$/.test(f))
			.sort()
			.reverse()
			.slice(7))
			rmSync(join(folder, old));
	};
	if (host.process !== "main") return;
	const timer = setTimeout(() => void daily().catch((e) => host.notify(`backup: ${errorText(e)}`, "error")), 20_000);
	host.onUnload(() => clearTimeout(timer));
	host.method("backup.now", daily);
	host.method("app.backup", async ({ path }) => {
		if (existsSync(path)) throw new Error(`${path} exists already`);
		await host.store.backup(path);
	});
	host.method("app.backups", () =>
		(existsSync(folder) ? readdirSync(folder) : [])
			.filter((f) => f.endsWith(".db"))
			.map((f) => ({ path: join(folder, f), createdAt: Math.round(statSync(join(folder, f)).mtimeMs) }))
			.sort((a, b) => b.createdAt - a.createdAt),
	);
	/** Checked now, put in place at the next start. */
	host.method("app.restore", ({ path }) => {
		const draft = join(host.paths.data, "restore.tmp");
		copyFileSync(path, draft);
		host.store.checkBackup(draft);
		renameSync(draft, join(host.paths.data, "restore.db"));
	});
});
