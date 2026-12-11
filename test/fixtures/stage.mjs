// Several people, each with a browser and an ORISO page of their own (people.html), around the
// real server. With CRAFT_DIR the real editors run, else the stand-in (stub-editor.html).
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, symlink, copyFile, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { Issuer } from './issuer.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const ui = join(here, '..', '..', 'ui');
export const real = Boolean(process.env.CRAFT_DIR);
export const shots = process.env.SHOTS;

const root = await mkdtemp(join(tmpdir(), 'wac-test-'));
await cp(ui, root, { recursive: true, filter: (path) => path !== join(ui, 'craft') });
await copyFile(join(here, 'people.html'), join(root, 'people.html'));
if (real) await symlink(process.env.CRAFT_DIR, join(root, 'craft'));
else {
	for (const app of ['wordcraft', 'gridcraft', 'pdfcraft']) {
		await mkdir(join(root, 'craft', app), { recursive: true });
		await copyFile(join(here, 'stub-editor.html'), join(root, 'craft', app, 'index.html'));
	}
}
process.env.UI_ROOT = root;
const { handler, useApi } = await import('../../src/server.mjs');
const { Store } = await import('../../src/store.mjs');
export const issuer = new Issuer();
export const store = new Store();
useApi(store, issuer.service);

// The host's secret channel: what Matrix does in ORISO.
const secrets = new Map();
export const hidden = new Set(); // people who cannot read events sent before they joined
const server = createServer((req, res) => {
	const url = new URL(req.url, 'http://x');
	const q = url.searchParams;
	if (url.pathname === '/token') return res.end(issuer.token(Object.fromEntries(q)));
	if (url.pathname === '/matrix' && req.method === 'POST') {
		const ref = `$event-${secrets.size + 1}`;
		secrets.set(ref, { secret: q.get('secret'), hiddenFrom: new Set(hidden) });
		return res.end(ref);
	}
	if (url.pathname === '/matrix') {
		const event = secrets.get(q.get('ref'));
		return res.end(event && !event.hiddenFrom.has(q.get('user')) ? event.secret : '');
	}
	return handler(req, res);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
export const base = `http://127.0.0.1:${server.address().port}`;

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH ? join(process.env.PLAYWRIGHT_PATH, 'playwright') : 'playwright');
const browsers = [];
// Each person gets a browser of their own: one GPU process does not feed two editors.
const launch = async () => {
	const gpu = process.platform === 'darwin' ? ['--use-angle=metal'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
	const browser = await chromium.launch(real ? { channel: 'chromium', args: gpu } : {});
	browsers.push(browser);
	return browser;
};

export async function person(user, sessionId, { viewport = { width: 1400, height: 900 }, query = '', ...context } = {}) {
	const page = await (await (await launch()).newContext({ viewport, ...context })).newPage();
	page.errors = [];
	page.on('pageerror', (e) => page.errors.push(e.message) && console.log(`[${user}] pageerror`, e.message));
	page.on('console', (m) => /wasm-artcraft/.test(m.text()) && console.log(`[${user}]`, m.text().slice(0, 240)));
	await page.goto(`${base}/ui/people.html?user=${user}&session=${sessionId}${query}`);
	await page.waitForFunction(() => window.mounted);
	// In turn with the live steps, which rely on nobody else driving the editor meanwhile.
	page.run = (command, params) => page.evaluate(([c, p]) => { const { craft, doc: { live } } = window.panelState(); return live ? live.exclusive(() => craft.run(c, p)) : craft.run(c, p); }, [command, params ?? {}]);
	page.editor = async () => {
		try {
			await page.waitForFunction(() => window.panelState?.().live === true, null, { timeout: 40_000 });
		} catch {
			await page.shot('stuck');
			throw new Error(`${user}: editor did not open`);
		}
	};
	page.shot = (name) => shots && page.screenshot({ path: join(shots, `${name}-${user}.png`) });
	return page;
}

/** Waits until `check` answers true; on timeout the last other answer is in the message. */
export async function until(what, check, ms = 12_000) {
	const end = Date.now() + ms;
	let last;
	while (Date.now() < end) {
		last = await check().catch((e) => e.message);
		if (last === true) return console.log('ok -', what);
		await new Promise((resolve) => setTimeout(resolve, 150));
	}
	assert.fail(`${what}: ${JSON.stringify(last)}`);
}

export async function close() {
	await Promise.all(browsers.map((browser) => browser.close()));
	server.close();
	server.closeAllConnections();
}
