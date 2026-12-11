/**
 * The file store of one conversation, shared by everyone in it. `RoomStore` keeps it encrypted on
 * the add-on's server; `LocalStore` is the same interface in this tab's memory, for a host that
 * offers no room access.
 */
import { fromBase64, importSecret, newSecret, randomId, seal, toBase64, unseal } from './crypto.js';

const HEARTBEAT_MS = 15_000;
const POLL_WAIT_MS = 18_000;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class LocalStore {
	constructor(onChange, user) {
		this.onChange = onChange;
		this.user = user;
		this.client = randomId();
		this.shared = false;
		this.status = 'local';
		this.settings = {};
		this.files = [];
		this.people = [];
		this.pens = new Map();
	}
	async connect() {
		this.onChange();
	}
	close() {}
	async save(file, name, bytes) {
		let entry = file && this.files.find((f) => f.id === file);
		if (!entry) this.files.unshift((entry = { id: file ?? randomId(), versions: [] }));
		const at = Date.now();
		const n = (entry.versions[0]?.n ?? 0) + 1;
		entry.versions.unshift({ n, name, by: this.user.name, size: bytes.byteLength, at, bytes: bytes.slice(0) });
		Object.assign(entry, { name, by: this.user.name, at });
		this.files.sort((a, b) => b.at - a.at);
		this.onChange();
		return { id: entry.id, n };
	}
	async read(id, n) {
		const entry = this.files.find((f) => f.id === id);
		const version = n ? entry.versions.find((v) => v.n === n) : entry.versions[0];
		return version.bytes.slice(0);
	}
	async rename(id, name) {
		this.files.find((f) => f.id === id).name = name;
		this.onChange();
	}
	async remove(id) {
		this.files = this.files.filter((f) => f.id !== id);
		this.onChange();
	}
	setPresence() {}
}

export class StoreError extends Error {
	constructor(status, body) {
		super(body?.error ?? `request failed (${status})`);
		this.status = status;
		this.body = body;
	}
}

export class RoomStore {
	/** `room` is the host's secret channel (`shareSecret`, `readSecret`), `api` calls our server. */
	constructor({ api, room, user }, onChange) {
		Object.assign(this, { api, room, user, onChange });
		this.client = randomId();
		this.shared = true;
		this.status = 'connecting'; // ready | locked (key not readable yet) | denied | offline
		this.settings = {};
		this.files = [];
		this.people = [];
		this.pens = new Map();
		this.key = null;
		this.state = null;
		this.metas = new Map();
		this.refs = new Set();
		this.presence = null;
		this.live = null; // { file, since, onEntries }
		this.closed = false;
	}

	// ---------- requests ----------

	async call(method, path, body, signal) {
		const response = await this.api(path, {
			method,
			signal,
			...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
		});
		if (!response.ok) throw new StoreError(response.status, await response.json().catch(() => null));
		return response;
	}

	async json(method, path, body, signal) {
		return (await this.call(method, path, body, signal)).json();
	}

	async connect() {
		while (!this.closed) {
			try {
				const { settings, ...state } = await this.json('GET', '/state');
				if (this.closed) return;
				this.settings = settings;
				await this.take(state);
				this.loop();
				this.heartbeat = setInterval(() => this.sendPresence(), HEARTBEAT_MS);
				if (this.presence) this.sendPresence();
				return;
			} catch (error) {
				if (this.closed) return;
				this.status = error.status === 403 || error.status === 401 ? 'denied' : 'offline';
				this.onChange();
				// A case accepted a moment ago answers 403 for up to a minute; keep asking.
				await pause(5_000);
			}
		}
	}

