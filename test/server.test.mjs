import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = await mkdtemp(join(tmpdir(), 'wac-ui-'));
await mkdir(join(root, 'craft', 'wordcraft'), { recursive: true });
await writeFile(join(root, 'entry.js'), 'export {}');
await writeFile(join(root, 'craft', 'wordcraft', 'index.html'), '<!doctype html>');
await writeFile(join(root, 'craft', 'wordcraft', 'wordcraft-web-0123456789abcdef_bg.wasm'), Buffer.from([0, 97, 115, 109]));
// Stand-ins for the image build's precompressed copies; their content only tells them apart.
await writeFile(join(root, 'craft', 'wordcraft', 'wordcraft-web-0123456789abcdef_bg.wasm.br'), 'brotli copy');
await writeFile(join(root, 'craft', 'wordcraft', 'wordcraft-web-0123456789abcdef_bg.wasm.gz'), 'gzip copy');
process.env.UI_ROOT = root;
const { handler, uiFile, acceptedEncodings } = await import('../src/server.mjs');
const { manifest } = await import('../src/manifest.mjs');

const server = createServer(handler);
await new Promise((ok) => server.listen(0, ok));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => server.close());

test('serves the manifest the AddonService validates', async () => {
	const res = await fetch(`${base}/.well-known/oriso-addon.json`);
	assert.equal(res.status, 200);
	const body = await res.json();
	assert.equal(body.contract, 'oriso-addon/v1');
	assert.match(body.name, /^[a-z][a-z0-9-]{1,40}$/);
	assert.ok(body.ui.startsWith('/ui/'));
	assert.match(body.apps[0].icon, /^\/ui(\/[A-Za-z0-9._-]+)+\.svg$/);
	assert.ok(body.apps[0].description.de.length <= 200);
	assert.deepEqual(body, manifest);
});

test('offers the panel in case and group-chat slots', () => {
	assert.deepEqual(manifest.apps[0].slots, [
		'consultant.session',
		'consultant.session-menu',
		'consultant.chat',
		'consultant.chat-menu',
		'asker.session-menu'
	]);
});

/** A raw GET, so the client does not decode the body itself. */
async function rawGet(path, headers = {}) {
	const { request } = await import('node:http');
	return new Promise((ok, fail) => {
		const req = request({ host: '127.0.0.1', port: server.address().port, path, headers }, (res) => {
			const chunks = [];
			res.on('data', (c) => chunks.push(c));
			res.on('end', () => ok({ headers: res.headers, body: Buffer.concat(chunks) }));
		});
		req.on('error', fail);
		req.end();
	});
}

test('sends the precompressed wasm the client accepts, brotli first', async () => {
	const path = '/ui/craft/wordcraft/wordcraft-web-0123456789abcdef_bg.wasm';
	let res = await rawGet(path, { 'accept-encoding': 'gzip, deflate, br' });
	assert.equal(res.headers['content-encoding'], 'br');
	assert.equal(res.headers['content-type'], 'application/wasm');
	assert.equal(res.headers.vary, 'Accept-Encoding');
	assert.equal(res.body.toString(), 'brotli copy');
	res = await rawGet(path, { 'accept-encoding': 'gzip, br;q=0' });
	assert.equal(res.headers['content-encoding'], 'gzip');
	assert.equal(res.body.toString(), 'gzip copy');
	// Without Accept-Encoding (the AddonService does not forward it today) the plain file.
	res = await rawGet(path);
	assert.equal(res.headers['content-encoding'], undefined);
	assert.deepEqual([...res.body], [0, 97, 115, 109]);
	assert.deepEqual([...acceptedEncodings('br;q=0.5, gzip;q=0, identity')], ['br', 'identity']);
});

test('serves wasm as application/wasm, cached forever when hashed', async () => {
	const res = await fetch(`${base}/ui/craft/wordcraft/wordcraft-web-0123456789abcdef_bg.wasm`);
	assert.equal(res.status, 200);
	assert.equal(res.headers.get('content-type'), 'application/wasm');
	assert.match(res.headers.get('cache-control'), /immutable/);
});

test('revalidates the editor page and the entry module', async () => {
	for (const path of ['/ui/craft/wordcraft/index.html', '/ui/craft/wordcraft/', '/ui/entry.js']) {
		const res = await fetch(`${base}${path}`);
		assert.equal(res.status, 200, path);
		assert.equal(res.headers.get('cache-control'), 'no-cache', path);
	}
});

test('never serves files outside ui/', async () => {
	assert.equal(uiFile('/ui/../src/server.mjs'), null);
	assert.equal(uiFile('/ui/%2e%2e/src/server.mjs'), null);
	assert.equal(uiFile('/ui/%E0%A4%A'), null);
	for (const path of ['/ui/%2e%2e/package.json', '/ui/..%2fpackage.json']) {
		assert.equal((await fetch(`${base}${path}`)).status, 404, path);
	}
});

test('answers a malformed request target with 400 and keeps serving', async () => {
	const { request } = await import('node:http');
	const status = await new Promise((ok, fail) => {
		const req = request({ host: '127.0.0.1', port: server.address().port, path: '//[' }, (res) => ok(res.statusCode));
		req.on('error', fail);
		req.end();
	});
	assert.equal(status, 400);
	assert.equal((await fetch(`${base}/health`)).status, 200);
});

test('answers no request without a token and refuses writes to files', async () => {
	assert.equal((await fetch(`${base}/api/anything`)).status, 401);
	assert.equal((await fetch(`${base}/ui/entry.js`, { method: 'POST', body: 'x' })).status, 405);
});
