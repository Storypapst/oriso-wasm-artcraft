/**
 * wasm-artcraft: Word, Excel and PDF files beside the chat (contract oriso-addon/v1).
 *
 * The web app shows this app as a button in the case header, next to the call buttons
 * (slot consultant.session), and in the chat menu (consultant.session-menu); in a group chat the
 * same places are the slots consultant.chat and consultant.chat-menu. It opens a side panel with:
 *  - a smart menu: Text (WordCraft), Tabelle (GridCraft), PDF (PdfCraft), "Datei öffnen";
 *  - the editor in three sizes (side panel, beside the chat, full screen), with zoom, or in its
 *    own tab (ui/tab.html) whose saves come back here;
 *  - the Ablage: every save becomes a version the person drags (or puts) into the chat. It
 *    belongs to one conversation (a case's `sessionId` or a group chat's `chatId`) and is
 *    emptied when the panel moves to another one.
 *
 * Phones, iPhones/iPads and devices with little memory get a short notice instead of the
 * editors: each editor is a WebAssembly module of 25 to 70 MB.
 * The editors run as WebAssembly in an iframe below this add-on's /ui/craft/ path, on the web
 * app's own origin, and talk to the panel through their postMessage bridge
 * (`<app>:ready|open|save|dirty|failed`). A document only ever lives in this browser tab: it
 * comes in as a dropped file or a decrypted chat attachment and leaves through the chat's own
 * upload, which encrypts it. Nothing is sent to the add-on's server.
 */

const EDITORS = [
	{ id: 'wordcraft', extensions: ['.docx', '.doc', '.odt', '.rtf', '.txt', '.md', '.html'], blank: true },
	{ id: 'gridcraft', extensions: ['.xlsx', '.xls', '.ods', '.csv'], blank: true },
	{ id: 'pdfcraft', extensions: ['.pdf'], blank: true }
];

/** MIME types the chat accepts as attachments (ORISO-Frontend attachmentHelpers). */
const TYPES = {
	'.pdf': 'application/pdf',
	'.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	'.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
};
const CHAT_MAX_BYTES = 10 * 1024 * 1024;
/** In the large window the chat keeps at least this much room on the left. */
const CHAT_MIN_WIDTH = 380;

const ICONS = {
	wordcraft:
		'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 12h6M10 15.5h6M10 19h4"/></svg>',
	gridcraft:
		'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 9.5h16M4 15h16M10 4v16"/></svg>',
	pdfcraft:
		'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/><path d="M9.5 17.5c2-4.5 3-7 3-8.5 0-1-1-1-1 0 0 2.5 3.5 6 6 6.5"/></svg>',
	back: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M11.4 12 16 7.4 14.6 6l-6 6 6 6 1.4-1.4Z"/></svg>',
	chevron: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12.6 12 8 7.4 9.4 6l6 6-6 6L8 16.6Z"/></svg>',
	panel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M14 5v14"/><path d="M14 5h5a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-5z" fill="currentColor" stroke="none" opacity=".45"/></svg>',
	wide: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 5v14"/><path d="M8 5h11a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8z" fill="currentColor" stroke="none" opacity=".45"/></svg>',
	full: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 19v-5h2v3h3v2Zm0-9V5h5v2H7v3Zm9 9v-2h3v-3h2v5Zm3-9V7h-3V5h5v5Z"/></svg>',
	zoomOut: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 13v-2h14v2Z"/></svg>',
	zoomIn: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M11 19v-6H5v-2h6V5h2v6h6v2h-6v6Z"/></svg>',
	tab: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 21q-.825 0-1.412-.587Q3 19.825 3 19V5q0-.825.588-1.413Q4.175 3 5 3h7v2H5v14h14v-7h2v7q0 .825-.587 1.413Q19.825 21 19 21Zm4.7-5.3-1.4-1.4L17.6 5H14V3h7v7h-2V6.4Z"/></svg>',
	save: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M21 7v12q0 .825-.587 1.413Q19.825 21 19 21H5q-.825 0-1.412-.587Q3 19.825 3 19V5q0-.825.588-1.413Q4.175 3 5 3h12Zm-2 .85L16.15 5H5v14h14ZM12 18q1.25 0 2.125-.875T15 15q0-1.25-.875-2.125T12 12q-1.25 0-2.125.875T9 15q0 1.25.875 2.125T12 18Zm-6-8h9V6H6Z"/></svg>',
	attach: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M18 15.75q0 2.6-1.825 4.425Q14.35 22 11.75 22q-2.6 0-4.425-1.825Q5.5 18.35 5.5 15.75V6.5q0-1.875 1.313-3.188Q8.125 2 10 2q1.875 0 3.188 1.312Q14.5 4.625 14.5 6.5v8.75q0 1.15-.8 1.95t-1.95.8q-1.15 0-1.95-.8t-.8-1.95V6h2v9.25q0 .325.213.537.212.213.537.213.325 0 .538-.213.212-.212.212-.537V6.5q-.025-1.05-.737-1.775Q11.05 4 10 4q-1.05 0-1.775.725Q7.5 5.45 7.5 6.5v9.25q-.025 1.775 1.225 3.012Q9.975 20 11.75 20q1.75 0 2.975-1.238Q15.95 17.525 16 15.75V6h2Z"/></svg>',
	tray: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 21q-.825 0-1.412-.587Q2 19.825 2 19V8.725q-.45-.275-.725-.712Q1 7.575 1 7V4q0-.825.588-1.413Q2.175 2 3 2h18q.825 0 1.413.587Q23 3.175 23 4v3q0 .575-.275 1.013-.275.437-.725.712V19q0 .825-.587 1.413Q20.825 21 20 21Zm0-12v10h16V9ZM3 7h18V4H3Zm6 7h6v-2H9Z"/></svg>',
	edit: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 19h1.425L16.2 9.225 14.775 7.8 5 17.575Zm-2 2v-4.25L16.2 3.575q.3-.275.663-.425.362-.15.762-.15t.775.15q.375.15.65.45L20.425 5q.3.275.437.65T21 6.4q0 .4-.138.763-.137.362-.437.662L7.25 21Z"/></svg>',
	tune: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M11 21v-6h2v2h8v2h-8v2Zm-8-2v-2h6v2Zm4-4v-2H3v-2h4V9h2v6Zm4-2v-2h10v2Zm4-4V3h2v2h4v2h-4v2ZM3 7V5h10v2Z"/></svg>',
	menus: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 18v-2h18v2Zm0-5v-2h18v2Zm0-5V6h18v2Z"/></svg>',
	focus: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 21v-5h2v3h3v2Zm13 0v-2h3v-3h2v5ZM3 8V3h5v2H5v3Zm16 0V5h-3V3h5v5Z"/></svg>',
	info: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M11 17h2v-6h-2Zm1-8q.425 0 .713-.288Q13 8.425 13 8t-.287-.713Q12.425 7 12 7t-.712.287Q11 7.575 11 8t.288.712Q11.575 9 12 9Zm0 13q-2.075 0-3.9-.788-1.825-.787-3.175-2.137-1.35-1.35-2.137-3.175Q2 14.075 2 12t.788-3.9q.787-1.825 2.137-3.175 1.35-1.35 3.175-2.138Q9.925 2 12 2t3.9.787q1.825.788 3.175 2.138 1.35 1.35 2.137 3.175Q22 9.925 22 12t-.788 3.9q-.787 1.825-2.137 3.175-1.35 1.35-3.175 2.137Q14.075 22 12 22Zm0-2q3.35 0 5.675-2.325Q20 15.35 20 12q0-3.35-2.325-5.675Q15.35 4 12 4 8.65 4 6.325 6.325 4 8.65 4 12q0 3.35 2.325 5.675Q8.65 20 12 20Z"/></svg>'
};