	async loop() {
		let failures = 0;
		while (!this.closed) {
			const live = this.live;
			this.abort = new AbortController();
			const query = new URLSearchParams({ rev: this.state.rev, wait: POLL_WAIT_MS });
			if (live) {
				query.set('file', live.file);
				query.set('since', live.since);
			}
			try {
				const answer = await this.json('GET', `/poll?${query}`, undefined, this.abort.signal);
				if (this.closed) return;
				if (failures || this.status === 'offline') {
					failures = 0;
					this.status = this.key || !this.state.keys.length ? 'ready' : 'locked';
					this.onChange();
				}
				if (answer.state) await this.take(answer.state);
				if (live && live === this.live && answer.entries.length) {
					live.since = answer.entries.at(-1).seq;
					await live.onEntries(await this.openEntries(live.file, answer.entries));
				}
			} catch (error) {
				if (this.closed) return;
				if (error.name === 'AbortError') continue;
				failures += 1;
				if (failures > 1) {
					this.status = error.status === 403 ? 'denied' : 'offline';
					this.onChange();
				}
				await pause(Math.min(1_000 * 2 ** failures, 15_000));
			}
		}
	}

	close() {
		if (this.closed) return;
		this.closed = true;
		this.abort?.abort();
		clearInterval(this.heartbeat);
		this.call('POST', '/presence', { client: this.client, data: null }).catch(() => {});
	}

	// ---------- key ----------

	async findKey(refs) {
		for (const ref of refs) {
			if (this.key) return;
			if (this.refs.has(ref)) continue;
			const secret = await this.room.readSecret(ref).catch(() => null);
			if (!secret) continue;
			this.secret = secret;
			this.key = await importSecret(secret);
		}
	}

	/** The key; made and put into the room when the first file is saved, not when a panel opens. */
	async ensureKey() {
		if (this.key) return this.key;
		this.making ??= (async () => {
			const { keys } = await this.json('GET', '/state');
			await this.findKey(keys);
			if (this.key) return this.key;
			if (keys.length) throw new StoreError(423, { error: 'key not here yet' });
			const secret = newSecret();
			const ref = await this.room.shareSecret(secret);
			try {
				await this.call('POST', '/keys', { ref, first: true });
				this.secret = secret;
				this.key = await importSecret(secret);
			} catch (error) {
				if (error.status !== 409) throw error;
				await this.findKey(error.body.keys);
				if (!this.key) throw new StoreError(423, { error: 'key not here yet' });
			}
			return this.key;
		})().finally(() => (this.making = null));
		return this.making;
	}

	/** Someone new in the room cannot read the old event: whoever has the key sends it once more. */
	async passKeyOn() {
		if (this.passing) return;
		this.passing = true;
		await pause(Math.random() * 3_000);
		try {
			if (!this.closed && this.state.keyAsk && this.key) {
				const ref = await this.room.shareSecret(this.secret);
				await this.call('POST', '/keys', { ref });
			}
		} catch {
			// Another member may answer, or the next request.
		} finally {
			this.passing = false;
		}
	}

	// ---------- state ----------

	async take(state) {
		this.state = state;
		if (!this.key && state.keys.length) {
			await this.findKey(state.keys);
			if (!this.key) {
				this.status = 'locked';
				if (!state.keyAsk) this.call('POST', '/keys/ask').catch(() => {});
				// The event may still be on its way to this device.
				clearTimeout(this.retry);
				this.retry = setTimeout(() => !this.closed && !this.key && this.take(this.state), 4_000);
				this.onChange();
				return;
			}
		}
		this.status = 'ready';
		if (state.keyAsk && this.key) this.passKeyOn();
		const files = [];
		for (const file of state.files) {
			const meta = await this.meta('file', file.id, file.meta);
			if (!meta) continue;
			const versions = [];
			for (const version of file.versions) {
				const head = await this.meta('version-meta', file.id, version.meta);
				if (head) versions.push({ ...head, n: version.n, at: version.at });
			}
			files.push({ id: file.id, ...meta, at: file.at, versions });
		}
		const people = [];
		for (const p of state.presence) {
			const head = await this.meta('presence', '', p.data);
			if (head) people.push({ ...head, client: p.id, user: p.user, me: p.id === this.client });
		}
		this.files = files;
		this.people = people;
		this.pens = new Map(state.pens.map((pen) => [pen.file, pen]));
		this.onChange();
	}

