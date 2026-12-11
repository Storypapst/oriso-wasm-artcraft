// Two people in one document, with the real editors and the real server. Needs the editors:
//   sh scripts/fetch-craft.sh /tmp/craft wordcraft=latest gridcraft=latest pdfcraft=latest
//   CRAFT_DIR=/tmp/craft node test/live.mjs [wordcraft|gridcraft|pdfcraft]
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdtemp, symlink, readdir, copyFile, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Issuer } from './fixtures/issuer.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = await mkdtemp(join(tmpdir(), 'wac-live-'));
for (const name of await readdir(join(here, '..', 'ui'))) if (name !== 'craft') await cp(join(here, '..', 'ui', name), join(root, name), { recursive: true });
await symlink(process.env.CRAFT_DIR, join(root, 'craft'));
await copyFile(join(here, 'fixtures', 'people.html'), join(root, 'people.html'));
process.env.UI_ROOT = root;
const { handler, useApi } = await import('../src/server.mjs');
const { Store } = await import('../src/store.mjs');
const issuer = new Issuer();
useApi(new Store(), issuer.service);
const secrets = new Map();
const server = createServer((req, res) => {
	const url = new URL(req.url, 'http://x');
	if (url.pathname === '/token') return res.end(issuer.token(Object.fromEntries(url.searchParams)));
	if (url.pathname === '/matrix' && req.method === 'POST') {
		const ref = `$event-${secrets.size + 1}`;
		secrets.set(ref, url.searchParams.get('secret'));
		return res.end(ref);
	}
	if (url.pathname === '/matrix') return res.end(secrets.get(url.searchParams.get('ref')) ?? '');
	return handler(req, res);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}`;
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH ? join(process.env.PLAYWRIGHT_PATH, 'playwright') : 'playwright');
// Each person gets a browser of their own: one GPU process does not feed two editors.
const browsers = [];
const launch = async () => {
	const browser = await chromium.launch({ channel: 'chromium', args: process.platform === 'darwin' ? ['--use-angle=metal'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
	browsers.push(browser);
	return browser;
};
const shots = process.env.SHOTS;

const person = async (user, sessionId) => {
	const page = await (await (await launch()).newContext({ viewport: { width: 1400, height: 900 } })).newPage();
	page.on('pageerror', (e) => console.log(`[${user}] pageerror`, e.message));
	page.on('console', (m) => /wasm-artcraft/.test(m.text()) && console.log(`[${user}]`, m.text().slice(0, 240)));
	await page.goto(`${base}/ui/people.html?user=${user}&session=${sessionId}`);
	await page.waitForFunction(() => window.mounted);
	page.run = (command, params) => page.evaluate(([c, p]) => {
		const f = document.querySelector('.wac iframe');
		const app = f.src.match(/craft\/(\w+)/)[1];
		return f.contentWindow[app].execute(c, p);
	}, [command, params ?? {}]);
	page.editor = () => page.waitForFunction(() => window.panelState?.().live === true, null, { timeout: 40_000 }).catch(async (e) => { await page.screenshot({ path: join(shots ?? tmpdir(), `stuck-${user}.png`) }); throw new Error(`${user}: editor did not open`); });
	page.shot = (name) => shots && page.screenshot({ path: join(shots, `${name}-${user}.png`) });
	return page;
};
const until = async (what, check, ms = 12_000) => {
	const end = Date.now() + ms;
	let last;
	while (Date.now() < end) {
		last = await check().catch((e) => e.message);
		if (last === true) return console.log(`ok - ${what}`);
		await new Promise((r) => setTimeout(r, 200));
	}
	assert.fail(`${what}: ${JSON.stringify(last)}`);
};
const only = process.argv[2];
const scenes = {
	async wordcraft() {
		const [a, b] = [await person('Anna', 1), await person('Ben', 1)];
		await a.click('.wac-tile[data-editor=wordcraft]');
		await a.editor();
		const text = async (p) => (await p.run('document.text')).text;
		await a.run('text.insert', { text: 'Grüße an alle', raw: true });
		await until('the new document shows up for Ben', async () => (await b.locator('.wac-file').count()) === 1);
		await b.click('.wac-file .wac-file-open');
		await b.editor();
		await until('Ben sees the text', async () => (await text(b)) === 'Grüße an alle' || (await text(b)));
		await b.run('caret.docEnd'); await b.run('text.newParagraph'); await b.run('text.insert', { text: 'Zeile von Ben', raw: true });
		await until('Anna sees Ben’s line', async () => (await text(a)) === 'Grüße an alle\nZeile von Ben' || (await text(a)));
		// Both at once, in different places, with real keys.
		const spot = async (p, i, off) => p.run('caret.set', { pos: { story: 'body', path: [i], off } });
		const canvas = async (p) => { const box = await p.locator('.wac iframe').boundingBox(); await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2); };
		await canvas(a); await canvas(b); await a.shot('word0'); await b.shot('word0');
		await spot(a, 0, 15); await spot(b, 1, 13);
		await Promise.all([a.keyboard.type(' mit Kaffee und Kuchen', { delay: 90 }), b.keyboard.type(' und noch etwas mehr', { delay: 100 })]);
		const want = 'Grüße an alle mit Kaffee und Kuchen\nZeile von Ben und noch etwas mehr';
		await until('both keep every letter typed at the same time', async () => ((await text(a)) === want && (await text(b)) === want) || [await text(a), await text(b)]);
		// The same, long and fast, in one paragraph: the hardest case for the caret.
		for (let round = 0; round < 3; round++) {
			const [x, y] = ['abcdefghijklmnopqrstuvwxyz'.repeat(2), '0123456789'.repeat(5)];
			const was = await text(a);
			await spot(a, 0, 0); await spot(b, 0, new TextEncoder().encode(was.split('\n')[0]).length);
			await Promise.all([a.keyboard.type(x, { delay: 45 }), b.keyboard.type(y, { delay: 60 })]);
			const now = was.replace(/^.*/, (line) => x + line + y);
			await until(`fast typing in one line stays in order (${round + 1})`, async () => ((await text(a)).toLowerCase() === now.toLowerCase() && (await text(b)).toLowerCase() === now.toLowerCase()) || [now, await text(a), await text(b)]);
			await a.run('select.range', { anchor: { story: 'body', path: [0], off: 0 }, focus: { story: 'body', path: [0], off: new TextEncoder().encode(now.split('\n')[0]).length } });
			await a.run('text.insert', { text: was.split('\n')[0], raw: true });
			await until('the line is back', async () => (await text(b)) === was || (await text(b)));
		}
		await a.run('select.range', { anchor: { story: 'body', path: [0], off: 0 }, focus: { story: 'body', path: [0], off: 7 } }); await a.run('format.bold');
		await until('bold text reaches Ben', async () => JSON.stringify((await b.run('document.paragraph', { path: [0] })).paragraph.runs).includes('"bold":true'));
		await b.run('caret.docEnd'); await b.run('insert.table', { rows: 2, cols: 2 });
		await until('a table reaches Anna', async () => (await a.run('document.inspect', { text: true })).blocks.some((x) => x.type === 'table'));
		await a.shot('word'); await b.shot('word');
		await a.click('[data-do=save]');
		await until('the saved version shows for both', async () => (await b.locator('.wac-saved').textContent()).includes('1'));
		// Someone else's case stays closed.
		const c = await person('Carla', 2);
		assert.equal(await c.locator('.wac-file').count(), 0);
		await a.reload(); await a.waitForFunction(() => window.mounted);
		await a.click('.wac-file .wac-file-open'); await a.editor();
		await until('after a reload everything is still there', async () => (await text(a)).startsWith('Grüße an alle mit Kaffee') || (await text(a)));
		for (const p of [a, b, c]) await p.context().close();
	},
	async gridcraft() {
		const [a, b] = [await person('Anna', 3), await person('Ben', 3)];
		await a.click('.wac-tile[data-editor=gridcraft]'); await a.editor();
		const cells = async (p, range) => (await p.run('sheet.read', { range })).values;
		await a.run('cell.set', { cell: 'A1', input: 'Miete' }); await a.run('cell.set', { cell: 'B1', input: '700' });
		await until('the new sheet shows up for Ben', async () => (await b.locator('.wac-file').count()) === 1);
		await b.click('.wac-file .wac-file-open'); await b.editor();
		await until('Ben sees the cells', async () => (await cells(b, 'A1:B1'))[0][1] === 700 || (await cells(b, 'A1:B1')));
		await Promise.all([a.run('cell.set', { cell: 'A2', input: 'Strom' }), b.run('cell.set', { cell: 'B2', input: '80' }), b.run('cell.set', { cell: 'B3', input: '=B1+B2' })]);
		const want = JSON.stringify([['Miete', 700], ['Strom', 80], [null, 780]]);
		await until('edits made at the same time are in both', async () => (JSON.stringify(await cells(a, 'A1:B3')) === want && JSON.stringify(await cells(b, 'A1:B3')) === want) || [await cells(a, 'A1:B3'), await cells(b, 'A1:B3')]);
		for (let i = 0; i < 5; i++) await Promise.all([a.run('cell.set', { cell: 'C1', input: `a${i}` }), b.run('cell.set', { cell: 'C1', input: `b${i}` })]);
		await until('the same cell ends up equal', async () => { await new Promise((r) => setTimeout(r, 1500)); const [x, y] = [await cells(a, 'C1'), await cells(b, 'C1')]; return JSON.stringify(x) === JSON.stringify(y) || [x, y]; });
		await a.run('selection.set', { range: 'A1:B1' }); await a.run('home.bold');
		await a.run('selection.set', { range: 'D9' });
		await b.run('home.insertRows').catch((e) => console.log('insertRows', e.message));
		await a.shot('grid'); await b.shot('grid');
		for (const p of [a, b]) await p.context().close();
	},
	async pdfcraft() {
		const [a, b] = [await person('Anna', 4), await person('Ben', 4)];
		await a.click('.wac-tile[data-editor=pdfcraft]'); await a.editor();
		const go = (p, c) => p.evaluate((c) => window.panelState().craft.run(c), c);
		await go(a, 'page.insert_blank');
		await until('the new PDF shows up for Ben', async () => (await b.locator('.wac-file').count()) === 1, 25_000);
		await b.click('.wac-file .wac-file-open'); await b.editor();
		await until('Ben watches while Anna writes', async () => b.locator('.wac-pen').isVisible());
		await b.shot('pdf-watch');
		await b.click('.wac-pen button');
		await until('Ben gets the pen', async () => (await a.locator('.wac-pen').isVisible()) && !(await b.locator('.wac-pen').isVisible()), 20_000);
		await a.shot('pdf'); await b.shot('pdf');
		for (const p of [a, b]) await p.context().close();
	}
};
try {
	for (const [name, scene] of Object.entries(scenes)) if (!only || only === name) { console.log(`# ${name}`); await scene(); }
} finally {
	await Promise.all(browsers.map((browser) => browser.close()));
	server.close();
	server.closeAllConnections();
}
