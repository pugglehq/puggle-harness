/** Everything in one SQLite file. A session is a tree of entries: going back never deletes one. */
import { Database } from "bun:sqlite";
import type { Entry, EntryData, Session, Space, Store, Thing } from "./api.ts";
import { errorText, newId, textOf } from "./util.ts";

/** Append-only: add a step, never change one. */
const MIGRATIONS = [
	`CREATE TABLE spaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, icon TEXT NOT NULL,
		folder TEXT, position INTEGER NOT NULL);
	 CREATE TABLE sessions (id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
		parent_id TEXT REFERENCES sessions(id) ON DELETE CASCADE, title TEXT NOT NULL, folder TEXT NOT NULL,
		machine TEXT, provider TEXT NOT NULL, model TEXT NOT NULL, thinking TEXT NOT NULL, head TEXT,
		external_id TEXT, pinned INTEGER NOT NULL, archived INTEGER NOT NULL, unread INTEGER NOT NULL,
		created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
	 CREATE INDEX sessions_recent ON sessions(archived, updated_at DESC);
	 CREATE TABLE entries (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
		parent_id TEXT, created_at INTEGER NOT NULL, data TEXT NOT NULL);
	 CREATE INDEX entries_session ON entries(session_id);
	 CREATE VIRTUAL TABLE entries_text USING fts5(text, session_id UNINDEXED, entry_id UNINDEXED,
		tokenize='unicode61 remove_diacritics 2');
	 CREATE TRIGGER entries_gone AFTER DELETE ON entries BEGIN DELETE FROM entries_text WHERE entry_id = old.id; END;
	 CREATE TABLE documents (id TEXT PRIMARY KEY, session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
		kind TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL, version INTEGER NOT NULL,
		created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
	 CREATE TABLE document_versions (document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
		version INTEGER NOT NULL, content TEXT NOT NULL, author TEXT NOT NULL, created_at INTEGER NOT NULL,
		PRIMARY KEY (document_id, version));
	 CREATE TABLE kv (scope TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (scope, key));`,
	// Documents became things. A place is 'global', 'space:<id>' or 'session:<id>'.
	`CREATE TABLE things (id TEXT PRIMARY KEY, kind TEXT NOT NULL, place TEXT NOT NULL, title TEXT NOT NULL, data TEXT NOT NULL,
		version INTEGER NOT NULL, author TEXT NOT NULL, disabled INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL);
	 CREATE INDEX things_place ON things(place, kind);
	 CREATE TABLE thing_versions (thing_id TEXT NOT NULL REFERENCES things(id) ON DELETE CASCADE, version INTEGER NOT NULL,
		data TEXT NOT NULL, author TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (thing_id, version));
	 CREATE TRIGGER session_things AFTER DELETE ON sessions BEGIN DELETE FROM things WHERE place = 'session:' || old.id; END;
	 CREATE TRIGGER space_things AFTER DELETE ON spaces BEGIN DELETE FROM things WHERE place = 'space:' || old.id; END;
	 INSERT INTO things SELECT id, kind, 'session:' || session_id, title,
		CASE kind WHEN 'board' THEN content ELSE json_object('text', content) END, version, 'agent', 0, created_at, updated_at
		FROM documents WHERE session_id IS NOT NULL AND (kind <> 'board' OR json_valid(content));
	 INSERT INTO thing_versions SELECT v.document_id, v.version, CASE d.kind WHEN 'board' THEN v.content ELSE json_object('text', v.content) END,
		v.author, v.created_at FROM document_versions v JOIN things d ON d.id = v.document_id WHERE d.kind <> 'board' OR json_valid(v.content);
	 DROP TABLE document_versions; DROP TABLE documents;
	 UPDATE sessions SET machine = 'ssh:' || machine WHERE machine IS NOT NULL;`,
	// Where an entry's text is in the index, which finds nothing by an entry's id without reading all of it.
	`ALTER TABLE entries ADD COLUMN text_id INTEGER;
	 UPDATE entries SET text_id = t.rowid FROM (SELECT rowid, entry_id FROM entries_text) t WHERE entries.id = t.entry_id;
	 DROP TRIGGER entries_gone;
	 CREATE TRIGGER entries_gone AFTER DELETE ON entries WHEN old.text_id IS NOT NULL BEGIN DELETE FROM entries_text WHERE rowid = old.text_id; END;`,
];

