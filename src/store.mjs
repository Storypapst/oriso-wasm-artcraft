import { DatabaseSync } from 'node:sqlite';
import { ApiError } from './auth.mjs';

const MB = 1024 * 1024;
export const LIMITS = { blob: 11 * MB, entry: 11 * MB, log: 36 * MB, context: 500 * MB, files: 300, versions: 50, meta: 8 * 1024, keys: 50 };

const ID = /^[A-Za-z0-9_-]{8,64}$/;
const REF = /^\$[A-Za-z0-9_\-:.+/=]{1,254}$/;
const PEN_MS = 15_000;
const PRESENCE_MS = 45_000;

/**
 * Files and live documents of every conversation. All of it is ciphertext made in the browsers
 * (AES-GCM, ui/crypto.js): names, contents, edits and cursors. The key is never here; `keys` only
 * holds the ids of the encrypted Matrix events that carry it.
 *
 * One process serves all requests: waiting polls, presence and pens are kept in memory.
 */
export class Store {
	constructor(path = ':memory:') {
		this.db = new DatabaseSync(path);
		this.db.exec(`
			PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;
			CREATE TABLE IF NOT EXISTS ctx (id TEXT PRIMARY KEY, seq INTEGER NOT NULL DEFAULT 0);
			CREATE TABLE IF NOT EXISTS keyref (ctx TEXT NOT NULL REFERENCES ctx ON DELETE CASCADE, ref TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (ctx, ref));
			CREATE TABLE IF NOT EXISTS file (ctx TEXT NOT NULL REFERENCES ctx ON DELETE CASCADE, id TEXT NOT NULL, meta TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (ctx, id));
			CREATE TABLE IF NOT EXISTS version (ctx TEXT NOT NULL, file TEXT NOT NULL, n INTEGER NOT NULL, meta TEXT NOT NULL, data BLOB NOT NULL, at INTEGER NOT NULL,
				PRIMARY KEY (ctx, file, n), FOREIGN KEY (ctx, file) REFERENCES file ON DELETE CASCADE);
			CREATE TABLE IF NOT EXISTS entry (ctx TEXT NOT NULL, file TEXT NOT NULL, seq INTEGER NOT NULL, snap INTEGER, data BLOB NOT NULL, at INTEGER NOT NULL,
				PRIMARY KEY (ctx, seq), FOREIGN KEY (ctx, file) REFERENCES file ON DELETE CASCADE);
			CREATE INDEX IF NOT EXISTS entry_file ON entry (ctx, file, seq);
		`);
		this.live = new Map(); // ctx -> { rev, waiters, presence, pens, keyAsk }
		this.statements = new Map();
	}

	sql(text) {
		let statement = this.statements.get(text);
		if (!statement) this.statements.set(text, (statement = this.db.prepare(text)));
		return statement;
	}

	tx(work) {
		this.db.exec('BEGIN IMMEDIATE');
		try {
			const result = work();
			this.db.exec('COMMIT');
			return result;
		} catch (error) {
			this.db.exec('ROLLBACK');
			throw error;
		}
	}

	room(ctx) {
		let room = this.live.get(ctx);
		if (!room) this.live.set(ctx, (room = { rev: 1, waiters: new Set(), presence: new Map(), pens: new Map(), keyAsk: 0 }));
		return room;
	}

	/** Wakes the polls of a conversation. `rev` changes with files, keys, presence and pens. */
	touch(ctx, rev = true) {
		const room = this.room(ctx);
		if (rev) room.rev += 1;
		for (const wake of [...room.waiters]) wake();
	}

	next(ctx) {
		this.sql('INSERT INTO ctx (id) VALUES (?) ON CONFLICT DO NOTHING').run(ctx);
		return this.sql('UPDATE ctx SET seq = seq + 1 WHERE id = ? RETURNING seq').get(ctx).seq;
	}

	seq(ctx) {
		return this.sql('SELECT seq FROM ctx WHERE id = ?').get(ctx)?.seq ?? 0;
	}

	checkRoom(ctx, size) {
		const used = this.sql(
			'SELECT (SELECT COALESCE(SUM(LENGTH(data)), 0) FROM version WHERE ctx = ?) + (SELECT COALESCE(SUM(LENGTH(data)), 0) FROM entry WHERE ctx = ?) AS used'
		).get(ctx, ctx).used;
		if (used + size > LIMITS.context) throw new ApiError(507, 'storage full');
	}

