/**
 * One running editor (an iframe with a Craft web build): its postMessage bridge and its control
 * API (`window.<app>.execute|request`), plus what differs between the three editors.
 */
import { fromBase64, toBase64 } from './crypto.js';

const COMMAND_MS = 8_000;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Height of the editors' own bar that the panel's header replaces (tabs, "Exit Focus", File); the
 * frame is moved up by it. Holds for the editor versions pinned in the Dockerfile.
 */
export const CROP = {
	wordcraft: { compact: 40, classic: 0 },
	gridcraft: { compact: 34, classic: 0 },
	pdfcraft: { compact: 38, classic: 38 }
};

export class CraftError extends Error {}

export class Craft {
	constructor(frame, app, { onSave, onDirty, onFailed }) {
		Object.assign(this, { frame, app, onSave, onDirty, onFailed });
		this.waiting = null; // resolves with the bytes of the copy `bytes()` asked for
		this.ready = new Promise((resolve) => (this.isReady = resolve));
		this.inputAt = 0;
	}

	get window() {
		return this.frame.contentWindow;
	}

	get api() {
		return this.window?.[this.app];
	}

	/** A message of this editor's frame. */
	message(data) {
		const [app, kind] = String(data?.type ?? '').split(':');
		if (app !== this.app) return;
		if (kind === 'ready') this.started();
		else if (kind === 'save' && data.bytes) {
			if (this.waiting && (this.app !== 'wordcraft' || data.name?.startsWith(COPY))) {
				this.waiting(data.bytes);
				this.waiting = null;
			} else this.onSave(data.name, data.bytes);
		} else if (kind === 'dirty') {
			this.dirty = Boolean(data.dirty);
			this.onDirty(this.dirty);
		}
		else if (kind === 'failed') this.onFailed(String(data.error ?? ''));
	}

	/** The control API appears shortly after the ready message. */
	async started() {
		for (let i = 0; i < 100 && typeof this.api?.execute !== 'function'; i++) await pause(50);
		const touched = () => (this.inputAt = Date.now());
		for (const type of ['keydown', 'keyup', 'pointerdown', 'pointerup', 'wheel', 'paste', 'drop']) {
			this.window?.addEventListener(type, touched, { capture: true, passive: true });
		}
		for (const type of ['keydown', 'keyup']) this.window?.addEventListener(type, (event) => this.keep(event), { capture: true });
		this.window?.addEventListener('compositionstart', () => (this.composing = true), true);
		this.window?.addEventListener('compositionend', () => (this.composing = false), true);
		this.isReady();
	}

	/**
	 * Runs `work` while keys pressed in WordCraft wait, then types them. Without this a letter
	 * typed between reading the caret and putting it back would end up in the wrong place.
	 */
	async hold(work) {
		if (this.held) return work();
		this.held = [];
		try {
			return await work();
		} finally {
			// Further keys wait behind these, until there are none.
			while (this.held.length) {
				await Promise.allSettled(this.held.splice(0).map((type) => type()));
				await this.run('document.selection').catch(() => {});
			}
			this.held = null;
		}
	}

	/**
	 * The editor compares its hidden input field with what it held before, so a waiting letter must
	 * not get there: it goes in as a command instead.
	 */
	keep(event) {
		if (!this.held || this.composing || event.isComposing || /^(Dead|Process|Unidentified)$/.test(event.key)) return;
		const { target, type, key, code, location: side, repeat, ctrlKey, shiftKey, altKey, metaKey } = event;
		const plain = event.getModifierState('AltGraph') || !(ctrlKey || metaKey);
		const command = !plain ? null : [...key].length === 1 ? ['text.insert', { text: key }] : altKey || shiftKey ? null : { Enter: ['text.newParagraph'], Backspace: ['text.backspace'], Delete: ['text.delete'] }[key];
		if (type === 'keyup' && command) return;
		event.stopImmediatePropagation();
		// Copy, cut and paste are browser events of their own.
		if (plain || !/^[cvx]$/i.test(key)) event.preventDefault();
		this.held.push(
			command
				? () => this.run(...command)
				: () => target.dispatchEvent(new this.window.KeyboardEvent(type, { key, code, location: side, repeat, ctrlKey, shiftKey, altKey, metaKey, bubbles: true, cancelable: true }))
		);
	}

	/** Runs a command of the editor. Rejects when it refuses or does not answer. */
	run(command, params = {}) {
		return this.answer(() => this.api.execute(command, params), command);
	}

	request(method, params = {}) {
		return this.answer(() => this.api.request(method, params), method);
	}

	async answer(ask, label) {
		if (typeof this.api?.execute !== 'function') throw new CraftError('editor not ready');
		let timer;
		// PdfCraft only works off commands while it draws, and it draws when the pointer moves.
		const wake = this.app === 'pdfcraft' ? setInterval(() => this.wake(), 40) : null;
		if (wake) this.wake();
		try {
			return await Promise.race([
				ask(),
				new Promise((_, fail) => (timer = setTimeout(() => fail(new CraftError(`${label}: no answer`)), COMMAND_MS)))
			]);
		} finally {
			clearTimeout(timer);
			clearInterval(wake);
		}
	}

