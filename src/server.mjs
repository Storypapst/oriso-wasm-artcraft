import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifest } from './manifest.mjs';
import { SETTINGS_SCHEMA } from './settings.mjs';
import { AddonService } from './auth.mjs';
import { Store } from './store.mjs';
import { createApi } from './api.mjs';

// UI_ROOT is only overridden by the tests, which serve stand-in editors.
const UI_ROOT = resolve(process.env.UI_ROOT ?? fileURLToPath(new URL('../ui', import.meta.url)));

const TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json',
	'.wasm': 'application/wasm',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.ico': 'image/x-icon',
	'.woff2': 'font/woff2',
	'.ttf': 'font/ttf',
	'.otf': 'font/otf',
	'.txt': 'text/plain; charset=utf-8'
};

// Trunk names the editors' JS and wasm after their content (`wordcraft-web-<hash>_bg.wasm`).
const HASHED = /-[0-9a-f]{16,}(_bg)?\.(wasm|js)$/;

/** Maps a request path below /ui/ to a file inside UI_ROOT, or null when it would leave it. */
export function uiFile(pathname) {
	let relative;
	try {
		relative = decodeURIComponent(pathname.slice('/ui/'.length));
	} catch {
		return null;
	}
	if (relative.includes('\0')) {
		return null;
	}
	const file = normalize(join(UI_ROOT, relative));
	return file === UI_ROOT || file.startsWith(UI_ROOT + sep) ? file : null;
}

function cacheControl(file) {
	if (HASHED.test(file)) {
		return 'public, max-age=31536000, immutable';
	}
	// The panel's own modules belong together; a stale one beside a new one would break it.
	return file.endsWith('.html') || file.endsWith('.js') ? 'no-cache' : 'public, max-age=3600';
}

/** Precompressed copies the image build writes next to the editors' wasm and js, best first. */
const ENCODINGS = [
	{ name: 'br', suffix: '.br' },
	{ name: 'gzip', suffix: '.gz' }
];
const COMPRESSIBLE = /\.(wasm|js)$/;

/** Encodings the client accepts (`Accept-Encoding`), without those it refuses with q=0. */
export function acceptedEncodings(header = '') {
	const accepted = new Set();
	for (const part of String(header).split(',')) {
		const [token, ...params] = part.trim().toLowerCase().split(';');
		const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
		if (token && !(q && Number(q.slice(2)) === 0)) accepted.add(token);
	}
	return accepted;
}

/** The precompressed copy of `file` to send, or null for the file itself. */
async function precompressed(file, acceptEncoding) {
	if (!COMPRESSIBLE.test(file)) return null;
	const accepted = acceptedEncodings(acceptEncoding);
	for (const encoding of ENCODINGS) {
		if (!accepted.has(encoding.name)) continue;
		try {
			if ((await stat(file + encoding.suffix)).isFile()) return { ...encoding, file: file + encoding.suffix };
		} catch {
			// No such copy; try the next one.
		}
	}
	return null;
}

async function serveUi(pathname, res, head, acceptEncoding) {
	let file = uiFile(pathname);
	if (!file) {
		return send(res, 404, 'not found');
	}
	try {
		if ((await stat(file)).isDirectory()) {
			file = join(file, 'index.html');
		}
		const copy = await precompressed(file, acceptEncoding);
		const body = await readFile(copy?.file ?? file);
		const headers = {
			'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
			'Cache-Control': cacheControl(file),
			'X-Content-Type-Options': 'nosniff'
		};
		if (COMPRESSIBLE.test(file)) headers.Vary = 'Accept-Encoding';
		if (copy) headers['Content-Encoding'] = copy.name;
		res.writeHead(200, headers);
		res.end(head ? undefined : body);
	} catch {
		send(res, 404, 'not found');
	}
}

function send(res, status, text, type = 'text/plain; charset=utf-8') {
	res.writeHead(status, { 'Content-Type': type });
	res.end(text);
}

let api;
/** Created on first use, so tests of the static files need no database. */
export const useApi = (store = new Store(process.env.DATA_FILE), service = new AddonService()) => (api = createApi(store, service));

export function handler(req, res) {
	let pathname;
	let url;
	try {
		url = new URL(req.url, 'http://addon');
		({ pathname } = url);
	} catch {
		// A malformed request target (e.g. `//[`) must fail this request, not the process.
		return send(res, 400, 'bad request');
	}
	if (pathname.startsWith('/api/') || pathname === '/events') {
		return (api ?? useApi())(req, res, url);
	}
	const head = req.method === 'HEAD';
	if (req.method !== 'GET' && !head) {
		return send(res, 405, 'method not allowed');
	}
	if (pathname === '/.well-known/oriso-addon.json') {
		return send(res, 200, JSON.stringify(manifest), 'application/json');
	}
	if (pathname === '/settings-schema.json') {
		return send(res, 200, JSON.stringify(SETTINGS_SCHEMA), 'application/json');
	}
	if (pathname === '/health') {
		return send(res, 200, JSON.stringify({ status: 'UP' }), 'application/json');
	}
	if (pathname.startsWith('/ui/')) {
		return serveUi(pathname, res, head, req.headers['accept-encoding']);
	}
	send(res, 404, 'not found');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const port = Number(process.env.PORT ?? 8080);
	createServer(handler).listen(port, () => console.log(`${manifest.name} ${manifest.version} on :${port}`));
}