	state(ctx) {
		const room = this.room(ctx);
		const now = Date.now();
		for (const [id, p] of room.presence) if (now - p.at > PRESENCE_MS) room.presence.delete(id);
		for (const [file, pen] of room.pens) if (now - pen.at > PEN_MS) room.pens.delete(file);
		const versions = Map.groupBy(
			this.sql('SELECT file, n, meta, LENGTH(data) AS size, at FROM version WHERE ctx = ? ORDER BY n DESC').all(ctx),
			(v) => v.file
		);
		return {
			seq: this.seq(ctx),
			rev: room.rev,
			keys: this.sql('SELECT ref FROM keyref WHERE ctx = ? ORDER BY at, ref').all(ctx).map((k) => k.ref),
			keyAsk: now - room.keyAsk < 60_000,
			files: this.sql('SELECT id, meta, at FROM file WHERE ctx = ? ORDER BY at DESC').all(ctx).map((file) => ({
				...file,
				versions: (versions.get(file.id) ?? []).map(({ n, meta, size, at }) => ({ n, meta, size, at }))
			})),
			presence: [...room.presence].map(([id, p]) => ({ id, user: p.user, data: p.data })),
			pens: [...room.pens].map(([file, pen]) => ({ file, client: pen.client, want: pen.want }))
		};
	}

	/** Answers at once when something is new, else after `wait` ms. */
	async poll(ctx, { since, rev, file, wait, signal }) {
		const room = this.room(ctx);
		const news = () => room.rev !== rev || (file && this.sql('SELECT 1 FROM entry WHERE ctx = ? AND file = ? AND seq > ? LIMIT 1').get(ctx, file, since));
		if (!news() && wait > 0) {
			await new Promise((resolve) => {
				const done = () => {
					clearTimeout(timer);
					room.waiters.delete(check);
					signal?.removeEventListener('abort', done);
					resolve();
				};
				const check = () => news() && done();
				const timer = setTimeout(done, wait);
				room.waiters.add(check);
				signal?.addEventListener('abort', done);
			});
		}
		return {
			...(room.rev !== rev ? { state: this.state(ctx) } : { seq: this.seq(ctx) }),
			entries: file ? this.entries(ctx, file, since) : []
		};
	}

	entries(ctx, file, since = 0) {
		return this.sql('SELECT seq, snap, data FROM entry WHERE ctx = ? AND file = ? AND seq > ? ORDER BY seq')
			.all(ctx, file, since)
			.map(({ seq, snap, data }) => ({ seq, snap, data: Buffer.from(data).toString('base64') }));
	}

