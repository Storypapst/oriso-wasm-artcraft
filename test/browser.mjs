// The panel in a page like ORISO's: files, header, views, theme, sizes. With the stand-in editors:
//   npm i --no-save playwright && npx playwright install chromium && node test/browser.mjs
// With CRAFT_DIR set (see live.mjs) the same steps run with the real editors.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { close, hidden, issuer, person, real, store, until } from './fixtures/stage.mjs';

const ok = (what) => console.log('ok -', what);
const docx = await readFile(new URL('../ui/blank/blank.docx', import.meta.url));
const body = real ? docx : Buffer.from('Hallo zusammen');
const view = (page) => page.evaluate(() => window.panelState().doc?.view);
const names = (page) => page.locator('.wac-file b').allTextContents();
const menu = async (page, name, item) => {
	await page.click(`.wac-file:has(b:text-is("${name}")) [aria-haspopup]`);
	await page.click(`.wac-menu [data-item=${item}]`);
};
const upload = (page, name, buffer = body) => page.setInputFiles('.wac input[type=file]', { name, mimeType: 'application/octet-stream', buffer });

try {
	const anna = await person('Anna', 1);
	const ben = await person('Ben', 1);

	// ---------- one store for all file types ----------
	assert.equal(await anna.locator('#slot').innerHTML(), '', 'without a document the header keeps the panel’s name');
	assert.equal(await anna.locator('.wac-tile').count(), 4);
	await anna.shot('files-empty');
	await upload(anna, 'Antrag.docx');
	await anna.editor();
	ok('an upload opens');
	await until('everyone sees it, with its version', async () => (await ben.locator('.wac-file small').textContent()).includes('ist drin') || (await ben.locator('.wac-file small').textContent()));

	// ---------- header: one row, in the host's own ----------
	assert.equal(await anna.locator('#slot .wac-head').count(), 1);
	const rows = await anna.evaluate(() => {
		const header = document.querySelector('.addonPanel__header').getBoundingClientRect();
		const main = document.querySelector('.wac-main').getBoundingClientRect();
		const parts = [...document.querySelectorAll('#slot .wac-head > *')].map((n) => n.getBoundingClientRect());
		return { gap: main.top - header.bottom, height: main.height, inside: parts.every((r) => r.top >= header.top && r.bottom <= header.bottom && r.right <= header.right) };
	});
	assert.ok(Math.abs(rows.gap) <= 1, `document starts below the header: ${rows.gap}`);
	assert.ok(rows.inside, 'all actions are inside the header row');
	assert.ok(rows.height > 800, `document uses the full height: ${rows.height}`);
	ok('the actions sit in the header row and the document fills the rest');

	// ---------- views per size ----------
	assert.equal(await view(anna), 'compact');
	assert.equal(await anna.locator('.wac-files').isVisible(), false);
	await anna.shot('panel-compact');
	await anna.click('[data-mode=wide]');
	await until('the larger size is classic, with the file list', async () => (await view(anna)) === 'classic' && (await anna.locator('.wac-files').isVisible()));
	assert.equal(await anna.locator('.wac > .wac-head').count(), 1, 'the larger window covers the header, so the row moves along');
	await anna.shot('wide-classic');
	await anna.keyboard.press('Escape');
	await until('back in the panel it is compact again', async () => (await view(anna)) === 'compact');
	await anna.click('[data-do=view]');
	await until('a person can show all menus', async () => (await view(anna)) === 'classic');
	await anna.shot('panel-classic');
	await anna.click('[data-do=view]');
	await until('and hide them', async () => (await view(anna)) === 'compact');

	// ---------- light and dark ----------
	if (real) await anna.evaluate(() => (window.state = null));
	const themes = () => anna.evaluate(() => document.querySelector('.wac iframe').contentWindow.state?.calls.filter(([c]) => c === 'view.interfaceTheme').map(([, p]) => p.value));
	await anna.evaluate(() => { document.documentElement.style.setProperty('--m3-surface', '#1b1b1c'); document.documentElement.style.setProperty('--m3-on-surface', '#e5e2e3'); return window.setProps({ scheme: 'dark' }); });
	if (!real) assert.deepEqual(await themes(), ['light', 'dark']);
	await new Promise((resolve) => setTimeout(resolve, 600));
	await anna.shot('panel-dark');
	await anna.evaluate(() => { document.documentElement.removeAttribute('style'); return window.setProps({ scheme: 'light' }); });
	ok('the document follows light and dark');

	// ---------- saving ----------
	await anna.click('[data-do=save]');
	await until('saving works at once, and for everyone', async () => (await ben.locator('.wac-file small').textContent()).length > 0 && (await anna.locator('.wac-saved').textContent()).includes('V2'));
	await anna.run('text.insert', { text: 'Neu', raw: true });
	await anna.evaluate(() => (window.panelState().craft.inputAt = Date.now()));
	await until('a change shows as not saved', async () => anna.locator('.wac-dot').isVisible());
	// Ctrl+S inside the editor is the same.
	await anna.locator('.wac iframe').contentFrame().locator(real ? 'canvas' : '#text').first().click();
	await anna.keyboard.press(real && process.platform === 'darwin' ? 'Meta+s' : 'Control+s');
	await until('Ctrl+S in the editor saves a version', async () => (await anna.locator('.wac-saved').textContent()).includes('V3'));

	// ---------- rename, versions, download, delete ----------
	await anna.click('[data-do=files]');
	await menu(anna, 'Antrag.docx', 'rename');
	await anna.keyboard.type('Antrag Wohngeld');
	await anna.keyboard.press('Enter');
	await until('a new name shows for everyone', async () => (await names(ben))[0] === 'Antrag Wohngeld.docx' || (await names(ben)));
	await menu(anna, 'Antrag Wohngeld.docx', 'history');
	assert.equal(await anna.locator('.wac-versions li').count(), 3);
	await anna.shot('versions');
	const [file] = await Promise.all([ben.waitForEvent('download'), menu(ben, 'Antrag Wohngeld.docx', 'download')]);
	assert.equal(file.suggestedFilename(), 'Antrag Wohngeld.docx');
	ok('others can download it');
	await upload(ben, 'Antrag Wohngeld.docx');
	await ben.editor();
	await until('the same name does not replace a file', async () => (await names(anna)).includes('Antrag Wohngeld 2.docx') || (await names(anna)));
	await ben.click('[data-do=files]');
	await menu(ben, 'Antrag Wohngeld.docx', 'remove');
	assert.equal((await names(ben)).length, 2, 'the first click only asks');
	await ben.click('.wac-menu [data-item=remove]');
	await until('deleting removes it for everyone and closes it', async () => (await anna.locator('.wac iframe').count()) === 0 && (await names(anna)).join() === 'Antrag Wohngeld 2.docx');

	// ---------- into the chat ----------
	await ben.evaluate(() => document.querySelector('.dragAndDropArea').addEventListener('drop', (e) => { e.preventDefault(); window.dropped = [e.dataTransfer.files[0].name, e.dataTransfer.files[0].size]; }));
	await menu(ben, 'Antrag Wohngeld 2.docx', 'chat');
	await until('a file goes into the chat’s message field', async () => (await ben.evaluate(() => window.dropped?.[0] === 'Antrag Wohngeld 2.docx' && window.dropped[1] > 0)));

	// ---------- new files ----------
	await anna.click('.wac-tile[data-editor=gridcraft]');
	await anna.editor();
	await until('a new file is there for everyone at once', async () => (await names(ben)).includes('Tabelle.xlsx'));
	await anna.click('[data-do=files]');
	await anna.click('.wac-file:has(b:text-is("Antrag Wohngeld 2.docx")) .wac-file-open');
	await anna.editor();
	await until('an untouched new file does not stay', async () => (await names(ben)).join() === 'Antrag Wohngeld 2.docx' || (await names(ben)));
	await until('both see who else is in the document', async () => (await anna.locator('.wac-person').count()) === 1 && (await ben.locator('.wac-person').count()) === 1);

	// ---------- joining later ----------
	hidden.add('Carla');
	const carla = await person('Carla', 1);
	hidden.clear();
	ok('a third person opens the chat');
	await until('and sees the files', async () => (await names(carla)).length === 1 || (await names(carla)));
	await carla.evaluate(() => window.setProps({ sessionId: 2 }));
	await until('another case has its own files', async () => (await carla.locator('.wac-empty').count()) === 1 && (await names(carla)).length === 0);
	await carla.evaluate(() => window.setProps({ sessionId: 1 }));

	// Switching to another case while a save is on its way must not take the document along.
	await carla.click('.wac-file-open');
	await carla.editor();
	const versions = () => store.state('1:session:1').files[0].versions.length;
	const count = versions();
	await carla.evaluate(() => {
		const { craft } = window.panelState();
		const bytes = craft.bytes.bind(craft);
		craft.bytes = async () => (await new Promise((resolve) => setTimeout(resolve, 400)), bytes());
		document.querySelector('[data-do=save]').click();
		return window.setProps({ sessionId: 2 });
	});
	await until('a save that is on its way stays in its own case', async () => versions() === count + 1 || [versions(), count]);
	assert.equal(store.state('1:session:2').files.length, 0);

	// Whoever leaves last leaves a version.
	const dora = await person('Dora', 3);
	await upload(dora, 'Brief.docx');
	await dora.editor();
	await dora.run('text.insert', { text: 'Noch etwas', raw: true });
	await dora.evaluate(() => (window.panelState().craft.inputAt = Date.now()));
	await until('typing is noticed', async () => dora.locator('.wac-dot').isVisible());
	await dora.evaluate(() => window.setProps({ sessionId: 4 }));
	await until('leaving a changed document keeps it as a version', async () => store.state('1:session:3').files[0].versions.length === 2);

	// ---------- settings of the Träger ----------
	issuer.settings = { panelView: 'classic', largeView: 'compact', largeFiles: false };
	issuer.service.settings.clear();
	const doris = await person('Doris', 1);
	await doris.click('.wac-file-open');
	await doris.editor();
	assert.equal(await view(doris), 'classic');
	await doris.click('[data-mode=full]');
	await until('the Träger sets the views for everyone', async () => (await view(doris)) === 'compact' && !(await doris.locator('.wac-files').isVisible()));

	// ---------- phone and a host without room access ----------
	const phone = await person('Emil', 1, { viewport: { width: 390, height: 800 } });
	assert.equal(await phone.locator('.wac-device').isVisible(), true);
	assert.equal(await phone.locator('.wac-tile').count(), 1);
	await until('on a phone the files are there to download', async () => (await phone.locator('.wac-file').count()) === 1);
	await phone.shot('phone');
	const alone = await person('Fritz', 9, { query: '&room=none' });
	await upload(alone, 'Notiz.docx');
	await alone.editor();
	assert.match(await alone.locator('.wac-note').textContent(), /Kein gemeinsamer Speicher/);
	ok('without room access it says that nothing is shared');
	for (const page of [anna, ben, carla, phone, alone]) assert.deepEqual(page.errors, []);
} finally {
	await close();
}
