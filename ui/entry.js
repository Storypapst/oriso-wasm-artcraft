/**
 * wasm-artcraft: Word, Excel and PDF files beside the chat (contract oriso-addon/v1).
 *
 * The panel shows the file store of one conversation (a case or a group chat) and opens its files
 * in the Craft editors, WebAssembly programs in an iframe below this add-on's /ui/craft/ path.
 * Everyone in the conversation sees the same files and can work in one at the same time:
 *  - store.js keeps files, versions and presence on the add-on's server, encrypted;
 *  - live.js exchanges the edits of an open document;
 *  - craft.js drives the editor.
 * The actions sit in the host's own header row (`headerElement`); in the larger sizes, which
 * cover that row, they move into the panel.
 */
import { Craft, CROP } from './craft.js';
import { CHAT_MAX_BYTES, EDITORS, STORE_MAX_BYTES, chatType, editorFor, extensionOf, forgetRecentFiles, formatSize, formatTime, freeName, nativeName, readDrop, renamed } from './files.js';
import { ICONS } from './icons.js';
import { LiveDoc } from './live.js';
import { LocalStore, RoomStore } from './store.js';
import { STYLE } from './style.js';
import { TEXTS } from './texts.js';

/** In the large window the chat keeps at least this much room on the left. */
const CHAT_MIN_WIDTH = 380;
/** Below this width the panel does not start the editors. */
const MIN_DEVICE_WIDTH = 768;
const ZOOMS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
/** Actions the quick bar can hold; the ones shown get Alt+1, Alt+2, … */
const QUICK = { save: 'save', files: 'tray', chat: 'attach', tab: 'tab', full: 'full' };
const PEOPLE_COLORS = ['#2b5797', '#a4262c', '#217346', '#8a5a00', '#6b3fa0', '#0b6a75', '#a0326e'];

const el = (tag, attrs = {}, ...children) => {
	const node = document.createElement(tag);
	for (const [key, value] of Object.entries(attrs)) {
		if (value === undefined || value === null || value === false) continue;
		if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
		else if (key === 'text') node.textContent = value;
		else if (key === 'html') node.innerHTML = value;
		else node.setAttribute(key, value === true ? '' : value);
	}
	node.append(...children.filter(Boolean));
	return node;
};
/** Replaces what is in `node`; like `el`, without the parts that do not apply. */
const fill = (node, ...children) => node.replaceChildren(...children.filter(Boolean));
const icon = (name, label, onclick, attrs = {}) =>
	el('button', { type: 'button', class: 'wac-icon', title: label, 'aria-label': label, html: ICONS[name], onclick, ...attrs });

const recall = (key) => {
	try {
		return JSON.parse(localStorage.getItem(key));
	} catch {
		return null;
	}
};
const remember = (key, value) => {
	try {
		if (value === null) localStorage.removeItem(key);
		else localStorage.setItem(key, JSON.stringify(value));
	} catch {
		// Kept for this visit only.
	}
};

/** A group chat (`chatId`) or a case (`sessionId`); prefixed, as both may share a number. */
export const contextKey = (props) =>
	props?.chatId != null ? `chat:${props.chatId}` : props?.sessionId != null ? `session:${props.sessionId}` : '';

/**
 * True on phones, iPhones/iPads and devices with at most 2 GB of memory: the editors load
 * 25 to 70 MB of WebAssembly each. iPadOS reports itself as a Mac, so a touch screen on
 * "MacIntel" counts as iOS.
 */
export const unsuitableDevice = (win = window) => {
	const nav = win.navigator ?? {};
	const ios = /iPhone|iPad|iPod/.test(nav.userAgent ?? '') || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
	const lowMemory = typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 2;
	return ios || lowMemory || win.innerWidth < MIN_DEVICE_WIDTH;
};

/** The web app renders a drop zone only where the open chat takes attachments. */
export const chatCanTakeFiles = (doc = document) => Boolean(doc.querySelector('.dragAndDropArea'));

/** One mounted panel. Kept per DOM element, so two panels on a page do not share state. */
class Panel {
	constructor(props) {
		// A copy: the host may change its object and pass it again.
		this.props = { ...props };
		this.context = contextKey(props);
		this.base = new URL('./craft/', import.meta.url);
		this.mode = 'panel'; // 'panel' | 'wide' (beside the chat) | 'full'
		this.doc = null; // { id, name, editor, unsaved, live, craft, frame, ready } of the open file
		this.leaving = new Set(); // documents being closed, which still send their last changes
		this.filesOpen = false; // the file list while a document is open, in the side panel
		this.expanded = null; // the file whose versions are listed
		this.quick = recall('wac.quick.v2') ?? { show: false, pinned: ['save', 'files', 'chat'] };
		this.dragDepth = 0;
		this.onMessage = (event) => this.message(event);
		this.onKey = (event) => this.key(event);
		this.onResize = () => this.resized();
		this.onPointer = (event) => this.menu && !this.menu.contains(event.target) && this.closeMenu();
		this.onBlur = () => setTimeout(() => document.activeElement?.tagName === 'IFRAME' && this.closeMenu());
	}

	get t() {
		return TEXTS[(this.props.locale || 'de').split(/[-@]/)[0]] ?? TEXTS.de;
	}

	get formal() {
		return !this.props.informal;
	}

	// ---------- lifecycle ----------