const TEXTS = {
	de: {
		editors: { wordcraft: 'Text', gridcraft: 'Tabelle', pdfcraft: 'PDF' },
		engines: { wordcraft: 'WordCraft · .docx', gridcraft: 'GridCraft · .xlsx', pdfcraft: 'PdfCraft · .pdf' },
		menuLabel: 'Werkzeuge',
		open: 'Datei öffnen',
		blankHint: 'Leer beginnen oder Anhang hierher ziehen',
		pdfHint: 'Leer beginnen oder Anhang hierher ziehen',
		hint: (f) =>
			f
				? 'Ziehen Sie einen Anhang aus dem Chat auf ein Werkzeug (vorher „Prüfen“ bzw. „Entschlüsseln“ klicken).'
				: 'Zieh einen Anhang aus dem Chat auf ein Werkzeug (vorher „Prüfen“ bzw. „Entschlüsseln“ klicken).',
		dropHere: 'Hier ablegen, um zu öffnen',
		back: 'Werkzeuge',
		modes: { panel: 'Seitenpanel', wide: 'Neben dem Chat', full: 'Vollbild' },
		modesLabel: 'Größe',
		zoomOut: 'Verkleinern',
		zoomIn: 'Vergrößern',
		zoomReset: 'Zoom zurücksetzen',
		tab: 'In neuem Tab öffnen',
		tabRunning: (name) => `„${name}“ ist in einem eigenen Tab geöffnet. Was Sie dort speichern, landet hier in der Ablage.`,
		tabBack: 'Hier weiterarbeiten',
		tabBlocked: 'Der Browser hat den neuen Tab blockiert. Bitte Pop-ups für ORISO erlauben.',
		saveFirst: 'Bitte zuerst speichern (Strg+S), dann im neuen Tab öffnen.',
		quick: { save: 'Speichern', chat: 'In Chat legen', tray: 'Ablage', tab: 'Neuer Tab', full: 'Vollbild' },
		quickLabel: 'Schnellleiste',
		focusOn: 'Menüs des Programms ausblenden',
		focusOff: 'Menüs des Programms zeigen',
		customize: 'Schnellleiste anpassen',
		showBar: 'Schnellleiste zeigen',
		shortcut: (n) => `Alt+${n}`,
		noAttach: 'In diesem Chat sind Anhänge abgeschaltet. Dateien bleiben hier im Browser.',
		noVersion: 'Noch keine Version. Erst speichern.',
		toEditor: 'Editor',
		unsavedDot: 'Ungespeicherte Änderungen',
		tray: 'Ablage',
		trayHint: (f) => (f ? 'Jedes Speichern legt hier eine Version ab. Ziehen Sie sie in den Chat.' : 'Jedes Speichern legt hier eine Version ab. Zieh sie in den Chat.'),
		trayEmpty: 'Noch nichts gespeichert. Im Programm mit Strg+S oder „Datei › Speichern“ speichern.',
		version: (n, time) => `Version ${n} · ${time}`,
		putInChat: 'In Chat legen',
		reopen: 'Öffnen',
		tooBig: 'Zu groß für den Chat (höchstens 10 MB)',
		notForChat: 'Der Chat nimmt nur PDF, DOCX und XLSX an',
		stateDirty: 'Ungespeichert',
		stateSaved: (n) => `Gespeichert · Version ${n}`,
		saved: (name, n, f) =>
			f
				? `Version ${n} von „${name}“ liegt in der Ablage. Ziehen Sie sie in den Chat, damit die nächste Person weiterarbeiten kann.`
				: `Version ${n} von „${name}“ liegt in der Ablage. Zieh sie in den Chat, damit die nächste Person weiterarbeiten kann.`,
		discard: 'Ungespeicherte Änderungen gehen verloren. Trotzdem fortfahren?',
		leftDirty: 'Das Dokument hatte ungespeicherte Änderungen; sie wurden verworfen.',
		failed: (e) => `Das Programm konnte nicht starten (${e}). Es braucht einen Browser mit WebGL2 oder WebGPU.`,
		unsupported: (name) => `„${name}“ kann hier nicht geöffnet werden.`,
		unreadable: 'Der Anhang konnte nicht gelesen werden. Bitte im Chat zuerst „Prüfen“ bzw. „Entschlüsseln“ klicken.',
		noChatDrop: 'Der Chat nimmt gerade keine Datei an. Bitte die Datei mit der Maus in den Chat ziehen.',
		inChat: 'Die Datei liegt im Eingabefeld des Chats. „Senden“ verschlüsselt und verschickt sie.',
		privacy: 'Dateien bleiben in diesem Browserfenster und werden nur verschlüsselt über den Chat geteilt.',
		frameTitle: (app) => `Editor: ${app}`,
		wrongOrigin: 'Der Editor liegt auf einer anderen Adresse als ORISO und kann deshalb keine Dateien austauschen.',
		deviceTitle: 'Bitte am Computer öffnen',
		deviceText: 'Die Programme für Text, Tabelle und PDF brauchen einen großen Bildschirm und viel Arbeitsspeicher. Auf diesem Gerät laufen sie nicht zuverlässig.'
	},
	en: {
		editors: { wordcraft: 'Text', gridcraft: 'Spreadsheet', pdfcraft: 'PDF' },
		engines: { wordcraft: 'WordCraft · .docx', gridcraft: 'GridCraft · .xlsx', pdfcraft: 'PdfCraft · .pdf' },
		menuLabel: 'Tools',
		open: 'Open file',
		blankHint: 'Start empty or drop an attachment here',
		pdfHint: 'Start empty or drop an attachment here',
		hint: () => 'Drag an attachment from the chat onto a tool (click “Check” or “Decrypt” on it first).',
		dropHere: 'Drop here to open',
		back: 'Tools',
		modes: { panel: 'Side panel', wide: 'Beside the chat', full: 'Full screen' },
		modesLabel: 'Size',
		zoomOut: 'Zoom out',
		zoomIn: 'Zoom in',
		zoomReset: 'Reset zoom',
		tab: 'Open in a new tab',
		tabRunning: (name) => `“${name}” is open in its own tab. What you save there lands here in Saved.`,
		tabBack: 'Work here again',
		tabBlocked: 'The browser blocked the new tab. Allow pop-ups for ORISO.',
		saveFirst: 'Save first (Ctrl+S), then open it in a new tab.',
		quick: { save: 'Save', chat: 'Put into chat', tray: 'Saved', tab: 'New tab', full: 'Full screen' },
		quickLabel: 'Quick bar',
		focusOn: 'Hide the program menus',
		focusOff: 'Show the program menus',
		customize: 'Customise quick bar',
		showBar: 'Show quick bar',
		shortcut: (n) => `Alt+${n}`,
		noAttach: 'Attachments are switched off in this chat. Files stay here in the browser.',
		noVersion: 'No version yet. Save first.',
		toEditor: 'Editor',
		unsavedDot: 'Unsaved changes',
		tray: 'Saved',
		trayHint: () => 'Every save puts a version here. Drag it into the chat.',
		trayEmpty: 'Nothing saved yet. Save in the program with Ctrl+S or “File › Save”.',
		version: (n, time) => `Version ${n} · ${time}`,
		putInChat: 'Put into chat',
		reopen: 'Open',
		tooBig: 'Too large for the chat (10 MB at most)',
		notForChat: 'The chat only takes PDF, DOCX and XLSX',
		stateDirty: 'Unsaved',
		stateSaved: (n) => `Saved · version ${n}`,
		saved: (name, n) => `Version ${n} of “${name}” is saved. Drag it into the chat so the next person can carry on.`,
		discard: 'Unsaved changes will be lost. Continue anyway?',
		leftDirty: 'The document had unsaved changes; they were discarded.',
		failed: (e) => `The program could not start (${e}). It needs a browser with WebGL2 or WebGPU.`,
		unsupported: (name) => `“${name}” cannot be opened here.`,
		unreadable: 'The attachment could not be read. Click “Check” or “Decrypt” on it in the chat first.',
		noChatDrop: 'The chat does not take a file right now. Drag the file into the chat with the mouse.',
		inChat: 'The file is in the chat’s message field. “Send” encrypts and sends it.',
		privacy: 'Files stay in this browser window and are only shared, encrypted, through the chat.',
		frameTitle: (app) => `Editor: ${app}`,
		wrongOrigin: 'The editor is on another address than ORISO and cannot exchange files.',
		deviceTitle: 'Please open on a computer',
		deviceText: 'The text, spreadsheet and PDF programs need a large screen and plenty of memory. They do not run reliably on this device.'
	}
};

const extensionOf = (name) => {
	const dot = name.lastIndexOf('.');
	return dot < 0 ? '' : name.slice(dot).toLowerCase();
};
export const editorFor = (name) => EDITORS.find((e) => e.extensions.includes(extensionOf(name)));
export const chatType = (name) => TYPES[extensionOf(name)];

