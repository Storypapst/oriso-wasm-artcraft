/**
 * Working together in one open document. The server gives every encrypted entry a number, and
 * everyone applies entries in that order:
 *  - `snap`: the whole document, up to entry `snap`;
 *  - `text` (WordCraft): a Yjs update of the body text, merged letter by letter;
 *  - `cells` (GridCraft): cell inputs and formatting commands; per cell the last entry wins.
 * What those do not cover (text formatting, tables, charts, undo) goes out as a snapshot shortly
 * after the change. PDFs cannot be merged: one person holds the pen, the others watch live.
 */
import { Doc, applyUpdate, encodeStateAsUpdate, mergeUpdates } from './vendor/yjs.js';
import { fromBase64, toBase64, randomId } from './crypto.js';

const TICK_MS = 300;
/** Edits of others wait until the person pauses typing this long, but not longer than MAX_HOLD_MS. */
const IDLE_MS = 180;
const MAX_HOLD_MS = 1_200;
const SNAP_MS = 700;
const COMPACT_AFTER = 250;
/** How often an untouched editor is checked for changes. */
const LOOK_MS = 2_500;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class LiveDoc {
	/** `load` gives the bytes to start from when nobody has the document open yet. */
	constructor({ store, craft, file, name, load, onState }) {
		Object.assign(this, { store, craft, file, name, load, onState });
		this.queue = [];
		this.recent = [];
		this.seq = 0; // the last entry applied here
		this.ownSnap = 0;
		this.snapAt = 0; // when a pending snapshot is due
		this.queuedAt = 0;
		this.lookedAt = 0;
		this.writer = true;
		this.driver = new { wordcraft: WordDriver, gridcraft: GridDriver, pdfcraft: PdfDriver }[craft.app](this);
	}

	async start() {
		let entries = await this.store.log(this.file);
		if (!entries.length) {
			const bytes = await this.load();
			await this.craft.open(this.name, bytes);
			await this.driver.begin();
			try {
				this.seq = this.ownSnap = await this.store.append(this.file, { t: 'snap', ...this.driver.state() }, bytes, { snap: 0, empty: true });
			} catch (error) {
				if (error.status !== 409) throw error;
				entries = await this.store.log(this.file); // someone else opened it at the same moment
			}
		}
		if (entries.length) {
			const snap = entries.findLast((e) => e.t === 'snap');
			if (!snap) throw new Error('no snapshot');
			await this.restore(snap, entries);
		}
		this.store.follow(this.file, this.seq, (news) => this.receive(news));
		this.running = this.run();
	}

	/** One thing at a time: steps, saving and replacing the document all drive the same editor. */
	exclusive(work) {
		const turn = (this.turn ?? Promise.resolve()).then(work);
		this.turn = turn.catch(() => {});
		return turn;
	}

	receive(entries) {
		if (!this.queue.length) this.queuedAt = Date.now();
		this.queue.push(...entries.filter((e) => e.seq > this.seq));
	}

	async run() {
		let failures = 0;
		while (!this.stopped) {
			await pause(TICK_MS);
			if (this.stopped) break;
			try {
				await this.exclusive(() => this.stopped || this.step());
				if (failures) this.onState({ trouble: false });
				failures = 0;
			} catch (error) {
				failures += 1;
				console.warn('wasm-artcraft: live step', error.message);
				// A hidden browser tab draws nothing, so the editor answers late; not a fault.
				if (failures === 3 && !document.hidden) this.onState({ trouble: true });
				await pause(Math.min(500 * failures, 5_000));
			}
		}
	}

	async step() {
		if (document.hidden && !this.flushing) return;
		// Every look makes the editor draw; without input there is hardly ever something new.
		if (this.craft.inputAt > this.lookedAt - 1_000 || Date.now() - this.lookedAt > LOOK_MS || this.snapAt || this.queue.length) {
			if (await this.craft.strays()) this.onState({ stray: true });
			this.lookedAt = Date.now();
			await this.driver.local();
		}
		if (this.snapAt && (Date.now() >= this.snapAt || this.flushing)) await this.sendSnapshot();
		const idle = Date.now() - this.craft.inputAt > IDLE_MS;
		if (this.queue.length && (idle || Date.now() - this.queuedAt > MAX_HOLD_MS) && (await this.driver.canApply())) await this.applyQueue();
		if (this.recent.length > COMPACT_AFTER && this.leads()) await this.sendSnapshot('compact');
	}

	/** Of everyone in the document, the one who tidies up the log. */
	leads() {
		const here = this.store.people.filter((p) => p.file === this.file).map((p) => p.client);
		return !here.length || here.sort()[0] === this.store.client;
	}

	async applyQueue() {
		const entries = this.queue.splice(0);
		const snap = entries.findLast((e) => e.t === 'snap' && e.why !== 'compact' && e.c !== this.store.client && e.seq > this.ownSnap);
		if (snap) await this.restore(snap, [...this.recent, ...entries]);
		else {
			await this.driver.apply(entries.filter((e) => e.c !== this.store.client && e.t !== 'snap'));
			this.remember(entries);
			const compact = entries.findLast((e) => e.t === 'snap');
			if (compact) this.recent = this.recent.filter((e) => e.seq > compact.snap);
			this.seq = Math.max(this.seq, entries.at(-1).seq);
		}
		const other = entries.findLast((e) => e.c !== this.store.client);
		if (other) this.onState({ changed: true });
	}

	/** Loads a snapshot and puts what it does not contain yet on top. */
	async restore(snap, entries) {
		const missing = entries.filter((e) => e.t !== 'snap' && e.seq > (snap.snap ?? 0) && !(e.c === snap.c && e.seq < snap.seq));
		await this.driver.restore(snap, missing);
		this.recent = entries.filter((e) => e.t !== 'snap' && e.seq > snap.seq);
		this.seq = Math.max(snap.seq, entries.at(-1)?.seq ?? 0);
		this.snapAt = 0;
	}

	remember(entries) {
		this.recent.push(...entries.filter((e) => e.t !== 'snap'));
		if (this.recent.length > 4 * COMPACT_AFTER) this.recent.splice(0, COMPACT_AFTER);
	}

	async send(head) {
		const seq = await this.store.append(this.file, head);
		this.remember([{ ...head, seq, c: this.store.client }]);
		this.onState({ changed: true });
		return seq;
	}

	/** A change that edits cannot carry: send the whole document once the person pauses. */
	needSnapshot() {
		this.snapAt = Date.now() + SNAP_MS;
	}

	async sendSnapshot(why) {
		const base = this.seq;
		const due = this.snapAt;
		this.snapAt = 0;
		try {
			const bytes = await this.craft.bytes();
			this.ownSnap = await this.store.append(this.file, { t: 'snap', why, ...this.driver.state() }, bytes, { snap: base });
		} catch (error) {
			this.snapAt = due || (why ? 0 : Date.now());
			throw error;
		}
		this.driver.sent?.();
		this.recent = this.recent.filter((e) => e.seq > base);
		if (!why) this.onState({ changed: true });
	}

	/** Everything typed so far reaches the others; used before leaving or saving. */
	flush() {
		return this.exclusive(async () => {
			this.flushing = true;
			try {
				await this.driver.flush?.();
				await this.driver.local();
				if (this.snapAt) await this.sendSnapshot();
			} finally {
				this.flushing = false;
			}
		});
	}

	/** Replaces the document for everyone (an older version, or one edited in its own tab). */
	replace(bytes) {
		return this.exclusive(async () => {
			await this.craft.open(this.name, bytes);
			await this.driver.begin();
			this.queue = [];
			this.recent = [];
			this.snapAt = 0;
			this.ownSnap = await this.store.append(this.file, { t: 'snap', ...this.driver.state() }, bytes, { snap: this.seq });
			this.onState({ changed: true });
		});
	}

	stop() {
		this.stopped = true;
		this.store.follow(null);
		this.driver.stop?.();
	}
}