/** `spaceId` is the column `space_id`. */
const columns = (
	[
		"id",
		"spaceId",
		"parentId",
		"title",
		"folder",
		"machine",
		"provider",
		"model",
		"thinking",
		"head",
		"externalId",
		"pinned",
		"archived",
		"unread",
		"createdAt",
		"updatedAt",
	] as const
).map((key) => [key, key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)] as const);
const flags = new Set<string>(["pinned", "archived", "unread"]);
const names = columns.map(([, name]) => name).join(", ");
const toSession = (row: any): Session =>
	Object.fromEntries(columns.map(([key, name]) => [key, flags.has(key) ? !!row[name] : row[name]])) as any;
const toThing = (r: any): Thing => ({
	id: r.id,
	kind: r.kind,
	place: r.place,
	title: r.title,
	data: JSON.parse(r.data),
	version: r.version,
	author: r.author,
	disabled: !!r.disabled,
	createdAt: r.created_at,
	updatedAt: r.updated_at,
});

/** Every word is a quoted beginning, so what a person types is never read as search syntax. */
const ftsQuery = (text: string) =>
	text
		.split(/\s+/)
		.filter(Boolean)
		.map((w) => `"${w.replaceAll('"', '""')}"*`)
		.join(" ");

export function openStore(file: string): Store & { close(): void } {
	const db = new Database(file, { create: true, strict: true });
	db.run("PRAGMA journal_mode=WAL");
	db.run("PRAGMA synchronous=NORMAL");
	db.run("PRAGMA foreign_keys=ON");
	db.run("PRAGMA busy_timeout=5000");
	const { user_version } = db.query("PRAGMA user_version").get() as { user_version: number };
	if (user_version > MIGRATIONS.length) throw new Error("this data was written by a newer version of the app");
	for (let i = user_version; i < MIGRATIONS.length; i++) {
		db.transaction(() => {
			db.run(MIGRATIONS[i]);
			db.run(`PRAGMA user_version = ${i + 1}`);
		}).immediate();
	}

	const session = (id: string): Session => {
		const row = db.query(`SELECT ${names} FROM sessions WHERE id=?`).get(id);
		if (!row) throw new Error(`no session ${id}`);
		return toSession(row);
	};
	const thing = (id: string): Thing => {
		const row = db.query("SELECT * FROM things WHERE id=?").get(id);
		if (!row) throw new Error(`no thing ${id}`);
		return toThing(row);
	};
	const values = (s: Session) => columns.map(([key]) => (flags.has(key) ? Number(s[key]) : (s[key] as string | number | null)));

	return {
		sql: db,
		close: () => db.close(),
		spaces: () => db.query("SELECT * FROM spaces ORDER BY position, id").all() as Space[],
		putSpace: (s) =>
			void db
				.query(
					"INSERT INTO spaces VALUES (?1,?2,?3,?4,?5,?6) ON CONFLICT(id) DO UPDATE SET name=?2, color=?3, icon=?4, folder=?5, position=?6",
				)
				.run(s.id, s.name, s.color, s.icon, s.folder, s.position),
		deleteSpace: (id) => void db.query("DELETE FROM spaces WHERE id=?").run(id),
		sessions: (archived = false) =>
			db.query(`SELECT ${names} FROM sessions WHERE archived=? ORDER BY updated_at DESC`).all(Number(archived)).map(toSession),
		session,
		insertSession(given) {
			const now = Date.now();
			const s: Session = {
				id: newId(),
				parentId: null,
				title: "",
				folder: "",
				machine: null,
				provider: "",
				model: "",
				thinking: "medium",
				head: null,
				externalId: null,
				pinned: false,
				archived: false,
				unread: false,
				createdAt: now,
				updatedAt: now,
				...given,
			};
			db.query(`INSERT INTO sessions (${names}) VALUES (${columns.map(() => "?").join(",")})`).run(...values(s));
			return s;
		},
		updateSession: (id, change) =>
			db
				.transaction(() => {
					const s = session(id);
					if (typeof change === "function") change(s);
					else Object.assign(s, change);
					db.query(`UPDATE sessions SET ${columns.map(([, name]) => `${name}=?`).join(", ")} WHERE id=?`).run(...values(s), id);
					return s;
				})
				.immediate(),
		deleteSession: (id) => void db.query("DELETE FROM sessions WHERE id=?").run(id),

		append: (id, data) =>
			db
				.transaction(() => {
					const entry = { id: newId(), parentId: session(id).head, createdAt: Date.now(), ...data } as Entry;
					const text = data.kind === "message" && data.message.role !== "toolResult" ? textOf(data.message.content) : "";
					const textId = text
						? db.query("INSERT INTO entries_text (text, session_id, entry_id) VALUES (?,?,?)").run(text, id, entry.id).lastInsertRowid
						: null;
					db.query("INSERT INTO entries VALUES (?,?,?,?,?,?)").run(
						entry.id,
						id,
						entry.parentId,
						entry.createdAt,
						JSON.stringify(data),
						textId,
					);
					db.query("UPDATE sessions SET head=?, updated_at=? WHERE id=?").run(entry.id, entry.createdAt, id);
					return entry;
				})
				.immediate(),
		branch: (id, { before, limit = -1 } = {}) =>
			(
				db
					.query(`WITH RECURSIVE up(id, parent_id, created_at, data, depth) AS (
				SELECT id, parent_id, created_at, data, 0 FROM entries WHERE session_id = ?1 AND id = CASE WHEN ?2 IS NULL
					THEN (SELECT head FROM sessions WHERE id = ?1) ELSE (SELECT parent_id FROM entries WHERE id = ?2) END
				UNION ALL SELECT e.id, e.parent_id, e.created_at, e.data, up.depth + 1 FROM entries e JOIN up ON e.id = up.parent_id LIMIT ?3)
			 SELECT id, parent_id, created_at, data FROM up ORDER BY depth DESC`)
					.all(id, before ?? null, limit) as any[]
			).map((r) => ({ id: r.id, parentId: r.parent_id, createdAt: r.created_at, ...(JSON.parse(r.data) as EntryData) })),
		rewind(id, entry) {
			if (entry && !db.query("SELECT 1 FROM entries WHERE id=? AND session_id=?").get(entry, id))
				throw new Error(`no entry ${entry} in this session`);
			db.query("UPDATE sessions SET head=? WHERE id=?").run(entry, id);
		},
		search(text, { session: only, limit = 40 } = {}) {
			const query = ftsQuery(text);
			if (!query) return [];
			return db
				.query(`SELECT t.session_id sessionId, t.entry_id entryId, s.title, snippet(entries_text, 0, '', '', '…', 16) snippet, t.text, e.created_at createdAt
				FROM entries_text t JOIN sessions s ON s.id = t.session_id JOIN entries e ON e.id = t.entry_id
				WHERE entries_text MATCH ?1 AND (?2 IS NULL OR t.session_id = ?2) ORDER BY bm25(entries_text), e.created_at DESC LIMIT ?3`)
				.all(query, only ?? null, limit) as any;
		},

		things: ({ place, kind }) =>
			db
				.query("SELECT * FROM things WHERE (?1 IS NULL OR place=?1) AND (?2 IS NULL OR kind=?2) ORDER BY updated_at DESC")
				.all(place ?? null, kind ?? null)
				.map(toThing),
		thing,
		makeThing: ({ kind, place, title, data, author }) =>
			db
				.transaction(() => {
					const [id, now, text] = [newId(), Date.now(), JSON.stringify(data)];
					db.query("INSERT INTO things VALUES (?,?,?,?,?,1,?,0,?,?)").run(id, kind, place, title, text, author, now, now);
					db.query("INSERT INTO thing_versions VALUES (?,1,?,?,?)").run(id, text, author, now);
					return thing(id);
				})
				.immediate(),
		writeThing: (id, { data, title, disabled, version, author }) =>
			db
				.transaction(() => {
					const old = thing(id);
					if (version !== undefined && version !== null && version !== old.version)
						throw new Error(`it changed since it was read (now version ${old.version}): read it again`);
					const now = Date.now();
					const next = data === undefined ? old.version : old.version + 1;
					db.query("UPDATE things SET title=?, data=?, version=?, author=?, disabled=?, updated_at=? WHERE id=?").run(
						title ?? old.title,
						JSON.stringify(data ?? old.data),
						next,
						author,
						Number(disabled ?? old.disabled),
						now,
						id,
					);
					if (data !== undefined)
						db.query("INSERT INTO thing_versions VALUES (?,?,?,?,?)").run(id, next, JSON.stringify(data), author, now);
					return thing(id);
				})
				.immediate(),
		deleteThing: (id) => void db.query("DELETE FROM things WHERE id=?").run(id),
		thingVersions: (id) =>
			(
				db
					.query("SELECT version, author, created_at createdAt, data FROM thing_versions WHERE thing_id=? ORDER BY version DESC")
					.all(id) as any[]
			).map((r) => ({ ...r, data: JSON.parse(r.data) })),
		inEffect: (kind, s) =>
			[`session:${s.id}`, `space:${s.spaceId}`, "global"].flatMap((place) =>
				db.query("SELECT * FROM things WHERE place=? AND kind=? AND disabled=0 ORDER BY created_at").all(place, kind).map(toThing),
			),

		get(scope, key) {
			const row = db.query("SELECT value FROM kv WHERE scope=? AND key=?").get(scope, key) as { value: string } | null;
			return row ? JSON.parse(row.value) : null;
		},
		set(scope, key, value) {
			if (value === null || value === undefined) db.query("DELETE FROM kv WHERE scope=? AND key=?").run(scope, key);
			else
				db.query("INSERT INTO kv VALUES (?1,?2,?3) ON CONFLICT(scope,key) DO UPDATE SET value=?3").run(scope, key, JSON.stringify(value));
		},
		checkBackup,
		async backup(path) {
			// In a process of its own, so a large copy holds nobody up.
			const worker = Bun.spawn(
				[
					process.execPath,
					"-e",
					`const {Database}=require("bun:sqlite");new Database(process.argv[1]).query("VACUUM INTO ?").run(process.argv[2])`,
					file,
					path,
				],
				{ stderr: "pipe", env: { ...process.env, BUN_BE_BUN: "1" } },
			);
			if ((await worker.exited) !== 0)
				throw new Error((await new Response(worker.stderr).text()).trim().split("\n").pop() || "the copy failed");
		},
	};
}

/** Refuses a file that is not this app's, is damaged, or comes from a newer version. */
function checkBackup(path: string): void {
	let db: Database | undefined;
	try {
		db = new Database(path, { readonly: true });
		if ((db.query("PRAGMA integrity_check").get() as any).integrity_check !== "ok") throw new Error("damaged");
		const { user_version } = db.query("PRAGMA user_version").get() as any;
		if (user_version < 1 || user_version > MIGRATIONS.length) throw new Error("another version");
		db.query("SELECT count(*) FROM sessions").get();
	} catch (error) {
		throw new Error(`this file cannot be restored (${errorText(error)})`);
	} finally {
		db?.close();
	}
}