const formatSize = (bytes, locale) => {
	const units = ['B', 'KB', 'MB'];
	let value = bytes;
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit += 1;
	}
	return `${value.toLocaleString(locale, { maximumFractionDigits: unit ? 1 : 0 })} ${units[unit]}`;
};
const clock = (locale) => new Date().toLocaleTimeString(locale || 'de', { hour: '2-digit', minute: '2-digit' });

/** File names the editors keep in their "recent" lists would outlive the visit; drop them. */
const forgetRecentFiles = () => {
	for (const key of ['wordcraft.ui', 'gridcraft.ui', 'gridcraft.prefs', 'pdfcraft.ui', 'pdfcraft.prefs']) {
		try {
			const raw = localStorage.getItem(key);
			if (!raw) continue;
			const value = JSON.parse(raw);
			let changed = false;
			for (const field of ['recent', 'recent_files', 'recentFiles']) {
				if (Array.isArray(value?.[field]) && value[field].length) {
					value[field] = [];
					changed = true;
				}
			}
			if (changed) localStorage.setItem(key, JSON.stringify(value));
		} catch {
			// Storage unavailable or not JSON: nothing of ours to clean.
		}
	}
};

/** Name and bytes of what was dropped: files, or a decrypted chat attachment (a blob: link). */
export async function readDrop(dataTransfer, origin = location.origin) {
	const file = dataTransfer.files?.[0];
	if (file) {
		return { name: file.name, bytes: await file.arrayBuffer() };
	}
	const uri = (dataTransfer.getData('text/uri-list') || '').split(/\r?\n/).find((l) => l && !l.startsWith('#'));
	if (!uri || !uri.startsWith(`blob:${origin}/`)) {
		return null;
	}
	const html = dataTransfer.getData('text/html') || '';
	const named = /download="([^"]+)"/.exec(html)?.[1] ?? /download=([^\s>]+)/.exec(html)?.[1];
	const text = dataTransfer.getData('text/plain');
	const name = (named && decodeHtml(named)) || (editorFor(text || '') ? text : 'Dokument');
	const response = await fetch(uri);
	if (!response.ok) {
		throw new Error(`blob ${response.status}`);
	}
	return { name, bytes: await response.arrayBuffer() };
}

const decodeHtml = (value) => {
	const area = document.createElement('textarea');
	area.innerHTML = value;
	return area.value;
};

/**
 * The conversation the panel belongs to: a group chat (`chatId`, slots consultant.chat and
 * consultant.chat-menu) or a case (`sessionId`). Prefixed, because a chat and a case can share a
 * number.
 */
export const contextKey = (props) =>
	props?.chatId != null ? `chat:${props.chatId}` : props?.sessionId != null ? `session:${props.sessionId}` : '';

/** Below this width the panel shows a notice instead of the editors. */
const MIN_DEVICE_WIDTH = 768;

/**
 * True on phones, iPhones/iPads and devices with at most 2 GB of memory: the editors load
 * 25 to 70 MB of WebAssembly each, which these devices do not handle reliably. iPadOS reports
 * itself as a Mac, so a touch screen on "MacIntel" counts as iOS.
 */
export const unsuitableDevice = (win = window) => {
	const nav = win.navigator ?? {};
	const ios = /iPhone|iPad|iPod/.test(nav.userAgent ?? '') || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
	const lowMemory = typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 2;
	return ios || lowMemory || win.innerWidth < MIN_DEVICE_WIDTH;
};