// ---------- WordCraft ----------

const utf8 = new TextEncoder();
/** Stands for a table, or a paragraph holding a picture or field: not editable letter by letter. */
const OBJECT = '￼';

/** The body as text plus, for every character, how it is formatted. */
export function flatten(blocks) {
	let text = '';
	const format = [];
	for (const block of blocks) {
		const { index, len, text: raw, runs, languageRuns, ...look } = block;
		const plain = block.type === 'paragraph' && utf8.encode(raw ?? '').length === (len ?? 0) && !/[\n￼]/.test(raw ?? '');
		if (plain) {
			let offset = 0;
			for (const char of raw) {
				const run = runs?.find((r) => offset >= r.start && offset < r.end);
				const props = run ? JSON.stringify(run.props) : '';
				for (let i = 0; i < char.length; i++) format.push(props);
				offset += utf8.encode(char).length;
			}
			text += raw;
		} else {
			text += OBJECT;
			format.push(JSON.stringify({ ...look, raw, runs }));
		}
		text += '\n';
		format.push(plain ? JSON.stringify(look) : '');
	}
	return { text, format };
}

/** The one changed span between two texts; never splits a surrogate pair. */
export function difference(before, after) {
	let start = 0;
	const limit = Math.min(before.length, after.length);
	while (start < limit && before[start] === after[start]) start += 1;
	if (start && /[\uD800-\uDBFF]/.test(before[start - 1])) start -= 1;
	let end = 0;
	while (end < limit - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1;
	if (end && /[\uDC00-\uDFFF]/.test(before[before.length - end])) end -= 1;
	return { start, remove: before.length - end - start, insert: after.slice(start, after.length - end) };
}

/** True when typing alone explains the new formatting, so the others get it from the text too. */
export function onlyTyped(before, after, { start, remove, insert }) {
	if (insert.includes(OBJECT) || before.text.slice(start, start + remove).includes(OBJECT)) return false;
	for (let i = 0; i < start; i++) if (before.format[i] !== after.format[i]) return false;
	const shift = insert.length - remove;
	for (let i = start + remove; i < before.format.length; i++) if (before.format[i] !== after.format[i + shift]) return false;
	const lineStart = before.text.lastIndexOf('\n', start - 1) + 1;
	const near = start > lineStart ? before.format[start - 1] : before.text[start] !== '\n' ? before.format[start] : undefined;
	const lineEnd = before.text.indexOf('\n', start);
	for (let i = 0; i < insert.length; i++) {
		if (insert[i] === '\n' ? after.format[start + i] !== before.format[lineEnd] : near !== undefined ? after.format[start + i] !== near : after.format[start + i] !== '') return false;
	}
	return true;
}

const place = (text, index) => {
	const before = text.slice(0, index);
	const line = before.lastIndexOf('\n') + 1;
	return { story: 'body', path: [before.split('\n').length - 1], off: utf8.encode(before.slice(line)).length };
};
const indexOf = (text, pos) => {
	const lines = text.split('\n');
	let index = 0;
	for (let i = 0; i < pos.path[0]; i++) index += lines[i].length + 1;
	let bytes = 0;
	for (const char of lines[pos.path[0]] ?? '') {
		if (bytes >= pos.off) break;
		bytes += utf8.encode(char).length;
		index += char.length;
	}
	return index;
};

/** Where an index lands after the changes `delta` (Yjs) describes. */
export function moved(index, delta) {
	let at = 0;
	let result = index;
	for (const part of delta) {
		if (part.retain) at += part.retain;
		else if (part.insert) {
			if (at < result) result += part.insert.length;
			at += part.insert.length;
		} else if (part.delete && at < result) result = Math.max(at, result - part.delete);
	}
	return result;
}

class WordDriver {
	constructor(live) {
		this.live = live;
		this.craft = live.craft;
	}

	async read() {
		const [{ blocks }, history] = await Promise.all([
			this.craft.run('document.inspect', { text: true }),
			this.craft.run('edit.undoHistory').catch(() => ({}))
		]);
		return { ...flatten(blocks), undo: `${history.depth ?? ''}:${history.undo?.[0] ?? ''}` };
	}

	fresh(epoch) {
		this.epoch = epoch;
		this.doc = new Doc();
		this.doc.on('update', (update, origin) => origin === 'local' && this.out.push(update));
		this.ytext = this.doc.getText('body');
		this.out = [];
	}

	async begin() {
		this.fresh(randomId());
		this.now = await this.read();
		this.ytext.insert(0, this.now.text);
		this.out = [];
	}

	state() {
		this.sending = this.out.length;
		return { epoch: this.epoch, y: toBase64(encodeStateAsUpdate(this.doc)) };
	}

	/** The snapshot with the last `state()` arrived: those updates need no entry of their own. */
	sent() {
		this.out.splice(0, this.sending ?? 0);
	}

	canApply() {
		return !this.craft.composing;
	}

	/** What was typed here since the last look, sent to the others. */
	async local() {
		await this.take();
		// A snapshot that is due brings the text along, together with the table or format it needs.
		if (this.out.length && !this.live.snapAt) {
			const update = mergeUpdates(this.out);
			this.out = [];
			try {
				await this.live.send({ t: 'text', epoch: this.epoch, u: toBase64(update) });
			} catch (error) {
				this.out.unshift(update); // sent again with the next step
				throw error;
			}
		}
	}

	/** Keys wait while `work` runs; what was typed before is taken over first. */
	still(work) {
		return this.craft.hold(async () => {
			if (this.now) {
				// Keys that came just before are worked off in this frame.
				await this.craft.run('document.selection');
				await this.take();
			}
			return work();
		});
	}

	async take() {
		const after = await this.read();
		const before = this.now;
		const change = difference(before.text, after.text);
		const changed = change.remove || change.insert;
		if (!onlyTyped(before, after, change)) this.live.needSnapshot();
		// Header, footnote, comment, page setup: the body is the same but there is a new step to undo.
		else if (!changed && after.undo !== before.undo) this.live.needSnapshot();
		this.now = after;
		if (changed) {
			this.doc.transact(() => {
				if (change.remove) this.ytext.delete(change.start, change.remove);
				if (change.insert) this.ytext.insert(change.start, change.insert);
			}, 'local');
		}
	}

	merge(updates) {
		let delta = [];
		const watch = (event) => (delta = event.delta);
		this.ytext.observe(watch);
		applyUpdate(this.doc, mergeUpdates(updates), 'remote');
		this.ytext.unobserve(watch);
		return delta;
	}

	async apply(entries) {
		const updates = entries.filter((e) => e.t === 'text' && e.epoch === this.epoch).map((e) => fromBase64(e.u));
		if (!updates.length) return;
		await this.still(async () => {
			const delta = this.merge(updates);
			if (delta.length) await this.edit(delta);
		});
	}

	/** Puts `delta` into the editor in one go, so the person's caret stays where they write. */
	async edit(delta) {
		const { text } = this.now;
		const run = (command, params) => this.craft.run(command, params);
		const selection = await run('document.selection');
		const steps = [];
		let at = 0;
		for (const part of delta) {
			if (part.retain) at += part.retain;
			else if (part.delete) {
				steps.push({ at, remove: part.delete, insert: '' });
				at += part.delete;
			} else steps.push({ at, remove: 0, insert: part.insert });
		}
		// A table or picture is in the snapshot that follows; here only its neighbours move.
		const known = steps.filter((s) => !(s.insert + text.slice(s.at, s.at + s.remove)).includes(OBJECT));
		const target = apply(text, steps);
		const commands = [['tools.autocorrect', { enabled: false }]];
		for (const step of known.toReversed()) {
			commands.push(['select.range', { anchor: place(text, step.at), focus: place(text, step.at + step.remove) }]);
			if (step.remove) commands.push(['text.delete', {}]);
			step.insert.split('\n').forEach((line, i) => {
				if (i) commands.push(['text.newParagraph', {}]);
				if (line) commands.push(['text.insert', { text: line, raw: true }]);
			});
		}
		const back = (pos) => {
			if (pos?.story !== 'body' || !pos.path) return pos;
			if (pos.path.length > 1) return { ...pos, path: [place(target, moved(indexOf(text, { path: [pos.path[0]], off: 0 }), delta)).path[0], ...pos.path.slice(1)] };
			return place(target, moved(indexOf(text, pos), delta));
		};
		if (selection.anchor) commands.push(['select.range', { anchor: back(selection.anchor), focus: back(selection.focus) }]);
		commands.push(['tools.autocorrect', { enabled: true }]);
		const results = await Promise.allSettled(commands.map(([command, params]) => run(command, params)));
		const failed = results.find((r) => r.status === 'rejected');
		if (failed) console.warn('wasm-artcraft: edit not applied', failed.reason?.message);
		const after = await this.read();
		// What differs now was typed here while the edit went in: the next look sends it.
		this.now = { ...after, text: target, format: after.text === target ? after.format : reformat(after, target) };
	}

	restore(snap, missing) {
		return this.still(() => this.load(snap, missing));
	}

	async load(snap, missing) {
		const keep = this.doc && this.epoch === snap.epoch;
		if (!keep) this.fresh(snap.epoch);
		const selection = keep ? await this.craft.run('document.selection').catch(() => null) : null;
		const before = this.now?.text;
		const delta = this.merge([fromBase64(snap.y), ...missing.filter((e) => e.epoch === snap.epoch).map((e) => fromBase64(e.u))]);
		await this.craft.open(this.live.name, snap.body);
		this.now = await this.read();
		const target = this.ytext.toString();
		const change = difference(this.now.text, target);
		if (change.remove || change.insert) {
			await this.edit([
				...(change.start ? [{ retain: change.start }] : []),
				...(change.insert ? [{ insert: change.insert }] : []),
				...(change.remove ? [{ delete: change.remove }] : [])
			]);
		}
		if (selection?.anchor?.story === 'body' && selection.anchor.path.length === 1 && before !== undefined) {
			const back = (pos) => place(target, Math.min(moved(indexOf(before, pos), delta), Math.max(0, target.length - 1)));
			await this.craft.run('select.range', { anchor: back(selection.anchor), focus: back(selection.focus) }).catch(() => {});
		}
		this.now.undo = (await this.read()).undo;
	}
}

const apply = (text, steps) => {
	let result = text;
	for (const step of steps.toReversed()) result = result.slice(0, step.at) + step.insert + result.slice(step.at + step.remove);
	return result;
};

/** The formatting `after` has, laid out for `text`, which differs from it in one span. */
const reformat = (after, text) => {
	const { start, remove, insert } = difference(after.text, text);
	return [...after.format.slice(0, start), ...Array.from(insert, () => after.format[Math.max(0, start - 1)] ?? ''), ...after.format.slice(start + remove)];
};

// ---------- GridCraft ----------

/** Looking around: nothing in the workbook changes. */
const LOOKS = /^(selection\.|view\.|window\.|ui\.|app\.|file\.(save|open|new|close|print|export|properties|options)|sheet\.(activate|read|next|previous)|edit\.(copy|find|clearClipboard)|document\.|engine\.|help\.)/;
/** Formatting of the selection: the same command on the same cells gives the same result. */
const FORMATS = /^(home\.(?!.*(insert|delete|paste|cut|copy|fill|sort|filter|painter|clear|merge|find|select|table|conditional))|format\.(?!.*(row|column|sheet|hide)))/i;

class GridDriver {
	constructor(live) {
		this.live = live;
		this.craft = live.craft;
		this.cells = new Map(); // "sheet!cell" -> number of the entry that set it last
		this.unsent = [];
	}

	async begin() {
		const windows = await this.craft.request('window.list');
		const main = windows.find((w) => w.active) ?? windows[0];
		// Edits of others go through a second window on the workbook, so they never touch this
		// person's selection or the cell they are typing in.
		const { window } = await this.craft.run('view.newWindow');
		await this.craft.run('window.activate', { window: main.window });
		this.window = window;
		this.seen = (await this.craft.request('engine.journal')).length;
		this.selection = (await this.craft.request('document.inspect')).selection;
		this.cells.clear();
		this.unsent = [];
	}

	state() {
		return {};
	}

	async canApply() {
		return true;
	}

	/** The journal and the workbook's state at the same moment. */
	async look() {
		let journal = await this.craft.request('engine.journal');
		if (journal.length === this.seen) return { journal };
		for (;;) {
			const info = await this.craft.request('document.inspect');
			const { length } = journal;
			journal = await this.craft.request('engine.journal');
			if (journal.length === length) return { journal, info };
		}
	}

	async local() {
		const { journal, info } = await this.look();
		// The journal keeps 10,000 steps; when it is cut, only a snapshot is certain.
		if (journal.length < this.seen) {
			this.seen = journal.length;
			return this.live.needSnapshot();
		}
		const news = journal.slice(this.seen).filter((e) => !LOOKS.test(e.command) || /^(selection\.|sheet\.activate)/.test(e.command));
		this.seen = journal.length;
		if (news.some((e) => !/^(selection\.|sheet\.activate)/.test(e.command))) {
			const sheet = info.sheets[info.activeSheet]?.name;
			const ops = [];
			let whole = news.some((e) => e.command === 'sheet.activate');
			// The cells each command worked on: as selected before it, if the journal tells.
			const moves = news.filter((e) => e.command.startsWith('selection.')).length;
			let range = moves ? this.selection : info.selection;
			let left = moves;
			for (const { command, params } of news) {
				if (command.startsWith('selection.')) {
					left -= 1;
					range = left === 0 ? info.selection : command === 'selection.set' ? (params.range ?? params.cell) : null;
				} else if (command === 'cell.set' && params.cell && !whole) ops.push({ sheet: params.sheet ?? sheet, cell: params.cell, set: params });
				else if (FORMATS.test(command) && range && !whole) ops.push({ sheet, range, command, params });
				else if (command !== 'sheet.activate') whole = true;
			}
			this.unsent.push(...ops);
			if (whole) this.live.needSnapshot();
		}
		if (info) this.selection = info.selection;
		if (this.unsent.length) {
			const ops = this.unsent;
			const seq = await this.live.send({ t: 'cells', ops });
			this.unsent = [];
			for (const op of ops) if (op.cell) this.cells.set(`${op.sheet}!${op.cell}`, seq);
		}
	}

	async apply(entries) {
		const commands = [];
		for (const { seq, t, ops } of entries) {
			if (t !== 'cells') continue;
			for (const op of ops) {
				if (op.cell) {
					const id = `${op.sheet}!${op.cell}`;
					if ((this.cells.get(id) ?? 0) > seq) continue; // a later entry set it already
					this.cells.set(id, seq);
					commands.push(['cell.set', { ...op.set, sheet: op.sheet }]);
				} else {
					commands.push(['selection.set', { range: op.range, sheet: op.sheet }], [op.command, op.params]);
				}
			}
		}
		if (!commands.length) return;
		await this.local();
		const results = await Promise.allSettled(
			commands.map(([command, params]) => this.craft.request('engine.execute', { command, params, window: this.window }))
		);
		const failed = results.find((r) => r.status === 'rejected');
		if (failed) console.warn('wasm-artcraft: edit not applied', failed.reason?.message);
		// Skip our own steps in the journal, but not what the person did meanwhile.
		const journal = await this.craft.request('engine.journal');
		const ours = commands.map(([command, params]) => JSON.stringify([command, sorted(params)]));
		const theirs = journal.slice(this.seen).filter((e) => {
			const i = ours.indexOf(JSON.stringify([e.command, sorted(e.params)]));
			if (i >= 0) ours.splice(i, 1);
			return i < 0;
		});
		this.seen = journal.length;
		if (theirs.some((e) => e.command === 'cell.set' || !LOOKS.test(e.command))) {
			const info = await this.craft.request('document.inspect');
			for (const { command, params } of theirs) {
				if (command === 'cell.set' && params.cell) this.unsent.push({ sheet: params.sheet ?? info.sheets[info.activeSheet]?.name, cell: params.cell, set: params });
				else if (!LOOKS.test(command)) this.live.needSnapshot();
			}
		}
	}

	async restore(snap, missing) {
		// Wait for a cell that is being typed in: loading the workbook would drop it.
		for (let i = 0; i < 40 && this.window && (await this.craft.request('document.inspect')).mode !== 'Ready'; i++) await pause(250);
		const before = this.window ? await this.craft.request('document.inspect').catch(() => null) : null;
		await this.craft.open(this.live.name, snap.body);
		await this.begin();
		await this.apply(missing);
		const sheet = before?.sheets[before.activeSheet]?.name;
		if (sheet) await this.craft.run('selection.set', { range: before.selection, sheet }).catch(() => {});
		this.seen = (await this.craft.request('engine.journal')).length;
	}
}

const sorted = (value) => Object.fromEntries(Object.entries(value ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)));

