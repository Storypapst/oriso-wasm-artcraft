/** File types, names and dropped files. */
export const EDITORS = [
	{ id: 'wordcraft', native: '.docx', extensions: ['.docx', '.doc', '.odt', '.rtf', '.txt', '.md', '.html'] },
	{ id: 'gridcraft', native: '.xlsx', extensions: ['.xlsx', '.xls', '.ods', '.csv'] },
	{ id: 'pdfcraft', native: '.pdf', extensions: ['.pdf'] }
];

/** MIME types the chat accepts as attachments (ORISO-Frontend attachmentHelpers). */
const TYPES = {
	'.pdf': 'application/pdf',
	'.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	'.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
};
/** The chat's limit per attachment. */
export const CHAT_MAX_BYTES = 10 * 1024 * 1024;
/**
 * The file store's limit per file: src/store.mjs, with room for the encryption. ORISO's ingress
 * takes request bodies up to 16 MB, and a file travels as Base64.
 */
export const STORE_MAX_BYTES = 10 * 1024 * 1024;

export const extensionOf = (name) => {
	const dot = name.lastIndexOf('.');
	return dot < 0 ? '' : name.slice(dot).toLowerCase();
};
export const editorFor = (name) => EDITORS.find((e) => e.extensions.includes(extensionOf(name)));
export const chatType = (name) => TYPES[extensionOf(name)];

/** The editors write their own format, so an `.odt` becomes a `.docx` when it is saved. */
export const nativeName = (name) => {
	const { native } = editorFor(name);
	return extensionOf(name) === native ? name : `${name.slice(0, name.lastIndexOf('.'))}${native}`;
};

/** `name` with the extension of `like`, however the person typed it; null when nothing is left. */
export const renamed = (name, like) => {
	const extension = extensionOf(like);
	const clean = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
	const stem = clean.toLowerCase().endsWith(extension) ? clean.slice(0, -extension.length).trim() : clean;
	return stem ? `${stem}${extension}` : null;
};

/** `Dokument.docx`, `Dokument 2.docx`, … */
export const freeName = (stem, extension, files) => {
	const taken = new Set(files.map((f) => f.name.toLowerCase()));
	for (let i = 1; ; i++) {
		const name = `${stem}${i > 1 ? ` ${i}` : ''}${extension}`;
		if (!taken.has(name.toLowerCase())) return name;
	}
};

export const formatSize = (bytes, locale) => {
	const units = ['B', 'KB', 'MB'];
	let value = bytes;
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit += 1;
	}
	return `${value.toLocaleString(locale, { maximumFractionDigits: unit ? 1 : 0 })} ${units[unit]}`;
};

/** `14:05` today, `11.12., 14:05` before. */
export const formatTime = (at, locale, now = new Date()) => {
	const date = new Date(at);
	const time = { hour: '2-digit', minute: '2-digit' };
	return date.toDateString() === now.toDateString()
		? date.toLocaleTimeString(locale, time)
		: date.toLocaleString(locale, { day: '2-digit', month: '2-digit', ...time });
};

/** Name and bytes of what was dropped: files, or a decrypted chat attachment (a blob: link). */
export async function readDrop(dataTransfer, origin = location.origin) {
	const file = dataTransfer.files?.[0];
	if (file) return { name: file.name, bytes: await file.arrayBuffer() };
	const uri = (dataTransfer.getData('text/uri-list') || '').split(/\r?\n/).find((l) => l && !l.startsWith('#'));
	if (!uri || !uri.startsWith(`blob:${origin}/`)) return null;
	const html = dataTransfer.getData('text/html') || '';
	const named = /download="([^"]+)"/.exec(html)?.[1] ?? /download=([^\s>]+)/.exec(html)?.[1];
	const text = dataTransfer.getData('text/plain');
	const name = (named && decodeHtml(named)) || (editorFor(text || '') ? text : 'Dokument');
	const response = await fetch(uri);
	if (!response.ok) throw new Error(`blob ${response.status}`);
	return { name, bytes: await response.arrayBuffer() };
}

const decodeHtml = (value) => {
	const area = document.createElement('textarea');
	area.innerHTML = value;
	return area.value;
};

/** File names the editors keep in their "recent" lists would outlive the visit; drop them. */
export const forgetRecentFiles = () => {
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