const STYLE = `
.wac { display: flex; flex-direction: column; gap: 12px; height: 100%; min-height: 520px; position: relative;
  font: inherit; color: var(--m3-on-surface, #1a1c1e); background: var(--m3-surface, #fcf9f9); }
.wac button { font: inherit; color: inherit; cursor: pointer; }
.wac :focus-visible { outline: 3px solid var(--m3-primary, #a5000a); outline-offset: 2px; }
.wac-menu { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 8px; }
.wac-tile { min-width: 0; display: grid; grid-template-columns: 40px 1fr; gap: 4px 10px; align-items: center; text-align: left;
  padding: 12px; border-radius: 16px; border: 1px solid var(--m3-outline-variant, #c4c7c8); background: var(--m3-surface, #fcf9f9); }
.wac-tile:hover, .wac-tile.drop-hot { border-color: var(--m3-primary, #a5000a); background: var(--m3-surface-container, #f0edee); }
.wac-tile svg { width: 26px; height: 26px; grid-row: span 2; justify-self: center; color: var(--m3-primary, #a5000a); }
.wac-tile b { font-weight: 600; }
.wac-tile small { color: var(--m3-on-surface-variant, #444748); font-size: 11px; line-height: 1.3; }
.wac-tile.secondary { grid-template-columns: 1fr; grid-column: 1 / -1; text-align: center; border-style: dashed; padding: 9px; }
.wac-hint { margin: 0; font-size: 12px; color: var(--m3-on-surface-variant, #444748); }
.wac-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.wac-head .wac-title { flex: 1 1 140px; min-width: 120px; }
.wac-title b { display: block; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wac-title small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--m3-on-surface-variant, #444748); font-size: 12px; }
.wac-icon { width: 36px; height: 36px; border-radius: 50%; border: 0; background: transparent; display: grid; place-items: center; flex: none; }
.wac-icon:hover { background: var(--m3-surface-container, #f0edee); }
.wac-icon svg { width: 20px; height: 20px; }
.wac-state { font-size: 12px; padding: 3px 10px; border-radius: 99px; white-space: nowrap;
  background: var(--m3-surface-container, #f0edee); color: var(--m3-on-surface-variant, #444748); }
.wac-state.dirty { background: var(--m3-primary-container, #cc1e1c); color: var(--m3-on-primary, #fff); }
.wac-state.saved { background: #e2f1e6; color: #1d6b3a; }
.wac-stage { flex: 1; position: relative; min-height: 360px; border-radius: 16px; overflow: hidden;
  border: 1px solid var(--m3-outline-variant, #c4c7c8); background: var(--m3-surface-container, #f0edee); }
.wac-stage iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
.wac-drop { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; text-align: center;
  background: color-mix(in srgb, var(--m3-primary, #a5000a) 12%, transparent);
  border: 3px dashed var(--m3-primary, #a5000a); border-radius: 16px; font-weight: 600; color: var(--m3-primary, #a5000a);
  z-index: 3; pointer-events: none; opacity: 0; transition: opacity 120ms; }
.wac.dragging .wac-drop { opacity: 1; }
.wac.dragging iframe { pointer-events: none; }
.wac-tray { display: grid; gap: 8px; }
.wac-tray[hidden] { display: none; }
.wac-tray-head { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
.wac-tray-head b { font-weight: 600; font-size: 13px; }
.wac-tray-head small { font-size: 12px; color: var(--m3-on-surface-variant, #444748); }
.wac-tray ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; max-height: 220px; overflow: auto; }
.wac.wide .wac-tray ul, .wac.full .wac-tray ul { max-height: 132px; }
.wac-empty { font-size: 12px; color: var(--m3-on-surface-variant, #444748); }
.wac-chip { display: grid; grid-template-columns: 32px 1fr auto; gap: 10px; align-items: center; padding: 7px 8px; border-radius: 12px;
  background: var(--m3-surface-container-high, #eae7e8); cursor: grab; border: 1px solid transparent; }
.wac-chip:hover { border-color: var(--m3-outline, #747878); }
.wac-chip:active { cursor: grabbing; }
.wac-ext { width: 32px; height: 32px; border-radius: 8px; display: grid; place-items: center; font-size: 9px; font-weight: 700;
  letter-spacing: .02em; color: #fff; background: var(--m3-primary, #a5000a); }
.wac-ext.xlsx { background: #2f6b47; } .wac-ext.pdf { background: #6b4b2f; }
.wac-chip-text { min-width: 0; display: flex; flex-direction: column; }
.wac-chip-name { font-weight: 500; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wac-chip-meta { font-size: 11px; color: var(--m3-on-surface-variant, #444748); }
.wac-chip-meta.warn { color: var(--m3-error, #ba1a1a); }
.wac-chip-actions { display: flex; gap: 4px; }
.wac-chip-actions button { border: 1px solid var(--m3-outline, #747878); background: transparent; border-radius: 99px; padding: 3px 10px; font-size: 11px; }
.wac-privacy { margin: 0; font-size: 11px; color: var(--m3-on-surface-variant, #444748); }
.wac-live { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.wac-tools { display: flex; align-items: center; gap: 2px; flex: none; }
.wac-seg { display: flex; border: 1px solid var(--m3-outline-variant, #c4c7c8); border-radius: 999px; padding: 2px; }
.wac-seg .wac-icon { width: 32px; height: 32px; }
.wac-seg .wac-icon[aria-pressed="true"] { background: var(--m3-secondary-container, #dde1ff); }
.wac-zoom { font-size: 12px; min-width: 44px; text-align: center; border: 0; background: transparent; padding: 4px; border-radius: 8px;
  font-variant-numeric: tabular-nums; }
.wac-zoom:hover { background: var(--m3-surface-container, #f0edee); }
.wac-sep { width: 1px; height: 22px; background: var(--m3-outline-variant, #c4c7c8); margin: 0 4px; }
.wac-stage iframe { transform-origin: 0 0; }
.wac-device { display: grid; gap: 6px; padding: 16px; border-radius: 16px; border: 1px solid var(--m3-outline-variant, #c4c7c8);
  background: var(--m3-surface-container, #f0edee); }
.wac-device b { font-weight: 600; }
.wac-device p { margin: 0; font-size: 12px; color: var(--m3-on-surface-variant, #444748); }
.wac-away { position: absolute; inset: 0; display: grid; place-content: center; gap: 12px; padding: 24px; text-align: center; }
.wac-away button { justify-self: center; border: 0; border-radius: 99px; padding: 8px 18px; font-weight: 500;
  background: var(--m3-primary, #a5000a); color: var(--m3-on-primary, #fff); }
.wac.wide, .wac.full { position: fixed; z-index: 1000; padding: 16px 18px; border-radius: 28px; min-height: 0; height: auto; overflow: hidden;
  box-shadow: 0 1px 2px rgba(0,0,0,.08), 0 12px 32px rgba(60,10,10,.18); border: 1px solid var(--m3-outline-variant, #c4c7c8); }
@media (max-width: 760px) { .wac.wide, .wac.full { inset: 0 !important; width: auto !important; border-radius: 0; } }
@media (prefers-reduced-motion: reduce) { .wac * { transition: none !important; } }
/* Compact header: one line, breadcrumb, grouped tools. */
.wac.editing { gap: 6px; }
.wac-head { flex-wrap: nowrap; gap: 4px; min-height: 40px; }
.wac-crumb { display: flex; align-items: center; gap: 2px; min-width: 64px; flex: 1 1 auto; overflow: hidden; }
.wac-crumb > button { flex: none; border: 0; background: transparent; border-radius: 8px; padding: 4px 6px; color: var(--m3-on-surface-variant, #444748);
  white-space: nowrap; font-size: 13px; }
.wac-crumb > button:hover { background: var(--m3-surface-container, #f0edee); color: inherit; }
.wac-crumb svg { width: 16px; height: 16px; flex: none; color: var(--m3-on-surface-variant, #444748); }
.wac-crumb b { font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wac-dot { width: 8px; height: 8px; border-radius: 50%; background: #e8a33d; flex: none; margin-left: 4px; }
.wac-dot[hidden] { display: none; }
.wac-ver { font-size: 11px; color: #2f8a4c; white-space: nowrap; margin-left: 6px; }
.wac-grp { display: flex; align-items: center; background: var(--m3-surface-container, #f0edee); border-radius: 10px; padding: 2px; flex: none; }
.wac-grp .wac-icon { width: 30px; height: 30px; border-radius: 8px; }
.wac-grp .wac-icon:hover { background: var(--m3-surface-container-high, #eae7e8); }
.wac-grp .wac-icon[aria-pressed="true"] { background: var(--m3-primary, #a5000a); color: var(--m3-on-primary, #fff); }
.wac-grp .wac-zoom { min-width: 40px; }
.wac-icon svg { width: 20px; height: 20px; }
.wac-traybtn { display: flex; align-items: center; gap: 6px; height: 32px; padding: 0 10px; border-radius: 16px; flex: none;
  border: 1px solid var(--m3-outline-variant, #c4c7c8); background: transparent; font-size: 12.5px; white-space: nowrap; }
.wac-traybtn svg { width: 17px; height: 17px; }
.wac-traybtn[aria-pressed="true"] { background: var(--m3-secondary-container, #dde1ff); border-color: transparent; }
.wac-count { background: var(--m3-primary, #a5000a); color: var(--m3-on-primary, #fff); border-radius: 9px; padding: 0 6px; font-size: 11px; font-weight: 600; }
.wac-quick { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; position: relative; }
.wac-quick[hidden] { display: none; }
.wac-qa { display: flex; align-items: center; gap: 6px; height: 28px; padding: 0 9px; border-radius: 8px; border: 0; white-space: nowrap;
  background: var(--m3-surface-container, #f0edee); font-size: 12.5px; }
.wac-qa:hover { background: var(--m3-surface-container-high, #eae7e8); }
.wac-qa svg { width: 17px; height: 17px; }
.wac-qa kbd { font: 500 10.5px ui-monospace, monospace; color: var(--m3-on-surface-variant, #444748);
  border: 1px solid var(--m3-outline-variant, #c4c7c8); border-radius: 4px; padding: 0 4px; }
.wac-qa[aria-disabled="true"] { opacity: .45; cursor: not-allowed; }
.wac-quick .wac-gap { flex: 1; }
.wac-pop { position: absolute; right: 0; top: 32px; z-index: 5; display: grid; gap: 2px; padding: 8px; border-radius: 12px; min-width: 200px;
  background: var(--m3-surface-container-high, #eae7e8); box-shadow: 0 8px 24px rgba(0,0,0,.25); }
.wac-pop label { display: flex; gap: 8px; align-items: center; font-size: 13px; padding: 4px 6px; border-radius: 6px; cursor: pointer; }
.wac-pop label:hover { background: var(--m3-surface-container, #f0edee); }
.wac-stage[hidden] { display: none; }
.wac.editing .wac-tray { flex: 1; align-content: start; overflow: auto; }
.wac.editing .wac-tray ul, .wac.wide.editing .wac-tray ul, .wac.full.editing .wac-tray ul { max-height: none; }
.wac-note { display: flex; gap: 8px; align-items: flex-start; padding: 8px 10px; border-radius: 10px; font-size: 12px;
  background: #fff3d6; color: #5c4300; }
.wac-note svg { width: 16px; height: 16px; flex: none; margin-top: 1px; }
.wac-note[hidden] { display: none; }
.wac-privacy { display: flex; gap: 6px; align-items: center; }
.wac { container-type: inline-size; }
.wac-quick { flex-wrap: nowrap; overflow: hidden; }
@container (max-width: 600px) {
  .wac-qa > span, .wac-qa kbd, .wac-traybtn > span:not(.wac-count) { display: none; }
  .wac-qa { padding: 0 7px; }
  .wac-traybtn { padding: 0 8px; }
  .wac-grp .wac-zoom { min-width: 34px; font-size: 11px; }
}
@container (max-width: 470px) { .wac-head .wac-grp:first-of-type { display: none; } }
.wac-head .wac-icon { width: 32px; height: 32px; }
.wac-head .wac-icon[aria-disabled="true"] { opacity: .4; cursor: not-allowed; }
.wac-head > .wac-icon[aria-pressed="true"] { background: var(--m3-secondary-container, #dde1ff); }
@container (max-width: 520px) { .wac-head > .wac-icon[data-wide] { display: none; } }
.wac-privacy svg { width: 14px; height: 14px; flex: none; }

.wac-chip-actions button[disabled] { opacity: .4; cursor: not-allowed; }
`;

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

/**
 * Commands of each editor's control channel (`?control`, craft-web-api) that hide its own
 * menus, so the document gets the room. GridCraft also drops title bar and File tab via ?chrome=none.
 */
const FOCUS = { wordcraft: 'view.focus', gridcraft: 'view.collapseRibbon', pdfcraft: 'view.toggle_interface' };
const FOCUS_KEY = 'wac.focus';