	addKey(ctx, ref, first) {
		if (!REF.test(ref ?? '')) throw new ApiError(400, 'bad ref');
		this.tx(() => {
			const keys = this.sql('SELECT ref FROM keyref WHERE ctx = ? ORDER BY at, ref').all(ctx).map((k) => k.ref);
			// Two browsers may make the first key at the same moment: only one wins.
			if (first && keys.length) throw new ApiError(409, 'key exists', { keys });
			if (keys.length >= LIMITS.keys) throw new ApiError(409, 'too many keys', { keys });
			this.sql('INSERT INTO ctx (id) VALUES (?) ON CONFLICT DO NOTHING').run(ctx);
			this.sql('INSERT INTO keyref VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(ctx, ref, Date.now());
		});
		this.room(ctx).keyAsk = 0;
		this.touch(ctx);
	}

	askKey(ctx) {
		const room = this.room(ctx);
		if (Date.now() - room.keyAsk < 10_000) return;
		room.keyAsk = Date.now();
		this.touch(ctx);
	}

	putFile(ctx, id, meta) {
		if (!ID.test(id ?? '') || !text(meta, LIMITS.meta)) throw new ApiError(400, 'bad file');
		this.tx(() => {
			this.sql('INSERT INTO ctx (id) VALUES (?) ON CONFLICT DO NOTHING').run(ctx);
			const count = this.sql('SELECT COUNT(*) AS n FROM file WHERE ctx = ? AND id <> ?').get(ctx, id).n;
			if (count >= LIMITS.files) throw new ApiError(507, 'too many files');
			this.sql('INSERT INTO file VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET meta = excluded.meta, at = excluded.at').run(ctx, id, meta, Date.now());
		});
		this.touch(ctx);
	}

	needFile(ctx, id) {
		if (!this.sql('SELECT 1 FROM file WHERE ctx = ? AND id = ?').get(ctx, id)) throw new ApiError(404, 'no such file');
	}

	deleteFile(ctx, id) {
		this.sql('DELETE FROM file WHERE ctx = ? AND id = ?').run(ctx, id);
		this.room(ctx).pens.delete(id);
		this.touch(ctx);
	}

	addVersion(ctx, id, meta, data) {
		if (!text(meta, LIMITS.meta) || !data.length) throw new ApiError(400, 'bad version');
		if (data.length > LIMITS.blob) throw new ApiError(413, 'too large');
		this.needFile(ctx, id);
		this.checkRoom(ctx, data.length);
		const now = Date.now();
		const n = this.tx(() => {
			const last = this.sql('SELECT COALESCE(MAX(n), 0) AS n FROM version WHERE ctx = ? AND file = ?').get(ctx, id).n;
			this.sql('INSERT INTO version VALUES (?, ?, ?, ?, ?, ?)').run(ctx, id, last + 1, meta, data, now);
			this.sql('DELETE FROM version WHERE ctx = ? AND file = ? AND n <= ?').run(ctx, id, last + 1 - LIMITS.versions);
			this.sql('UPDATE file SET at = ? WHERE ctx = ? AND id = ?').run(now, ctx, id);
			return last + 1;
		});
		this.touch(ctx);
		return n;
	}

	version(ctx, id, n) {
		const row = this.sql('SELECT data FROM version WHERE ctx = ? AND file = ? AND n = ?').get(ctx, id, n);
		if (!row) throw new ApiError(404, 'no such version');
		return Buffer.from(row.data);
	}

	/**
	 * Adds an edit or a snapshot; the returned number orders it for everyone. A snapshot contains
	 * everything up to `snap`, so older entries go. `empty`: only as the document's first entry.
	 */
	addEntry(ctx, id, data, { snap = null, empty = false } = {}) {
		if (!data.length) throw new ApiError(400, 'empty entry');
		if (data.length > LIMITS.entry) throw new ApiError(413, 'too large');
		this.needFile(ctx, id);
		this.checkRoom(ctx, data.length);
		const seq = this.tx(() => {
			if (empty && this.sql('SELECT 1 FROM entry WHERE ctx = ? AND file = ? LIMIT 1').get(ctx, id)) throw new ApiError(409, 'document is open already');
			const n = this.next(ctx);
			const base = snap === null ? null : Math.max(0, Math.min(Number(snap) || 0, n - 1));
			this.sql('INSERT INTO entry VALUES (?, ?, ?, ?, ?, ?)').run(ctx, id, n, base, data, Date.now());
			if (base !== null) this.sql('DELETE FROM entry WHERE ctx = ? AND file = ? AND seq <= ?').run(ctx, id, base);
			// A log is answered in one piece, so it must fit into memory several times.
			const { size } = this.sql('SELECT SUM(LENGTH(data)) AS size FROM entry WHERE ctx = ? AND file = ?').get(ctx, id);
			if (size > LIMITS.log) throw new ApiError(507, 'log full');
			return n;
		});
		this.touch(ctx, false);
		return seq;
	}

	setPresence(ctx, client, user, data) {
		if (!ID.test(client ?? '')) throw new ApiError(400, 'bad client');
		const room = this.room(ctx);
		const known = room.presence.get(client);
		if (known && known.user !== user) throw new ApiError(403, 'other user');
		if (data === null) {
			room.presence.delete(client);
			for (const [file, pen] of room.pens) if (pen.client === client) room.pens.delete(file);
			return this.touch(ctx);
		}
		if (!text(data, LIMITS.meta)) throw new ApiError(400, 'bad presence');
		if (!known && room.presence.size >= 200) throw new ApiError(429, 'too many clients');
		const changed = known?.data !== data;
		room.presence.set(client, { user, data, at: Date.now() });
		if (changed) this.touch(ctx);
	}

	/** One writer at a time for documents that cannot be merged (PDF). */
	pen(ctx, file, client, user, action) {
		this.needFile(ctx, file);
		const room = this.room(ctx);
		if (room.presence.get(client)?.user !== user) throw new ApiError(403, 'not here');
		const now = Date.now();
		const pen = room.pens.get(file);
		const free = !pen || now - pen.at > PEN_MS || pen.client === client;
		if (action === 'release') {
			if (pen?.client === client) {
				// The pen goes to whoever asked for it.
				if (pen.want && room.presence.has(pen.want)) room.pens.set(file, { client: pen.want, at: now, want: null });
				else room.pens.delete(file);
				this.touch(ctx);
			}
		} else if (free) {
			const fresh = pen?.client !== client;
			room.pens.set(file, { client, at: now, want: fresh ? null : pen.want, wantAt: pen?.wantAt });
			if (fresh) this.touch(ctx);
		} else if (action === 'want') {
			if (pen.want !== client) {
				Object.assign(pen, { want: client, wantAt: now });
				this.touch(ctx);
			} else if (now - pen.wantAt > 8_000) {
				// The holder did not answer (asleep or offline).
				room.pens.set(file, { client, at: now, want: null });
				this.touch(ctx);
			}
		}
		return { client: room.pens.get(file)?.client ?? null };
	}

	/** Everything of a conversation, e.g. after the core deleted the case. */
	purge(ctx) {
		this.sql('DELETE FROM ctx WHERE id = ?').run(ctx);
		this.touch(ctx);
		this.live.delete(ctx);
	}
}

const text = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