	mount() {
		forgetRecentFiles();
		window.addEventListener('message', this.onMessage);
		window.addEventListener('keydown', this.onKey);
		window.addEventListener('resize', this.onResize);
		window.addEventListener('pointerdown', this.onPointer, true);
		window.addEventListener('blur', this.onBlur);
		const t = this.t;
		this.head = el('div', { class: 'wac-head' });
		this.quickBar = el('div', { class: 'wac-quick', role: 'toolbar', 'aria-label': t.quickLabel });
		this.note = el('div', { class: 'wac-note', role: 'status', hidden: true });
		this.files = el('section', { class: 'wac-files', 'aria-label': t.files });
		this.stage = el('div', { class: 'wac-stage', hidden: true });
		this.live = el('div', { class: 'wac-live', 'aria-live': 'polite' });
		this.input = el('input', { type: 'file', hidden: true, accept: EDITORS.flatMap((e) => e.extensions).join(','), onchange: () => this.picked() });
		this.box = el(
			'div',
			{ class: 'wac', 'data-oriso-fill': '' },
			el('style', { text: STYLE }),
			this.quickBar,
			this.note,
			el('div', { class: 'wac-main' }, this.files, this.stage),
			el('div', { class: 'wac-drop', text: t.dropHere }),
			this.input,
			this.live
		);
		this.props.domElement.replaceChildren(this.box);
		this.listenForDrops();
		this.openStore();
		this.render();
	}

	openStore() {
		this.closeMenu();
		this.expanded = null;
		const user = { id: this.props.user?.id, name: this.props.user?.username || '–' };
		const change = () => store === this.store && this.storeChanged();
		const store = this.props.room && this.context ? new RoomStore({ api: this.props.api, room: this.props.room, user }, change) : new LocalStore(change, user);
		this.store = store;
		store.connect();
		this.announce();
	}

	async update(props) {
		const before = this.props;
		const context = contextKey(props);
		const otherRoom = context !== this.context || Boolean(props.room) !== Boolean(before.room);
		this.props = { ...props };
		if (otherRoom) {
			const old = this.store;
			const leaving = this.close();
			this.context = context;
			this.setMode('panel');
			this.openStore();
			this.render();
			await leaving;
			old.close();
			return;
		}
		if (this.store.shared) Object.assign(this.store, { api: props.api, room: props.room });
		if (props.scheme !== before.scheme) this.applyTheme();
		if (props.headerElement !== before.headerElement || props.locale !== before.locale) this.render();
	}

	async unmount() {
		window.removeEventListener('message', this.onMessage);
		window.removeEventListener('keydown', this.onKey);
		window.removeEventListener('resize', this.onResize);
		window.removeEventListener('pointerdown', this.onPointer, true);
		window.removeEventListener('blur', this.onBlur);
		this.closeMenu();
		// The iframe goes with the panel, so what was typed last must be sent first.
		await this.close();
		this.store.close();
		this.store = null;
		forgetRecentFiles();
		this.head.remove();
		this.props.domElement.replaceChildren();
	}

	// ---------- rendering ----------

	render() {
		const doc = this.doc;
		this.box.classList.toggle('editing', Boolean(doc));
		this.box.classList.toggle('wide', this.mode === 'wide');
		this.box.classList.toggle('full', this.mode === 'full');
		this.stage.hidden = !doc;
		this.files.hidden = !this.showsFiles;
		this.renderHead();
		this.renderQuick();
		this.renderNote();
		this.renderFiles();
		this.renderPen();
	}

	get large() {
		return this.mode !== 'panel';
	}

	get showsFiles() {
		if (!this.doc) return true;
		if (!this.large) return this.filesOpen;
		return recall('wac.largeFiles') ?? this.store.settings.largeFiles ?? true;
	}

	toggleFiles(open = !this.showsFiles) {
		if (this.large) remember('wac.largeFiles', open);
		else this.filesOpen = open;
		this.render();
	}

	/** One row: in the host's header, or on top of the large window, which covers that header. */
	renderHead() {
		const t = this.t;
		const doc = this.doc;
		const slot = this.large ? null : this.props.headerElement;
		if (slot) {
			if (this.head.parentNode !== slot) slot.replaceChildren(this.head);
		} else if (this.head.parentNode !== this.box) this.box.insertBefore(this.head, this.quickBar);
		// Without a document the header only names the panel, which the host already does.
		if (!doc) {
			this.head.remove();
			return;
		}
		if (this.head.querySelector('.wac-field')) return; // being renamed
		const others = this.others(doc.id);
		const file = this.fileOf(doc.id);
		const n = file?.versions[0]?.n;
		const files = icon('tray', this.showsFiles ? t.hideFiles : t.files, () => this.toggleFiles(), { 'aria-pressed': String(this.showsFiles), 'data-do': 'files' });
		if (this.store.files.length > 1) files.append(el('span', { class: 'wac-badge', text: String(this.store.files.length) }));
		const compact = this.view === 'compact';
		const title = el('div', { class: 'wac-name' }, el('button', { type: 'button', text: doc.name, title: `${doc.name} – ${t.rename}`, onclick: () => this.renameIn(title, doc) }));
		if (doc.unsaved) title.append(el('span', { class: 'wac-dot', role: 'img', title: t.unsaved, 'aria-label': t.unsaved }));
		if (n) title.append(el('span', { class: 'wac-saved', text: doc.unsaved ? t.version(n) : `✓ ${t.version(n)}` }));
		const modes = ['panel', 'wide', 'full'].filter((mode) => mode !== this.mode);
		fill(
			this.head,
			files,
			title,
			others.length
				? el(
						'div',
						{ class: 'wac-people', role: 'img', 'aria-label': t.people(names(others)), title: t.people(names(others)) },
						...others.slice(0, 4).map((p) => el('span', { class: 'wac-person', text: initials(p.name), style: `background:${colorOf(p.user)}` }))
					)
				: null,
			icon('save', `${t.save} (${/Mac/.test(navigator.platform) ? '⌘S' : 'Strg+S'})`, () => this.save(), { 'data-do': 'save', disabled: !doc.ready || doc.saving }),
			icon(compact ? 'menus' : 'focus', compact ? t.toClassic : t.toCompact, () => this.setView(compact ? 'classic' : 'compact'), { 'data-do': 'view', 'aria-pressed': String(!compact) }),
			...modes.map((mode) => icon(mode, t.modes[mode], () => this.setMode(mode), { 'data-mode': mode })),
			icon('more', t.more, (event) => this.docMenu(event.currentTarget), { 'data-do': 'more', 'aria-haspopup': 'menu' })
		);
	}