/** Actions the quick bar can hold, in their order; the first five shown get Alt+1 … Alt+5. */
const QUICK = ['save', 'chat', 'tray', 'tab', 'full'];
const QUICK_ICONS = { save: 'save', chat: 'attach', tray: 'tray', tab: 'tab', full: 'full' };
const QUICK_KEY = 'wac.quick';
const loadQuickPrefs = () => {
	try {
		const value = JSON.parse(localStorage.getItem(QUICK_KEY) || 'null');
		if (value && Array.isArray(value.pinned)) return { show: value.show !== false, pinned: value.pinned.filter((id) => QUICK.includes(id)) };
	} catch {
		// Not stored or not readable: the defaults then.
	}
	return { show: false, pinned: ['save', 'chat', 'tray'] };
};
const saveQuickPrefs = (prefs) => {
	try {
		localStorage.setItem(QUICK_KEY, JSON.stringify(prefs));
	} catch {
		// Kept for this visit only.
	}
};
/** The web app renders a drop zone only where the open chat takes attachments. */
export const chatCanTakeFiles = (doc = document) => Boolean(doc.querySelector('.dragAndDropArea'));

/** One mounted panel. Kept per DOM element, so two panels on a page do not share state. */
class Panel {
	constructor(props) {
		this.props = props;
		this.base = new URL('./craft/', import.meta.url);
		this.editor = null; // the open editor, or null while the smart menu shows
		this.file = null; // name of the open document
		this.pending = null; // { name, bytes } waiting for the editor's ready message
		this.dirty = false;
		this.mode = 'panel'; // 'panel' | 'wide' (beside the chat) | 'full'
		this.view = 'editor'; // 'editor' | 'tray': the Ablage is its own view while an editor is open
		this.quickPrefs = loadQuickPrefs();
		this.zoom = 1;
		this.source = null; // { name, bytes } of the open document: what was opened or last saved
		this.tab = null; // the window of "Open in a new tab", while it runs
		this.onKey = (event) => this.key(event);
		this.versions = []; // { file, version, time }, newest first
		this.ownDrag = null;
		this.dragDepth = 0;
		this.onMessage = (event) => this.message(event);
		this.onChipDrop = (event) => this.chipDrop(event);
		this.onResize = () => this.place();
		this.onDeviceResize = () => this.deviceResize();
		this.context = contextKey(props); // the case or group chat the Ablage belongs to
		// Bumped when the conversation changes or the panel unmounts: reads that finish later
		// belong to another case or group chat and are dropped instead of opened (see `current`).
		this.generation = 0;
	}

	/** Resolves to the value of `read`, or to null if the chat changed while it ran. */
	async current(read) {
		const generation = this.generation;
		const value = await read;
		return generation === this.generation ? value : null;
	}

	get t() {
		const lang = (this.props.locale || 'de').split(/[-@]/)[0];
		return TEXTS[lang] ?? TEXTS.de;
	}

	get formal() {
		return !this.props.informal;
	}

	// ---------- layout ----------

	render() {
		const t = this.t;
		this.box = el('div', { class: 'wac' }, el('style', { text: STYLE }));
		this.body = el('div', { style: 'display:contents' });
		this.live = el('div', { class: 'wac-live', 'aria-live': 'polite' });
		this.input = el('input', {
			type: 'file',
			hidden: true,
			accept: EDITORS.flatMap((e) => e.extensions).join(','),
			onchange: async () => {
				const file = this.input.files?.[0];
				this.input.value = '';
				if (!file) return;
				const bytes = await this.current(file.arrayBuffer());
				if (bytes) await this.open({ name: file.name, bytes });
			}
		});
		this.list = el('ul');
		this.tray = el(
			'section',
			{ class: 'wac-tray', 'aria-label': t.tray },
			el('div', { class: 'wac-tray-head' }, el('b', { text: t.tray }), el('small', { text: t.trayHint(this.formal) })),
			(this.attachNote = el('p', { class: 'wac-note', hidden: true, html: `${ICONS.info}<span></span>` })),
			this.list,
			el('p', { class: 'wac-privacy', html: `${ICONS.info}<span></span>` })
		);
		this.attachNote.querySelector('span').textContent = t.noAttach;
		this.tray.querySelector('.wac-privacy span').textContent = t.privacy;
		this.box.append(this.body, this.tray, this.input, this.live);
		this.props.domElement.replaceChildren(this.box);
		this.listenForDrops();
		this.renderBody();
		this.renderVersions();
	}

	/** The smart menu, or the open editor. The editor's iframe is kept across re-renders. */
	renderBody() {
		const t = this.t;
		const blocked = !this.editor && unsuitableDevice();
		// Nothing can be saved without an editor, so an empty Ablage would only confuse.
		this.tray.hidden = blocked && !this.versions.length;
		if (blocked) {
			this.setMode('panel');
			this.body.replaceChildren(
				el('div', { class: 'wac-device', role: 'note' }, el('b', { text: t.deviceTitle }), el('p', { text: t.deviceText }))
			);
			this.stage = null;
			return;
		}
		if (!this.editor) {
			this.setMode('panel');
			this.box.classList.remove('editing');
			this.view = 'editor';
			this.tray.hidden = false;
			this.dot = null;
			const menu = el(
				'div',
				{ class: 'wac-menu', role: 'group', 'aria-label': t.menuLabel },
				...EDITORS.map((editor) =>
					el(
						'button',
						{
							type: 'button',
							class: 'wac-tile',
							'data-editor': editor.id,
							onclick: () => (editor.blank ? this.start(editor, null) : this.input.click()),
							html: `${ICONS[editor.id]}<b>${t.editors[editor.id]}</b><small>${t.engines[editor.id]}</small>`
						}
					)
				),
				el('button', { type: 'button', class: 'wac-tile secondary', text: t.open, onclick: () => this.input.click() })
			);
			this.body.replaceChildren(menu, el('p', { class: 'wac-hint', text: t.hint(this.formal) }));
			this.stage = null;
			return;
		}
		const icon = (name, label, onclick, extra = {}) =>
			el('button', { type: 'button', class: 'wac-icon', 'aria-label': label, title: label, html: ICONS[name], onclick, ...extra });
		this.modeButtons = ['panel', 'wide', 'full'].map((mode) =>
			icon(mode, t.modes[mode], () => this.setMode(mode), { 'data-mode': mode })
		);
		this.zoomLabel = el('button', { type: 'button', class: 'wac-zoom', title: t.zoomReset, 'aria-label': t.zoomReset, onclick: () => this.setZoom(1) });
		this.dot = el('span', { class: 'wac-dot', hidden: true, title: t.unsavedDot, 'aria-label': t.unsavedDot, role: 'img' });
		this.ver = el('span', { class: 'wac-ver' });
		const crumb = el(
			'div',
			{ class: 'wac-crumb' },
			el('button', { type: 'button', class: 'wac-icon', 'aria-label': t.back, title: t.back, onclick: () => this.backToMenu(), html: ICONS.back }),
			el('b', { text: this.file || t.editors[this.editor.id], title: `${this.file || t.editors[this.editor.id]} · ${t.engines[this.editor.id]}` }),
			this.dot,
			this.ver
		);
		this.trayButton = el('button', {
			type: 'button',
			class: 'wac-traybtn',
			title: t.tray,
			onclick: () => this.setView(this.view === 'tray' ? 'editor' : 'tray')
		});
		const head = el(
			'div',
			{ class: 'wac-head' },
			crumb,
			(this.saveButton = icon('save', `${t.quick.save} (Strg+S)`, () => this.saveInEditor())),
			(this.chatButton = icon('attach', t.quick.chat, () => this.runQuick('chat'))),
			this.trayButton,
			(this.focusButton = icon('focus', t.focusOn, () => this.setFocus(!this.focus))),
			el('div', { class: 'wac-grp' }, icon('zoomOut', t.zoomOut, () => this.stepZoom(-1)), this.zoomLabel, icon('zoomIn', t.zoomIn, () => this.stepZoom(1))),
			el('div', { class: 'wac-grp', role: 'group', 'aria-label': t.modesLabel }, ...this.modeButtons),
			icon('tab', t.tab, () => this.openInTab()),
			icon('tune', t.customize, () => this.toggleQuickBar())
		);
		this.quick = el('div', { class: 'wac-quick', role: 'toolbar', 'aria-label': t.quickLabel });
		this.stage = el('div', { class: 'wac-stage' }, el('div', { class: 'wac-drop', text: t.dropHere }));
		if (this.tab) {
			this.stage.append(
				el(
					'div',
					{ class: 'wac-away' },
					el('p', { text: t.tabRunning(this.file || t.editors[this.editor.id]) }),
					el('button', { type: 'button', text: t.tabBack, onclick: () => this.backFromTab() })
				)
			);
		} else if (this.frame) {
			this.stage.append(this.frame);
		}
		this.body.replaceChildren(head, this.quick, this.stage);
		this.box.classList.add('editing');
		this.renderQuick();
		this.setView(this.view);
		this.syncState();
		this.syncModes();
		this.syncFocusButton();
		this.applyZoom();
	}