	async meta(kind, id, sealed) {
		if (!this.key) return null;
		// Kept per place: a name moved elsewhere by the server must fail there, not come from here.
		const place = `${kind}:${id}|${sealed}`;
		const known = this.metas.get(place);
		if (known) return known;
		try {
			const { head } = await unseal(this.key, `${kind}:${id}`, fromBase64(sealed));
			if (this.metas.size > 2_000) this.metas.clear();
			this.metas.set(place, head);
			return head;
		} catch {
			return null;
		}
	}

	async sealText(kind, id, head) {
		return toBase64(await seal(await this.ensureKey(), `${kind}:${id}`, head));
	}

	// ---------- files ----------

	async create(name, id = randomId()) {
		await this.call('PUT', `/files/${id}`, { meta: await this.sealText('file', id, { name, by: this.user.name }) });
		return id;
	}

	/** Saves `bytes` as a new version everyone sees; without `id` as a new file. */
	async save(id, name, bytes) {
		const known = id && this.files.find((f) => f.id === id);
		const file = known && known.name === name ? id : await this.create(name, id ?? undefined);
		const key = await this.ensureKey();
		const { n } = await this.json('POST', `/files/${file}/versions`, {
			meta: await this.sealText('version-meta', file, { name, by: this.user.name, size: bytes.byteLength }),
			data: toBase64(await seal(key, `version:${file}`, { name }, bytes))
		});
		return { id: file, n };
	}

	async read(id, n = this.files.find((f) => f.id === id)?.versions[0]?.n) {
		if (!n) return null;
		const response = await this.call('GET', `/files/${id}/versions/${n}`);
		return (await unseal(await this.ensureKey(), `version:${id}`, await response.arrayBuffer())).body;
	}

	async rename(id, name) {
		const file = this.files.find((f) => f.id === id);
		await this.call('PUT', `/files/${id}`, { meta: await this.sealText('file', id, { name, by: file?.by ?? this.user.name }) });
	}

	async remove(id) {
		await this.call('DELETE', `/files/${id}`);
	}

	// ---------- live documents ----------

	async openEntries(file, entries) {
		const key = await this.ensureKey();
		const opened = [];
		for (const { seq, snap, data } of entries) {
			try {
				const { head, body } = await unseal(key, `log:${file}`, fromBase64(data));
				opened.push({ seq, snap, ...head, body });
			} catch {
				console.warn('wasm-artcraft: unreadable entry', seq);
			}
		}
		return opened;
	}

	async log(file) {
		return this.openEntries(file, (await this.json('GET', `/files/${file}/log`)).entries);
	}

	/** Adds an entry; answers its place in the order everyone applies entries in. */
	async append(file, head, body, options = {}) {
		const data = toBase64(await seal(await this.ensureKey(), `log:${file}`, { ...head, c: this.client }, body));
		return (await this.json('POST', `/files/${file}/log`, { data, ...options })).seq;
	}

	follow(file, since, onEntries) {
		this.live = file ? { file, since, onEntries } : null;
		this.abort?.abort();
	}

	pen(file, action) {
		return this.json('POST', `/files/${file}/pen`, { client: this.client, action });
	}

	setPresence(data) {
		this.presence = data;
		return this.sendPresence();
	}

	async sendPresence() {
		// Without a key there is nothing to share yet, and nobody could read it.
		if (!this.presence || !this.key || this.closed) return;
		const text = JSON.stringify(this.presence);
		if (text !== this.presenceText) {
			this.presenceText = text;
			this.presenceData = await this.sealText('presence', '', { name: this.user.name, ...this.presence });
		}
		await this.call('POST', '/presence', { client: this.client, data: this.presenceData }).catch(() => {});
	}
}