	renderQuick() {
		const t = this.t;
		const pinned = this.pinned;
		this.quickBar.hidden = !this.doc || !this.quick.show;
		if (this.quickBar.hidden) return;
		this.quickBar.replaceChildren(
			...pinned.map((id, i) =>
				el('button', { type: 'button', class: 'wac-qa', 'data-quick': id, html: ICONS[QUICK[id]], onclick: () => this.runQuick(id) }, el('span', { text: t.quick[id] }), el('kbd', { text: t.shortcut(i + 1) }))
			)
		);
	}

	get pinned() {
		return Object.keys(QUICK).filter((id) => this.quick.pinned.includes(id));
	}

	runQuick(id) {
		if (!this.doc) return;
		if (id === 'save') this.save();
		else if (id === 'files') this.toggleFiles();
		else if (id === 'chat') this.putInChat(this.doc.id);
		else if (id === 'tab') this.openInTab();
		else this.setMode(this.mode === 'full' ? 'panel' : 'full');
	}

	/** What stands in the way of sharing, if anything. */
	renderNote() {
		const t = this.t;
		const { status } = this.store;
		const text = this.doc?.trouble ? t.trouble : status === 'local' ? (this.store.files.length || this.doc ? t.localOnly : '') : t[status] && status !== 'ready' && status !== 'connecting' ? t[status] : '';
		this.note.hidden = !text;
		if (!text) return;
		fill(
			this.note,
			el('span', { text }),
			this.doc?.ready && status !== 'denied' ? el('button', { type: 'button', text: t.download, onclick: () => this.download(this.doc.id) }) : null
		);
	}

	renderFiles() {
		if (this.files.hidden || this.files.querySelector('.wac-field')) return;
		const t = this.t;
		const { files, status } = this.store;
		const focused = this.files.contains(document.activeElement) ? document.activeElement.dataset.key : null;
		const blocked = unsuitableDevice();
		const usable = status === 'ready' || status === 'local';
		fill(
			this.files,
			blocked ? el('div', { class: 'wac-device', role: 'note' }, el('b', { text: t.deviceTitle }), el('span', { text: t.deviceText })) : null,
			el(
				'div',
				{ class: 'wac-new' },
				...(blocked ? [] : EDITORS).map((editor) =>
					el(
						'button',
						{ type: 'button', class: 'wac-tile', 'data-editor': editor.id, 'data-key': editor.id, disabled: !usable, 'aria-label': t.create(t.editors[editor.id]), html: ICONS[editor.id], onclick: () => this.create(editor) },
						el('span', { text: t.editors[editor.id] })
					)
				),
				el('button', { type: 'button', class: 'wac-tile', 'data-key': 'upload', 'data-do': 'upload', disabled: !usable, html: ICONS.upload, onclick: () => this.input.click() }, el('span', { text: t.upload }))
			),
			files.length ? el('ul', { class: 'wac-list' }, ...files.map((file) => this.fileRow(file))) : el('p', { class: 'wac-empty', text: status === 'connecting' ? t.connecting : usable ? t.empty(this.formal) : '' }),
			this.store.shared ? el('p', { class: 'wac-foot', html: ICONS.lock }, el('span', { text: t.encrypted })) : null
		);
		if (focused) [...this.files.querySelectorAll('[data-key]')].find((node) => node.dataset.key === focused)?.focus();
	}

	fileRow(file) {
		const t = this.t;
		const locale = this.props.locale;
		const editor = editorFor(file.name);
		const [latest] = file.versions;
		const inside = this.store.people.filter((p) => p.file === file.id && !p.me);
		const about = inside.length
			? t.editing(names(inside))
			: [latest ? t.version(latest.n) : t.never, latest?.by ?? file.by, formatTime(file.at, locale), latest && formatSize(latest.size, locale)].filter(Boolean).join(' · ');
		const row = el(
			'li',
			{ class: `wac-file${file.id === this.doc?.id ? ' current' : ''}`, 'data-file': file.id },
			el(
				'div',
				{ class: 'wac-row' },
				el(
					'button',
					{ type: 'button', class: 'wac-file-open', 'data-key': `open:${file.id}`, title: file.name, onclick: () => this.open(file.id) },
					el('span', { class: `wac-ext ${editor?.id ?? ''}`, 'aria-hidden': 'true', text: extensionOf(file.name).slice(1, 5).toUpperCase() }),
					el('span', { class: 'wac-file-text' }, el('b', { text: file.name }), el('small', { text: about }))
				),
				icon('more', t.actions(file.name), (event) => this.fileMenu(event.currentTarget, file, row), { 'data-key': `more:${file.id}`, 'aria-haspopup': 'menu' })
			)
		);
		if (this.expanded === file.id) {
			row.append(
				el(
					'ul',
					{ class: 'wac-versions' },
					...file.versions.map((v) =>
						el(
							'li',
							{},
							el('span', { text: `${t.version(v.n)} · ${v.by} · ${formatTime(v.at, locale)}` }),
							el('button', { type: 'button', text: t.download, onclick: () => this.download(file.id, v.n) }),
							unsuitableDevice() ? null : el('button', { type: 'button', text: t.restore, onclick: () => this.restore(file.id, v.n) })
						)
					)
				)
			);
		}
		return row;
	}