	/** Editor or Ablage; the editor's iframe stays loaded while the Ablage shows. */
	setView(view) {
		this.view = this.editor ? view : 'editor';
		const tray = this.view === 'tray';
		if (this.stage) this.stage.hidden = tray;
		if (this.editor) this.tray.hidden = !tray;
		if (this.trayButton) {
			this.trayButton.setAttribute('aria-pressed', String(tray));
			this.trayButton.innerHTML = tray ? `${ICONS.edit}<span></span>` : `${ICONS.tray}<span></span>`;
			this.trayButton.querySelector('span').textContent = tray ? this.t.toEditor : this.t.tray;
			if (!tray && this.versions.length) this.trayButton.append(el('span', { class: 'wac-count', text: String(this.versions.length) }));
		}
		this.syncAttach();
		if (this.chatButton) {
			const blocked = this.quickBlocked('chat');
			this.chatButton.setAttribute('aria-disabled', blocked ? 'true' : 'false');
			this.chatButton.title = blocked || this.t.quick.chat;
		}
	}

	/** The quick bar: the actions the person pinned, each with Alt+number. */
	renderQuick() {
		if (!this.quick) return;
		const t = this.t;
		const pinned = QUICK.filter((id) => this.quickPrefs.pinned.includes(id));
		this.quick.hidden = !this.quickPrefs.show;
		const latest = this.versions[0]?.file;
		const buttons = pinned.map((id, index) => {
			const blocked = this.quickBlocked(id, latest);
			return el('button', {
				type: 'button',
				class: 'wac-qa',
				'data-quick': id,
				'aria-disabled': blocked ? 'true' : null,
				title: blocked || `${t.quick[id]} (${t.shortcut(index + 1)})`,
				html: `${ICONS[QUICK_ICONS[id]]}<span></span><kbd>${t.shortcut(index + 1)}</kbd>`,
				onclick: () => this.runQuick(id)
			});
		});
		buttons.forEach((b, i) => (b.querySelector('span').textContent = t.quick[pinned[i]]));
		const tune = el('button', { type: 'button', class: 'wac-icon', title: t.customize, 'aria-label': t.customize, html: ICONS.tune, onclick: () => this.togglePrefs() });
		this.quick.replaceChildren(...buttons, el('span', { class: 'wac-gap' }), tune);
	}

	quickBlocked(id, latest = this.versions[0]?.file) {
		if (id !== 'chat') return '';
		if (!latest) return this.t.noVersion;
		if (!chatCanTakeFiles()) return this.t.noAttach;
		return '';
	}

	runQuick(id) {
		const blocked = this.quickBlocked(id);
		if (blocked) {
			this.say(blocked, 'warning');
			return;
		}
		if (id === 'save') this.saveInEditor();
		else if (id === 'chat') this.putInChat(this.versions[0].file);
		else if (id === 'tray') this.setView(this.view === 'tray' ? 'editor' : 'tray');
		else if (id === 'tab') this.openInTab();
		else if (id === 'full') this.setMode(this.mode === 'full' ? 'panel' : 'full');
	}

	togglePrefs() {
		const open = this.quick.querySelector('.wac-pop');
		if (open) {
			open.remove();
			return;
		}
		const t = this.t;
		const box = (label, checked, onchange) =>
			el('label', {}, el('input', { type: 'checkbox', checked, onchange }), el('span', { text: label }));
		const pop = el(
			'div',
			{ class: 'wac-pop', role: 'dialog', 'aria-label': t.customize },
			...QUICK.map((id) =>
				box(t.quick[id], this.quickPrefs.pinned.includes(id), (event) => {
					const pinned = new Set(this.quickPrefs.pinned);
					event.target.checked ? pinned.add(id) : pinned.delete(id);
					this.quickPrefs.pinned = QUICK.filter((q) => pinned.has(q));
					saveQuickPrefs(this.quickPrefs);
					this.renderQuick();
					this.togglePrefs();
				})
			)
		);
		this.quick.append(pop);
	}

	/**
	 * Saves in the editor as Ctrl+S (⌘S) would: the editors listen for the shortcut on their
	 * canvas, and the page is on our own origin, so the key event reaches them.
	 */
	/** Runs a command of the open editor's control channel; null when it is not there yet. */
	async command(id) {
		const api = this.frame?.contentWindow?.[this.editor?.id];
		if (typeof api?.execute !== 'function') return null;
		try {
			return (await api.execute(id)) ?? true;
		} catch {
			return null;
		}
	}

	get focus() {
		try {
			return localStorage.getItem(FOCUS_KEY) !== 'off';
		} catch {
			return true;
		}
	}

	/** Hides (or shows) the editor's own menus; remembered for the next document. */
	async setFocus(on) {
		try {
			localStorage.setItem(FOCUS_KEY, on ? 'on' : 'off');
		} catch {
			// This visit only.
		}
		this.syncFocusButton();
		if (this.focusApplied !== on) {
			const done = await this.command(FOCUS[this.editor.id]);
			if (done !== null) this.focusApplied = this.focusApplied === undefined ? true : !this.focusApplied;
		}
	}

	syncFocusButton() {
		if (!this.focusButton) return;
		const on = this.focus;
		this.focusButton.setAttribute('aria-pressed', String(on));
		this.focusButton.innerHTML = on ? ICONS.menus : ICONS.focus;
		this.focusButton.title = this.focusButton.ariaLabel = on ? this.t.focusOff : this.t.focusOn;
	}

	toggleQuickBar() {
		this.quickPrefs.show = !this.quickPrefs.show;
		saveQuickPrefs(this.quickPrefs);
		this.renderQuick();
	}

	saveInEditor() {
		this.command('file.save').then((done) => {
			if (done === null) this.saveByKey();
		});
	}

	saveByKey() {
		const doc = this.frame?.contentDocument;
		const target = doc?.querySelector('canvas') ?? doc?.body;
		if (!target) return;
		const mac = /Mac|iP/.test(navigator.platform);
		target.focus?.();
		for (const type of ['keydown', 'keyup']) {
			target.dispatchEvent(
				new (this.frame.contentWindow.KeyboardEvent)(type, { key: 's', code: 'KeyS', keyCode: 83, which: 83, ctrlKey: !mac, metaKey: mac, bubbles: true, cancelable: true })
			);
		}
	}

	/** Shows, where the chat takes no attachments, why "In Chat legen" is off. */
	syncAttach() {
		if (this.attachNote) this.attachNote.hidden = !this.versions.length || chatCanTakeFiles();
	}

	syncState(savedVersion) {
		if (!this.dot) return;
		this.dot.hidden = !this.dirty;
		if (this.dirty) this.ver.textContent = '';
		else if (savedVersion) this.ver.textContent = `✓ V${savedVersion}`;
	}

	syncModes() {
		for (const button of this.modeButtons ?? []) {
			button.setAttribute('aria-pressed', String(button.dataset.mode === this.mode));
		}
	}

	/**
	 * Sizes: the side panel, a window beside the chat (the chat keeps CHAT_MIN_WIDTH on the left,
	 * so files can be dragged into it) and nearly full screen. The panel's own box becomes the
	 * fixed window; the iframe is not moved, so the editor keeps its document.
	 */
	setMode(mode) {
		if (mode === this.mode) return;
		this.mode = mode;
		this.box.classList.toggle('wide', mode === 'wide');
		this.box.classList.toggle('full', mode === 'full');
		if (mode === 'panel') {
			for (const side of ['top', 'bottom', 'right', 'left']) this.box.style[side] = '';
			window.removeEventListener('resize', this.onResize);
		} else {
			this.place();
			window.addEventListener('resize', this.onResize);
		}
		this.syncModes();
	}

	place() {
		if (this.mode === 'full') {
			Object.assign(this.box.style, { top: '12px', bottom: '12px', right: '12px', left: '12px' });
		} else if (this.mode === 'wide') {
			const panel = this.props.domElement.getBoundingClientRect();
			const left = Math.max(CHAT_MIN_WIDTH, Math.min(panel.left, window.innerWidth - 980));
			Object.assign(this.box.style, { top: '16px', bottom: '16px', right: '16px', left: `${left}px` });
		}
	}