// ---------- PdfCraft ----------

const PEN_MS = 4_000;

class PdfDriver {
	constructor(live) {
		this.live = live;
		this.craft = live.craft;
		this.penAt = 0;
		this.looked = 0;
	}

	get pen() {
		return this.live.store.pens.get(this.live.file);
	}

	get writes() {
		return this.pen?.client === this.live.store.client;
	}

	async begin() {
		this.sum = undefined;
	}

	state() {
		return {};
	}

	canApply() {
		return true;
	}

	async local() {
		const { store, file } = this.live;
		if (Date.now() - this.penAt > PEN_MS) {
			this.penAt = Date.now();
			if (!this.pen || this.writes) await store.pen(file, 'take');
			else if (this.wanted) await store.pen(file, 'want');
		}
		if (this.writes) this.wanted = false;
		const input = this.craft.inputAt;
		const paused = Date.now() - input > SNAP_MS || this.live.flushing;
		// The editor only reports the first change after a save, so afterwards a copy of the PDF
		// is compared once the person paused.
		if (this.writes && paused && (this.craft.dirty || input > this.looked || this.sum === undefined)) {
			const changed = this.craft.dirty;
			this.looked = input;
			const bytes = await this.craft.bytes();
			const sum = await digest(bytes);
			if (changed || (this.sum !== undefined && this.sum !== sum)) {
				this.live.ownSnap = await store.append(file, { t: 'snap' }, bytes, { snap: this.live.seq });
				this.live.onState({ changed: true });
			}
			this.sum = sum;
		}
		if (this.writes && this.pen.want) {
			this.looked = Math.min(this.looked, input - 1);
			if (!this.handing) {
				this.handing = true;
				try {
					this.live.flushing = true;
					await this.local();
					await store.pen(file, 'release');
					this.penAt = Date.now();
				} finally {
					this.live.flushing = false;
					this.handing = false;
				}
			}
		}
	}

	/** Asks whoever writes to hand the pen over. */
	want() {
		this.wanted = true;
		this.penAt = 0;
	}

	async flush() {
		if (this.writes) this.looked = Math.min(this.looked, this.craft.inputAt - 1);
	}

	async apply() {}

	async restore(snap) {
		await this.craft.open(this.live.name, snap.body);
		this.sum = undefined;
		this.looked = this.craft.inputAt;
	}

	stop() {
		if (this.writes) this.live.store.pen(this.live.file, 'release').catch(() => {});
	}
}

const digest = async (bytes) => toBase64(await crypto.subtle.digest('SHA-256', bytes));