	/** PDFs have one writer; the others watch, and can ask for the pen. */
	renderPen() {
		this.stage.querySelectorAll('.wac-pen, .wac-shield').forEach((node) => node.remove());
		const doc = this.doc;
		if (doc?.editor.id !== 'pdfcraft' || !doc.live || !doc.ready) return;
		const pen = this.store.pens.get(doc.id);
		if (!pen || pen.client === this.store.client) return;
		const t = this.t;
		const writer = this.store.people.find((p) => p.client === pen.client);
		const asked = pen.want === this.store.client || doc.live.driver.wanted;
		this.stage.append(
			el('div', { class: 'wac-shield', onwheel: (event) => this.passWheel(event) }),
			el(
				'div',
				{ class: 'wac-note wac-pen', role: 'status' },
				el('span', { text: t.writes(writer?.name ?? '…') }),
				el('button', {
					type: 'button',
					text: asked ? t.penAsked : t.takePen,
					disabled: asked,
					onclick: () => {
						doc.live.driver.want();
						this.renderPen();
					}
				})
			)
		);
	}

	passWheel(event) {
		const { contentWindow, contentDocument } = this.doc.frame;
		const { deltaX, deltaY, deltaMode, offsetX, offsetY } = event;
		contentDocument?.querySelector('canvas')?.dispatchEvent(new contentWindow.WheelEvent('wheel', { deltaX, deltaY, deltaMode, clientX: offsetX, clientY: offsetY, bubbles: true, cancelable: true }));
	}

	// ---------- menus ----------

	openMenu(anchor, items) {
		const again = this.menu?.anchor === anchor;
		this.closeMenu();
		if (again) return;
		const menu = el(
			'div',
			{
				class: 'wac-menu',
				role: 'menu',
				onkeydown: (event) => {
					const buttons = [...menu.querySelectorAll('button')];
					const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
					if (step) {
						event.preventDefault();
						buttons.at((buttons.indexOf(document.activeElement) + step) % buttons.length)?.focus();
					} else if (event.key === 'Escape') {
						event.preventDefault();
						event.stopPropagation();
						this.closeMenu();
						anchor.focus();
					}
				}
			},
			...items.filter(Boolean).map((item) =>
				item instanceof Node
					? item
					: el('button', {
							type: 'button',
							role: 'menuitem',
							class: item.danger ? 'danger' : null,
							'data-item': item.id,
							'aria-disabled': item.blocked ? 'true' : null,
							title: item.blocked || null,
							html: `${ICONS[item.icon] ?? ''}<span></span>`,
							onclick: (event) => {
								if (item.blocked) return this.say(item.blocked, 'warning');
								if (item.sure && !event.currentTarget.dataset.sure) {
									event.currentTarget.dataset.sure = '1';
									event.currentTarget.querySelector('span').textContent = item.sure;
									return;
								}
								this.closeMenu();
								item.run();
							}
						})
			)
		);
		const named = items.filter((item) => item && !(item instanceof Node));
		menu.querySelectorAll('[role=menuitem]').forEach((button, i) => (button.querySelector('span').textContent = named[i].label));
		menu.anchor = anchor;
		document.body.append(menu);
		const spot = anchor.getBoundingClientRect();
		const size = menu.getBoundingClientRect();
		menu.style.left = `${Math.max(8, Math.min(spot.right - size.width, innerWidth - size.width - 8))}px`;
		menu.style.top = `${spot.bottom + 4 + size.height > innerHeight ? Math.max(8, spot.top - size.height - 4) : spot.bottom + 4}px`;
		// The menu is outside the panel: it needs the colours the panel has.
		this.menu = menu;
		menu.querySelector('button')?.focus();
	}

	closeMenu() {
		this.menu?.remove();
		this.menu = null;
	}

	chatBlocked(name, size) {
		if (!chatCanTakeFiles()) return this.t.noAttach;
		if (!chatType(nativeName(name))) return this.t.notForChat;
		return size > CHAT_MAX_BYTES ? this.t.tooBigChat : '';
	}