	/** Esc steps down one size: full screen, beside the chat, side panel. */
	key(event) {
		if (event.altKey && !event.ctrlKey && !event.metaKey && this.editor && /^Digit[1-9]$/.test(event.code)) {
			const id = QUICK.filter((q) => this.quickPrefs.pinned.includes(q))[Number(event.code.slice(5)) - 1];
			if (id && this.quickPrefs.show) {
				event.preventDefault();
				this.runQuick(id);
			}
			return;
		}
		if (event.key !== 'Escape' || this.mode === 'panel' || event.defaultPrevented) return;
		event.preventDefault();
		this.setMode(this.mode === 'full' ? 'wide' : 'panel');
	}

	// ---------- zoom ----------

	static ZOOMS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

	zoomKey() {
		return `wac.zoom.${this.editor?.id ?? 'none'}`;
	}

	loadZoom() {
		try {
			const value = Number(localStorage.getItem(this.zoomKey()));
			this.zoom = Panel.ZOOMS.includes(value) ? value : 1;
		} catch {
			this.zoom = 1;
		}
	}

	stepZoom(direction) {
		const steps = Panel.ZOOMS;
		const index = steps.findIndex((z) => z >= this.zoom - 1e-9);
		const next = steps[Math.min(steps.length - 1, Math.max(0, (index < 0 ? steps.length - 1 : index) + direction))];
		this.setZoom(next);
	}

	setZoom(zoom) {
		this.zoom = zoom;
		try {
			localStorage.setItem(this.zoomKey(), String(zoom));
		} catch {
			// Not remembered then; the zoom still applies.
		}
		this.applyZoom();
	}

	/** The editor draws at a larger or smaller CSS size and is scaled to fit the stage. */
	applyZoom() {
		if (this.zoomLabel) this.zoomLabel.textContent = `${Math.round(this.zoom * 100)} %`;
		if (!this.frame) return;
		const z = this.zoom;
		Object.assign(this.frame.style, {
			width: `${100 / z}%`,
			height: `${100 / z}%`,
			transform: z === 1 ? '' : `scale(${z})`
		});
	}

	// ---------- new tab ----------

	/**
	 * Moves the document into its own tab (ui/tab.html). The tab hosts the same editor and
	 * sends every save back here, so versions still land in the Ablage and nothing is
	 * downloaded. Needs a saved state: unsaved edits live only inside this editor.
	 */
	openInTab() {
		// One tab per document: a second click brings the running one forward.
		if (this.tab && !this.tab.closed) {
			this.tab.focus();
			return;
		}
		if (this.dirty) {
			this.say(this.t.saveFirst, 'warning');
			return;
		}
		const url = new URL('tab.html', new URL('..', this.base));
		url.searchParams.set('app', this.editor.id);
		const author = this.props.user?.username;
		if (author) url.searchParams.set('author', author);
		const tab = window.open(url.href, '_blank');
		if (!tab) {
			this.say(this.t.tabBlocked, 'warning');
			return;
		}
		this.tab = tab;
		this.frame?.remove();
		this.frame = null;
		this.setMode('panel');
		this.renderBody();
	}

	closeTab() {
		try {
			// The person already decided about unsaved edits here; the tab must not ask again.
			if (this.tab) this.tab.wacReleased = true;
			this.tab?.close();
		} catch {
			// Already closed.
		}
		this.tab = null;
	}

	backFromTab() {
		// Edits made in the tab since its last save are only in the tab.
		if (!this.confirmDiscard()) return;
		this.start(this.editor, this.source);
	}

	/** Messages from the tab: hello (send the document), saved (a new version), closed. */
	tabMessage(data) {
		if (data.type === 'wac:hello') {
			if (this.source) {
				const bytes = this.source.bytes.slice(0);
				this.tab.postMessage({ type: 'wac:doc', name: this.source.name, bytes }, location.origin, [bytes]);
			}
		} else if (data.type === 'wac:saved' && data.bytes) {
			this.addVersion(data.name || this.file || 'Dokument', data.bytes);
		} else if (data.type === 'wac:dirty') {
			this.setDirty(Boolean(data.dirty));
		} else if (data.type === 'wac:closed') {
			// The person closed the tab (it asked them about unsaved edits itself).
			this.tab = null;
			this.dirty = false;
			if (this.editor) this.start(this.editor, this.source);
		}
	}

	backToMenu() {
		if (!this.confirmDiscard()) return;
		this.closeTab();
		this.frame?.remove();
		this.frame = null;
		this.editor = null;
		this.file = null;
		this.setDirty(false);
		this.renderBody();
	}

	listenForDrops() {
		// An iframe swallows drag events over it, so while a drag is over the panel the iframe
		// lets the pointer through and the panel itself takes the drop. The overlay is only a
		// picture: were it the drop target, appearing under the pointer would cancel the drop.
		const box = this.box;
		const accepts = (event) =>
			[...(event.dataTransfer?.types ?? [])].some((type) => type === 'Files' || type === 'text/uri-list');
		box.addEventListener('dragenter', (event) => {
			if (!accepts(event) || this.ownDrag) return;
			this.dragDepth += 1;
			box.classList.add('dragging');
		});
		box.addEventListener('dragover', (event) => {
			if (!accepts(event) || this.ownDrag) return;
			event.preventDefault();
			event.dataTransfer.dropEffect = 'copy';
			box.querySelectorAll('.wac-tile').forEach((tile) => tile.classList.toggle('drop-hot', tile.contains(event.target)));
		});
		box.addEventListener('dragleave', () => {
			this.dragDepth = Math.max(0, this.dragDepth - 1);
			if (!this.dragDepth) {
				box.classList.remove('dragging');
				box.querySelectorAll('.drop-hot').forEach((tile) => tile.classList.remove('drop-hot'));
			}
		});
		box.addEventListener('drop', async (event) => {
			this.dragDepth = 0;
			box.classList.remove('dragging');
			box.querySelectorAll('.drop-hot').forEach((tile) => tile.classList.remove('drop-hot'));
			if (this.ownDrag) return;
			event.preventDefault();
			// The chat's own drop zone listens on the window; this drop is ours.
			event.stopPropagation();
			try {
				const dropped = await this.current(readDrop(event.dataTransfer));
				if (dropped) await this.open(dropped);
			} catch {
				this.say(this.t.unreadable, 'error');
			}
		});
	}

	// ---------- documents ----------

	confirmDiscard() {
		return !this.dirty || window.confirm(this.t.discard);
	}

	async open({ name, bytes }) {
		const editor = editorFor(name);
		if (!editor) {
			this.say(this.t.unsupported(name), 'warning');
			return;
		}
		if (!this.confirmDiscard()) return;
		this.start(editor, { name, bytes });
	}

	/** Starts an editor afresh (a new iframe) and hands it `file` once it says it is ready. */
	start(editor, file) {
		// Drops and "Öffnen" also land here: no editor on a device it does not run on. An editor
		// already open (a desktop window made narrow) keeps working.
		if (!this.editor && unsuitableDevice()) {
			this.say(this.t.deviceTitle, 'warning');
			return;
		}
		// A tab belongs to the document it was opened for; a new document ends it.
		this.closeTab();
		this.frame?.remove();
		this.editor = editor;
		this.file = file?.name ?? null;
		this.pending = file;
		this.source = file ? { name: file.name, bytes: file.bytes.slice(0) } : null;
		this.loadZoom();
		this.setDirty(false);
		const src = new URL(`${editor.id}/index.html`, this.base);
		if (src.origin !== location.origin) {
			this.say(this.t.wrongOrigin, 'error');
			return;
		}
		src.searchParams.set('host', 'parent');
		const author = this.props.user?.username;
		if (author) src.searchParams.set('author', author);
		src.searchParams.set('control', '');
		if (editor.id === 'gridcraft') src.searchParams.set('chrome', 'none');
		this.frame = el('iframe', {
			src: src.href,
			title: this.t.frameTitle(this.t.editors[editor.id]),
			allow: 'clipboard-read; clipboard-write; fullscreen'
		});
		this.renderBody();
	}