	wake() {
		const canvas = this.frame.contentDocument?.querySelector('canvas');
		if (!canvas) return;
		this.tick = !this.tick;
		canvas.dispatchEvent(new this.window.MouseEvent('mousemove', { clientX: this.tick ? 1 : 2, clientY: 1, bubbles: true }));
	}

	/** Opens `bytes` as the only document. */
	async open(name, bytes) {
		await this.ready;
		await this.load(name, bytes);
		this.dirty = false;
		this.compact = false;
		await this.onOpened?.();
	}

	async load(name, bytes) {
		if (this.app === 'wordcraft') {
			const { id } = await this.run('file.open', { path: name, data: toBase64(bytes) });
			// The start screen would stay in front of a document opened this way.
			await this.run('ui.backstage', { value: false });
			const { documents } = await this.request('ui.inspect');
			for (const doc of documents) if (doc.id !== id) await this.run('file.closeDocument', { id: doc.id, force: true });
			this.docId = id;
			return;
		}
		const before = this.app === 'gridcraft' ? (await this.request('window.list')).map((w) => w.doc) : [];
		// An open document is already saved by `LiveDoc`; with none open, closing fails.
		if (this.app === 'pdfcraft' && this.opened) await this.run('file.close').catch(() => {});
		const copy = bytes.slice(0);
		this.window.postMessage({ type: `${this.app}:open`, name, bytes: copy }, location.origin, [copy]);
		this.opened = true;
		if (this.app === 'pdfcraft') {
			for (let i = 0; i < 100; i++) {
				const list = await this.answer(() => this.api.commands(), 'commands').catch(() => []);
				if ((list.commands ?? list).find?.((c) => c.id === 'file.save')?.enabled) return;
				await pause(80);
			}
			throw new CraftError('document did not open');
		}
		for (let i = 0; i < 100; i++) {
			const windows = await this.request('window.list');
			const fresh = windows.find((w) => !before.includes(w.doc));
			if (fresh) {
				for (const doc of new Set(windows.map((w) => w.doc))) {
					if (doc !== fresh.doc) await this.run('window.close', { doc, force: true }).catch(() => {});
				}
				this.docId = fresh.doc;
				return;
			}
			await pause(60);
		}
		throw new CraftError('document did not open');
	}

	/**
	 * The editors' own "New" and "Open" put another document in front, whose content must not be
	 * taken for the shared one. Closes it and returns true.
	 */
	async strays() {
		if (this.app === 'pdfcraft') return false;
		const word = this.app === 'wordcraft';
		const open = word
			? (await this.request('ui.inspect')).documents.map((d) => ({ doc: d.id, active: d.active }))
			: await this.request('window.list');
		const others = new Set(open.map((d) => d.doc).filter((doc) => doc !== this.docId));
		for (const doc of others) await this.run(word ? 'file.closeDocument' : 'window.close', word ? { id: doc, force: true } : { doc, force: true });
		return others.size > 0;
	}

	/** The document as a file in the editor's own format; does not count as the person's save. */
	async bytes() {
		if (this.app === 'gridcraft') return fromBase64((await this.run('file.saveBytes', { format: 'xlsx' })).base64).buffer;
		let fail;
		const copy = new Promise((resolve, reject) => {
			this.waiting = resolve;
			fail = setTimeout(() => {
				this.waiting = null;
				reject(new CraftError('no copy'));
			}, 20_000);
		});
		copy.catch(() => {});
		try {
			if (this.app === 'wordcraft') await this.run('file.save', { path: `${COPY}.docx`, copy: true });
			else await this.run('file.save');
			return await copy;
		} finally {
			clearTimeout(fail);
		}
	}

	/** 'compact' leaves the document only, 'classic' shows the program's menus. */
	async view(view) {
		await this.ready;
		const compact = view === 'compact';
		if (this.app === 'wordcraft') {
			await this.run('view.focus', { value: compact });
			// The whole line shows in the narrow panel; afterwards the person's zoom stays.
			if (this.fitted !== view) await this.run('view.zoom', { value: compact ? 'pageWidth' : 100 });
			this.fitted = view;
		} else if (this.app === 'gridcraft') {
			await this.request('ui.set', { ribbonCollapsed: compact });
			await this.run('view.formulaBar', { on: true });
		} else {
			await this.run('ui.panel', { panel: 'tools', open: false });
			await this.run('ui.panel', { panel: 'side', open: false });
			if ((this.compact ?? false) !== compact) await this.run('view.toggle_interface');
			this.compact = compact;
		}
	}

	async language(code) {
		if (this.app === 'wordcraft') await this.run('ui.language', { value: code });
		else if (this.app === 'gridcraft') await this.run('app.language.set', { language: code });
	}

	async theme(scheme) {
		await this.ready;
		if (this.app === 'wordcraft') {
			await this.run('view.interfaceTheme', { value: scheme });
			// The paper too, on screen only: the file and prints stay black on white.
			await this.run('view.darkMode', { value: scheme === 'dark' });
		}
		else if (this.app === 'gridcraft') await this.run('view.theme', { mode: scheme });
		else await this.run(`view.theme.${scheme}`);
	}
}

const COPY = 'oriso-live-copy';