	docMenu(anchor) {
		const t = this.t;
		const doc = this.doc;
		const zoom = el(
			'div',
			{ class: 'wac-zoom' },
			el('span', { text: t.zoom }),
			el('button', { type: 'button', 'aria-label': t.zoomOut, html: ICONS.zoomOut, onclick: () => step(-1) }),
			el('button', { type: 'button', 'aria-label': t.zoomReset, text: `${Math.round(this.zoom * 100)} %`, onclick: () => step(0) }),
			el('button', { type: 'button', 'aria-label': t.zoomIn, html: ICONS.zoomIn, onclick: () => step(1) })
		);
		const step = (by) => {
			const i = ZOOMS.indexOf(this.zoom);
			this.setZoom(by ? ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + by))] : 1);
			zoom.children[2].textContent = `${Math.round(this.zoom * 100)} %`;
		};
		this.openMenu(anchor, [
			{ id: 'chat', icon: 'attach', label: t.chat, blocked: this.chatBlocked(doc.name, 0), run: () => this.putInChat(doc.id) },
			{ id: 'download', icon: 'download', label: t.download, run: () => this.download(doc.id) },
			{ id: 'history', icon: 'history', label: t.history, run: () => this.showVersions(doc.id) },
			{ id: 'tab', icon: 'tab', label: t.tab, run: () => this.openInTab() },
			el('hr'),
			zoom,
			{
				id: 'quick',
				icon: 'tune',
				label: t.customize,
				run: () => this.quickMenu(this.head.querySelector('[data-do=more]'))
			}
		]);
	}

	quickMenu(anchor) {
		const t = this.t;
		const keep = () => {
			remember('wac.quick.v2', this.quick);
			this.renderQuick();
			this.closeMenu();
			this.quickMenu(anchor);
		};
		const on = (active, label) => `${active ? '✓ ' : '　'}${label}`;
		this.openMenu(anchor, [
			{
				label: on(this.quick.show, t.quickLabel),
				run: () => {
					this.quick.show = !this.quick.show;
					keep();
				}
			},
			el('hr'),
			...Object.keys(QUICK).map((id) => ({
				icon: QUICK[id],
				label: on(this.quick.pinned.includes(id), t.quick[id]),
				run: () => {
					this.quick.pinned = this.quick.pinned.includes(id) ? this.quick.pinned.filter((q) => q !== id) : [...this.quick.pinned, id];
					keep();
				}
			}))
		]);
	}

	fileMenu(anchor, file, row) {
		const t = this.t;
		const latest = file.versions[0];
		this.openMenu(anchor, [
			{ id: 'open', icon: 'edit', label: t.open, run: () => this.open(file.id) },
			{ id: 'chat', icon: 'attach', label: t.chat, blocked: this.chatBlocked(file.name, latest?.size ?? 0), run: () => this.putInChat(file.id) },
			{ id: 'download', icon: 'download', label: t.download, run: () => this.download(file.id) },
			{ id: 'rename', icon: 'rename', label: t.rename, run: () => this.renameIn(row.querySelector('.wac-row'), file) },
			file.versions.length ? { id: 'history', icon: 'history', label: t.history, run: () => this.showVersions(this.expanded === file.id ? null : file.id) } : null,
			el('hr'),
			{ id: 'remove', icon: 'remove', label: t.remove, sure: t.removeSure, danger: true, run: () => this.remove(file) }
		]);
	}

	showVersions(id) {
		this.expanded = id;
		if (id && !this.showsFiles) this.toggleFiles(true);
		else this.renderFiles();
	}

	/** Puts a text field into `place`; Enter renames, Escape leaves the name. */
	renameIn(place, { id, name }) {
		const before = [...place.childNodes];
		const { store } = this;
		let done = false;
		const finish = async (take) => {
			if (done) return;
			done = true;
			const next = take ? renamed(field.value, name) : null;
			place.replaceChildren(...before);
			// After a switch to another conversation there is nothing left to rename.
			if (next && next !== name && store === this.store) {
				if (this.doc?.id === id) this.doc.name = next;
				await this.attempt(() => store.rename(id, next));
			}
			this.render();
		};
		const field = el('input', {
			class: 'wac-field',
			'aria-label': this.t.rename,
			maxlength: '120',
			onblur: () => finish(true),
			onkeydown: (event) => {
				event.stopPropagation();
				if (event.key === 'Enter') finish(true);
				else if (event.key === 'Escape') finish(false);
			}
		});
		field.value = name;
		place.replaceChildren(field);
		field.focus();
		field.setSelectionRange(0, name.length - extensionOf(name).length);
	}

	// ---------- store ----------

	storeChanged() {
		const doc = this.doc;
		const file = doc && this.fileOf(doc.id);
		if (doc && this.store.status === 'ready' && doc.listed && !file) {
			this.say(this.t.removedByOther(doc.name), 'warning');
			this.drop();
		} else if (file) {
			doc.listed = true;
			if (file.name !== doc.name && !this.head.querySelector('.wac-field')) {
				// A converted format keeps the same editor, so the open document stays.
				doc.name = file.name;
				if (doc.live) doc.live.name = file.name;
			}
			const latest = file.versions[0]?.n ?? 0;
			if (latest > (doc.version ?? 0)) doc.unsaved = false;
			doc.version = latest;
		}
		this.applyView();
		this.render();
	}

	fileOf(id) {
		return this.store.files.find((f) => f.id === id);
	}

	others(id) {
		const seen = new Set([this.props.user?.id]);
		return this.store.people.filter((p) => p.file === id && !p.me && !seen.has(p.user) && seen.add(p.user));
	}

	/** Runs a store action and says so when it did not work. */
	async attempt(work, text = this.t.storeFailed) {
		try {
			return await work();
		} catch (error) {
			console.warn('wasm-artcraft:', error.message);
			this.say(error.status === 507 ? this.t.storeFull : error.status === 413 ? this.t.tooBig : error.status === 423 ? this.t.locked : text, 'error');
			return undefined;
		}
	}

	announce() {
		this.store.setPresence({ file: this.doc?.id ?? null });
	}

	async picked() {
		const file = this.input.files?.[0];
		this.input.value = '';
		if (file) await this.add(file);
	}

	/** An uploaded or dropped file goes into the store for everyone, then opens. */
	async add(file) {
		const { name } = file;
		const editor = editorFor(name);
		if (!editor) return this.say(this.t.unsupported(name), 'warning');
		if (file.size > STORE_MAX_BYTES) return this.say(this.t.tooBig, 'warning');
		const { store } = this;
		const stem = name.slice(0, -extensionOf(name).length) || this.t.newNames[editor.id];
		const free = freeName(stem, extensionOf(name), store.files);
		const saved = await this.attempt(async () => store.save(null, free, await file.arrayBuffer()));
		if (saved && store === this.store && !unsuitableDevice()) await this.start({ id: saved.id, name: free, editor });
	}

	async create(editor) {
		const { store } = this;
		const name = freeName(this.t.newNames[editor.id], editor.native, store.files);
		const id = store.shared ? await this.attempt(() => store.create(name)) : null;
		if ((id || !store.shared) && store === this.store) await this.start({ id, name, editor, mine: true });
	}

	async open(id) {
		const file = this.fileOf(id);
		if (!file) return;
		if (this.doc?.id === id) return this.toggleFiles(false);
		const editor = editorFor(file.name);
		if (!editor) return this.say(this.t.unsupported(file.name), 'warning');
		if (unsuitableDevice()) return this.download(id);
		await this.start({ id, name: file.name, editor });
	}

	async remove(file) {
		const { store } = this;
		const done = await this.attempt(async () => {
			if (this.doc?.id === file.id) this.drop();
			await store.remove(file.id);
			return true;
		});
		if (done) this.say(this.t.removed(file.name), 'info');
	}

	// ---------- the open document ----------

	/** Starts the editor in a new iframe and joins whoever has the file open already. */
	async start({ id, name, editor, mine = false, replace = null }) {
		if (this.doc && !this.store.shared && this.doc.unsaved && !window.confirm(this.t.discard)) return;
		const { store } = this;
		await this.close();
		// Closing takes a moment: the chat may have changed, or another file may be open by now.
		if (store !== this.store || this.doc) return;
		const src = new URL(`${editor.id}/index.html`, this.base);
		if (src.origin !== location.origin) return this.say(this.t.wrongOrigin, 'error');
		src.searchParams.set('host', 'parent');
		src.searchParams.set('author', this.props.user?.username ?? '');
		src.searchParams.set('control', '');
		if (editor.id === 'gridcraft') src.searchParams.set('chrome', 'none');
		// Bound to the conversation it was opened in: saving must never follow a switch to another.
		const doc = { store, id, name, editor, unsaved: mine, mine, ready: false, version: this.fileOf(id)?.versions[0]?.n ?? 0, listed: Boolean(this.fileOf(id)) };
		doc.frame = el('iframe', { src: src.href, title: this.t.frameTitle(this.t.editors[editor.id]), allow: 'clipboard-read; clipboard-write; fullscreen' });
		doc.craft = new Craft(doc.frame, editor.id, {
			onSave: (_, bytes) => this.keep(doc, bytes),
			onDirty: (dirty) => dirty && this.edited(doc),
			onFailed: (error) => this.say(this.t.failed(error), 'error')
		});
		doc.craft.onOpened = async () => {
			// WordCraft takes neither without a document.
			if (!doc.themed) {
				await this.applyTheme(doc);
				await doc.craft.language((this.props.locale || 'de').split(/[-@]/)[0]).catch(() => {});
			}
			doc.themed = true;
			await this.applyView(doc, true);
		};
		this.doc = doc;
		this.filesOpen = false;
		this.zoom = recall(`wac.zoom.${editor.id}`) ?? 1;
		if (!ZOOMS.includes(this.zoom)) this.zoom = 1;
		this.stage.replaceChildren(doc.frame, el('div', { class: 'wac-wait', text: this.t.opening }));
		this.applyZoom();
		this.announce();
		this.render();
		const load = async () => (id && store.files.find((f) => f.id === id)?.versions.length ? store.read(id) : blank(editor));
		try {
			await doc.craft.ready;
			if (store.shared) {
				doc.live = new LiveDoc({ store, craft: doc.craft, file: id, name, load, onState: (state) => this.liveState(doc, state) });
				await doc.live.start();
			} else {
				await doc.craft.open(name, await load());
			}
			if (this.doc !== doc) return;
			if (replace) await doc.live?.replace(replace);
			this.stage.querySelector('.wac-wait')?.remove();
			doc.ready = true;
			this.render();
		} catch (error) {
			if (this.doc !== doc) return;
			console.warn('wasm-artcraft: open', error.message);
			this.say(this.t.notOpened(name), 'error');
			this.drop();
		}
	}

	liveState(doc, state) {
		if (state.changed) this.edited(doc);
		if (state.stray) this.say(this.t.stray, 'warning');
		if ('trouble' in state && doc === this.doc) {
			doc.trouble = state.trouble;
			this.renderNote();
		}
	}

	edited(doc) {
		doc.touched = true;
		if (doc.unsaved || doc !== this.doc) return;
		doc.unsaved = true;
		this.renderHead();
	}

	/** Saves the document as a new version for everyone; always possible while it is open. */
	async save() {
		const doc = this.doc;
		if (!doc?.ready || doc.saving) return;
		doc.saving = (async () => {
			const bytes = await this.attempt(() => this.bytesOf(doc), this.t.saveFailed);
			if (bytes) await this.keep(doc, bytes);
		})();
		this.renderHead();
		await doc.saving;
		doc.saving = null;
		this.render();
	}

	async bytesOf(doc) {
		if (!doc.live) return doc.craft.bytes();
		await doc.live.flush().catch(() => {});
		return doc.live.exclusive(() => doc.craft.bytes());
	}

	/** A new version, from our button or from the editor's own "Save". */
	async keep(doc, bytes) {
		const name = nativeName(doc.name);
		const saved = await this.attempt(() => doc.store.save(doc.id, name, bytes), this.t.saveFailed);
		if (!saved) return;
		Object.assign(doc, { id: saved.id, name, unsaved: false, version: saved.n, mine: false });
		this.say(doc.store.shared ? this.t.saved(saved.n) : this.t.savedLocal(saved.n), 'success');
		this.render();
	}

	/** Leaves the document; the others, and this person later, find it as it is now. */
	async close() {
		const doc = this.doc;
		if (!doc) return;
		this.closeTab();
		this.doc = null;
		this.leaving.add(doc);
		doc.frame.style.visibility = 'hidden';
		const { store } = doc;
		if (doc.live) {
			if (doc.ready) await Promise.race([this.leave(doc).catch((error) => console.warn('wasm-artcraft: leave', error.message)), new Promise((resolve) => setTimeout(resolve, 8_000))]);
			doc.live.stop();
			// A new file nobody wrote into would only be clutter.
			if (doc.mine && !doc.touched && !store.people.some((p) => p.file === doc.id && !p.me)) await store.remove(doc.id).catch(() => {});
		}
		this.leaving.delete(doc);
		doc.frame.remove();
	}

	/** The last one out leaves a version, so download, "into chat" and the history are up to date. */
	async leave(doc) {
		const { store } = doc;
		await doc.saving;
		await doc.live.flush();
		const others = store.people.some((p) => p.file === doc.id && !p.me);
		if (doc.touched && doc.unsaved && !others) await store.save(doc.id, nativeName(doc.name), await doc.live.exclusive(() => doc.craft.bytes()));
	}

	/** Closes the document without sending anything more. */
	drop() {
		const doc = this.doc;
		if (!doc) return;
		doc.live?.stop();
		this.closeTab();
		doc.frame.remove();
		this.doc = null;
		this.setMode('panel');
		this.announce();
		this.render();
	}

	async latest(id) {
		const { doc, store } = this;
		if (doc?.id === id && doc.ready && !this.tab) return { name: nativeName(doc.name), bytes: await this.bytesOf(doc) };
		const file = this.fileOf(id);
		if (file.versions.length) return { name: file.name, bytes: await store.read(id) };
		// Being written right now and never saved: the last full copy from the live document.
		const snap = store.shared && (await store.log(id)).findLast((entry) => entry.t === 'snap');
		return { name: nativeName(file.name), bytes: snap ? snap.body : await blank(editorFor(file.name)) };
	}

	async download(id, n) {
		const { store } = this;
		await this.attempt(async () => {
			const version = n && this.fileOf(id).versions.find((v) => v.n === n);
			const { name, bytes } = version ? { name: version.name, bytes: await store.read(id, n) } : await this.latest(id);
			const url = URL.createObjectURL(new Blob([bytes], { type: chatType(name) ?? 'application/octet-stream' }));
			el('a', { href: url, download: name }).click();
			setTimeout(() => URL.revokeObjectURL(url), 60_000);
		});
	}

	/** An older version becomes the current state, also for everyone who has the file open. */
	async restore(id, n) {
		const file = this.fileOf(id);
		const version = file?.versions.find((v) => v.n === n);
		if (!version) return;
		const { store } = this;
		await this.attempt(async () => {
			const bytes = await store.read(id, n);
			if (store !== this.store) return;
			const doc = this.doc;
			if (doc?.id === id && doc.ready) {
				if (doc.live) await doc.live.replace(bytes);
				else await doc.craft.open(version.name, bytes);
			} else await this.start({ id, name: file.name, editor: editorFor(file.name), replace: bytes });
			await store.save(id, file.name, bytes);
			this.say(this.t.restored(n), 'success');
		});
	}

	// ---------- view, theme, size ----------

	/** The person's own choice, else the Träger's setting for this size. */
	get view() {
		const key = this.large ? 'largeView' : 'panelView';
		return recall(`wac.${key}`) ?? this.store.settings[key] ?? (this.large ? 'classic' : 'compact');
	}

	setView(view) {
		const key = this.large ? 'largeView' : 'panelView';
		const standard = this.store.settings[key] ?? (this.large ? 'classic' : 'compact');
		remember(`wac.${key}`, view === standard ? null : view);
		this.applyView();
		this.renderHead();
	}

	async applyView(doc = this.doc, force = false) {
		if (!doc || (!doc.ready && !force)) return;
		const { view } = this;
		if (doc.view === view && !force) return;
		doc.view = view;
		if (doc === this.doc) this.applyZoom();
		await doc.craft.view(view).catch((error) => {
			doc.view = null;
			console.warn('wasm-artcraft: view', error.message);
		});
	}

	async applyTheme(doc = this.doc) {
		if (!doc) return;
		await doc.craft.theme(this.props.scheme === 'dark' ? 'dark' : 'light').catch((error) => console.warn('wasm-artcraft: theme', error.message));
	}

	setZoom(zoom) {
		this.zoom = zoom;
		remember(`wac.zoom.${this.doc.editor.id}`, zoom);
		this.applyZoom();
	}

	/** The editor draws at a larger or smaller CSS size and is scaled to fit the stage. */
	applyZoom() {
		const z = this.zoom;
		const crop = CROP[this.doc.editor.id][this.view];
		Object.assign(this.doc.frame.style, {
			width: `${100 / z}%`,
			height: `calc(${100 / z}% + ${crop}px)`,
			top: `${-crop * z}px`,
			transform: z === 1 ? '' : `scale(${z})`
		});
	}

	/** The panel's own box becomes the larger window; the iframe is not moved, so it keeps running. */
	setMode(mode) {
		if (mode === this.mode) return;
		this.mode = mode;
		this.place();
		this.applyView();
		this.render();
	}

	place() {
		const style = this.box.style;
		if (this.mode === 'panel') Object.assign(style, { top: '', bottom: '', right: '', left: '' });
		else if (this.mode === 'full') Object.assign(style, { top: '12px', bottom: '12px', right: '12px', left: '12px' });
		else {
			const panel = this.props.domElement.getBoundingClientRect();
			Object.assign(style, { top: '12px', bottom: '12px', right: '12px', left: `${Math.max(CHAT_MIN_WIDTH, Math.min(panel.left, innerWidth - 1100))}px` });
		}
	}

	resized() {
		if (this.large) this.place();
		this.closeMenu();
		const blocked = unsuitableDevice();
		if (blocked !== this.blocked) {
			this.blocked = blocked;
			this.renderFiles();
		}
	}

	key(event) {
		if (!this.doc || event.defaultPrevented) return;
		const digit = event.altKey && !event.ctrlKey && !event.metaKey && /^Digit([1-9])$/.exec(event.code);
		if (digit && this.quick.show) {
			const id = this.pinned[digit[1] - 1];
			if (!id) return;
			event.preventDefault();
			this.runQuick(id);
		} else if (event.key === 'Escape' && this.large && !/^(INPUT|TEXTAREA)$/.test(event.target?.tagName)) {
			event.preventDefault();
			this.setMode(this.mode === 'full' ? 'wide' : 'panel');
		}
	}

	// ---------- own tab ----------

	/** Moves the document into its own tab (ui/tab.html), which sends every save back here. */
	async openInTab() {
		const doc = this.doc;
		if (this.tab && !this.tab.closed) return this.tab.focus();
		if (!doc?.ready) return;
		const url = new URL('tab.html', new URL('..', this.base));
		url.searchParams.set('app', doc.editor.id);
		url.searchParams.set('author', this.props.user?.username ?? '');
		// Opened at once: a browser blocks windows opened after waiting.
		const tab = window.open('about:blank', '_blank');
		if (!tab) return this.say(this.t.tabBlocked, 'warning');
		const bytes = await this.attempt(() => this.bytesOf(doc));
		if (!bytes) return tab.close();
		doc.live?.stop();
		doc.frame.remove();
		Object.assign(doc, { tabBytes: bytes, tabSaved: false, ready: false });
		this.tab = tab;
		tab.location.href = url.href;
		this.setMode('panel');
		this.stage.replaceChildren(
			el('div', { class: 'wac-away' }, el('p', { text: this.t.tabRunning(doc.name) }), el('button', { type: 'button', text: this.t.tabBack, onclick: () => this.backFromTab() }))
		);
		this.render();
	}

	closeTab() {
		if (!this.tab) return;
		try {
			// The person already decided here; the tab must not ask again.
			this.tab.wacReleased = true;
			this.tab.close();
		} catch {
			// Already closed.
		}
		this.tab = null;
	}

	async backFromTab() {
		const doc = this.doc;
		if (doc.tabDirty && !window.confirm(this.t.discard)) return;
		this.closeTab();
		const { id, name, editor } = doc;
		const replace = doc.tabSaved ? doc.tabBytes : null;
		this.doc = null;
		await this.start({ id, name, editor, replace });
	}

	async tabMessage(data) {
		const doc = this.doc;
		if (!doc) return;
		if (data.type === 'wac:hello') {
			const bytes = doc.tabBytes.slice(0);
			this.tab.postMessage({ type: 'wac:doc', name: doc.name, bytes }, location.origin, [bytes]);
		} else if (data.type === 'wac:saved' && data.bytes) {
			Object.assign(doc, { tabBytes: data.bytes.slice(0), tabSaved: true });
			await this.keep(doc, data.bytes);
		} else if (data.type === 'wac:dirty') doc.tabDirty = Boolean(data.dirty);
		else if (data.type === 'wac:closed') {
			doc.tabDirty = false;
			await this.backFromTab();
		}
	}

	// ---------- messages and files from outside ----------

	message(event) {
		if (event.origin !== location.origin) return;
		if (this.tab && event.source === this.tab) this.tabMessage(event.data ?? {});
		else [this.doc, ...this.leaving].find((doc) => doc && event.source === doc.frame.contentWindow)?.craft.message(event.data);
	}

	listenForDrops() {
		// An iframe swallows drag events over it, so while a drag is over the panel the iframe lets
		// the pointer through and the panel itself takes the drop.
		const { box } = this;
		const accepts = (event) => [...(event.dataTransfer?.types ?? [])].some((type) => type === 'Files' || type === 'text/uri-list');
		const end = () => {
			this.dragDepth = 0;
			box.classList.remove('dragging');
		};
		box.addEventListener('dragenter', (event) => {
			if (!accepts(event)) return;
			this.dragDepth += 1;
			box.classList.add('dragging');
		});
		box.addEventListener('dragover', (event) => {
			if (!accepts(event)) return;
			event.preventDefault();
			event.dataTransfer.dropEffect = 'copy';
		});
		box.addEventListener('dragleave', () => (this.dragDepth = Math.max(0, this.dragDepth - 1)) || end());
		box.addEventListener('drop', async (event) => {
			end();
			event.preventDefault();
			// The chat's own drop zone listens on the window; this drop is ours.
			event.stopPropagation();
			const { store } = this;
			try {
				const dropped = await readDrop(event.dataTransfer);
				// The chat may have changed while the file was read.
				if (dropped && store === this.store) await this.add(dropped);
			} catch {
				this.say(this.t.unreadable, 'error');
			}
		});
	}

	/**
	 * Hands the file to the chat's drop zone the way a mouse drop would; the chat uploads it
	 * encrypted. There is one drop zone, for the conversation on screen, and the panel follows it.
	 */
	async putInChat(id) {
		const { store } = this;
		const latest = await this.attempt(() => this.latest(id));
		if (!latest || store !== this.store) return;
		const blocked = this.chatBlocked(latest.name, latest.bytes.byteLength);
		if (blocked) return this.say(blocked, 'warning');
		const target = document.querySelector('.dragAndDropArea');
		const transfer = new DataTransfer();
		transfer.items.add(new File([latest.bytes], latest.name, { type: chatType(latest.name) }));
		try {
			for (const type of ['dragenter', 'dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
			this.say(this.t.inChat, 'info');
		} catch {
			this.say(this.t.noChatDrop, 'warning');
		}
	}

	say(text, type = 'info') {
		this.live.textContent = text;
		this.props.notify?.({ type, text });
	}
}

const names = (people) => [...new Set(people.map((p) => p.name))].join(', ');
const initials = (name) => {
	const parts = name.split(/[\s._-]+/).filter(Boolean);
	return ((parts[0]?.[0] ?? '?') + (parts[1]?.[0] ?? '')).toUpperCase();
};
const colorOf = (user) => PEOPLE_COLORS[[...String(user)].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) >>> 0, 7) % PEOPLE_COLORS.length];

const blank = async (editor) => {
	const response = await fetch(new URL(`./blank/blank${editor.native}`, import.meta.url));
	if (!response.ok) throw new Error(`blank ${response.status}`);
	return response.arrayBuffer();
};

const panels = new WeakMap();

export async function bootstrap() {}

export async function mount(props) {
	const panel = new Panel(props);
	panels.set(props.domElement, panel);
	panel.mount();
}

export async function update(props) {
	await panels.get(props.domElement)?.update(props);
}

export async function unmount(props) {
	await panels.get(props.domElement)?.unmount();
	panels.delete(props.domElement);
}

/** State of a panel, for the tests. */
export const inspect = (props) => {
	const panel = panels.get(props.domElement);
	return { live: Boolean(panel?.doc?.ready), craft: panel?.doc?.craft, doc: panel?.doc, store: panel?.store };
};