	message(event) {
		if (this.tab && event.source === this.tab && event.origin === location.origin) {
			this.tabMessage(event.data ?? {});
			return;
		}
		if (!this.frame || event.source !== this.frame.contentWindow || event.origin !== location.origin) return;
		const data = event.data ?? {};
		const [app, kind] = String(data.type ?? '').split(':');
		if (app !== this.editor?.id) return;
		if (kind === 'ready') {
			this.focusApplied = false;
			this.applyFocusWhenReady();
			if (this.pending) {
				// Send a copy: the transfer empties the buffer it moves.
				const bytes = this.pending.bytes.slice(0);
				this.frame.contentWindow.postMessage({ type: `${app}:open`, name: this.pending.name, bytes }, location.origin, [bytes]);
				this.pending = null;
			}
		} else if (kind === 'save' && data.bytes) {
			this.addVersion(data.name || this.file || 'Dokument', data.bytes);
		} else if (kind === 'dirty') {
			this.setDirty(Boolean(data.dirty));
		} else if (kind === 'failed') {
			this.say(this.t.failed(String(data.error ?? '')), 'error');
		}
	}

	/** The control API appears shortly after `ready`; hide the menus once it does. */
	applyFocusWhenReady(tries = 40) {
		const frame = this.frame;
		const timer = setInterval(async () => {
			if (frame !== this.frame) return clearInterval(timer);
			const api = frame?.contentWindow?.[this.editor?.id];
			if (typeof api?.execute === 'function' || --tries <= 0) {
				clearInterval(timer);
				this.syncFocusButton();
				if (this.focus && (await this.command(FOCUS[this.editor.id])) !== null) this.focusApplied = true;
			}
		}, 250);
	}

	setDirty(dirty) {
		this.dirty = dirty;
		this.syncState();
	}

	addVersion(name, bytes) {
		const file = new File([bytes], name, { type: chatType(name) ?? 'application/octet-stream' });
		const version = this.versions.filter((v) => v.file.name === name).length + 1;
		this.versions.unshift({ file, version, time: clock(this.props.locale) });
		this.source = { name, bytes: bytes.slice(0) };
		this.file = name;
		this.dirty = false;
		this.syncState(version);
		this.renderVersions();
		this.say(this.t.saved(name, version, this.formal), 'success');
	}

	renderVersions() {
		const t = this.t;
		const canAttach = chatCanTakeFiles();
		if (this.editor) {
			this.renderQuick();
			this.setView(this.view);
		}
		if (!this.versions.length) {
			this.list.replaceChildren(el('li', { class: 'wac-empty', text: t.trayEmpty }));
			return;
		}
		this.list.replaceChildren(
			...this.versions.map((entry) => {
				const { file, version, time } = entry;
				const ext = extensionOf(file.name).slice(1);
				const forChat = Boolean(chatType(file.name));
				const tooBig = file.size > CHAT_MAX_BYTES;
				const usable = forChat && !tooBig;
				const meta = !forChat
					? t.notForChat
					: tooBig
						? t.tooBig
						: `${t.version(version, time)} · ${formatSize(file.size, this.props.locale)}`;
				return el(
					'li',
					{
						class: 'wac-chip',
						draggable: String(usable),
						tabindex: '0',
						'aria-label': `${file.name}, ${meta}`,
						ondragstart: (event) => {
							this.ownDrag = file;
							// The chat is under the full-screen window: make room for the drop.
							if (this.mode === 'full') this.setMode('wide');
							event.dataTransfer.effectAllowed = 'copy';
							event.dataTransfer.items.add(file);
							event.dataTransfer.setData('text/plain', file.name);
						},
						ondragend: () => {
							this.ownDrag = null;
						}
					},
					el('span', { class: `wac-ext ${ext}`, 'aria-hidden': 'true', text: ext.toUpperCase().slice(0, 4) }),
					el(
						'span',
						{ class: 'wac-chip-text' },
						el('span', { class: 'wac-chip-name', text: file.name }),
						el('span', { class: `wac-chip-meta${usable ? '' : ' warn'}`, text: meta })
					),
					el(
						'span',
						{ class: 'wac-chip-actions' },
						usable ? el('button', { type: 'button', text: t.putInChat, disabled: !canAttach, title: canAttach ? null : t.noAttach, onclick: () => this.putInChat(file) }) : null,
						el('button', {
							type: 'button',
							text: t.reopen,
							onclick: async () => {
								const bytes = await this.current(file.arrayBuffer());
								if (bytes) await this.open({ name: file.name, bytes });
							}
						})
					)
				);
			})
		);
	}

	// ---------- into the chat ----------

	/**
	 * Hands the file to the chat's drop zone the way a mouse drop would; the chat then uploads
	 * it encrypted. The contract has no "attach a file" call yet (a candidate for
	 * oriso-addon/v2), so this looks for the web app's drop zone and says so when there is none.
	 * The web app renders one drop zone, for the conversation on screen, in a case and in a
	 * group chat alike; versions never outlive a conversation change (see `update`), so a file
	 * cannot reach another conversation than the one it was saved in.
	 */
	putInChat(file, target = document.querySelector('.dragAndDropArea')) {
		if (!target || typeof DataTransfer !== 'function') {
			this.say(this.t.noChatDrop, 'warning');
			return;
		}
		try {
			const transfer = new DataTransfer();
			transfer.items.add(file);
			for (const type of ['dragenter', 'dragover', 'drop']) {
				target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
			}
			if (this.mode !== 'panel' && window.matchMedia('(max-width: 760px)').matches) this.setMode('panel');
			this.say(this.t.inChat, 'info');
		} catch {
			this.say(this.t.noChatDrop, 'warning');
		}
	}

	/**
	 * A chip dropped on the chat's drop zone. Browsers differ in whether a file added in
	 * `dragstart` survives to the drop; when it did not, hand the file over ourselves.
	 */
	chipDrop(event) {
		const file = this.ownDrag;
		if (!file || event.dataTransfer?.files?.length) return;
		const zone = event.target instanceof Element ? event.target.closest('.dragAndDropArea') : null;
		if (!zone) return;
		event.preventDefault();
		event.stopPropagation();
		this.ownDrag = null;
		this.putInChat(file, zone);
	}

	say(text, type = 'info') {
		this.live.textContent = text;
		if (typeof this.props.notify === 'function') {
			this.props.notify({ type, text });
		}
	}

	// ---------- lifecycle ----------

	/** A window that becomes wide (or narrow) enough swaps the menu and the notice; an open editor stays. */
	deviceResize() {
		if (this.editor || !this.body) return;
		const blocked = Boolean(this.body.querySelector('.wac-device'));
		if (blocked !== unsuitableDevice()) this.renderBody();
	}

	mount() {
		forgetRecentFiles();
		window.addEventListener('message', this.onMessage);
		window.addEventListener('drop', this.onChipDrop, true);
		window.addEventListener('keydown', this.onKey);
		window.addEventListener('resize', this.onDeviceResize);
		this.render();
	}

	update(props) {
		// One Ablage per conversation: switching between cases, between group chats, or between
		// a group chat and a case starts afresh.
		const context = contextKey(props);
		const otherContext = context !== this.context;
		this.context = context;
		this.props = props;
		if (otherContext) {
			this.generation += 1;
			// A tab opened for the previous conversation must not keep feeding this one.
			this.closeTab();
			// Versions saved for one chat must not be dropped into another by mistake.
			if (this.dirty) this.say(this.t.leftDirty, 'warning');
			this.versions = [];
			forgetRecentFiles();
			this.frame?.remove();
			this.frame = null;
			this.editor = null;
			this.file = null;
			this.dirty = false;
			this.setMode('panel');
			this.render();
		}
	}

	unmount() {
		this.generation += 1;
		window.removeEventListener('message', this.onMessage);
		window.removeEventListener('drop', this.onChipDrop, true);
		window.removeEventListener('keydown', this.onKey);
		window.removeEventListener('resize', this.onDeviceResize);
		this.closeTab();
		this.setMode('panel');
		if (this.dirty) this.say(this.t.leftDirty, 'warning');
		this.frame?.remove();
		this.versions = [];
		forgetRecentFiles();
		this.props.domElement.replaceChildren();
	}
}

const panels = new WeakMap();

export async function bootstrap() {}

export async function mount(props) {
	const panel = new Panel(props);
	panels.set(props.domElement, panel);
	panel.mount();
}

export async function update(props) {
	panels.get(props.domElement)?.update(props);
}

export async function unmount(props) {
	panels.get(props.domElement)?.unmount();
	panels.delete(props.domElement);
}
