import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { handler, useApi } from '../src/server.mjs';
import { AddonService, contextOf, isClient } from '../src/auth.mjs';
import { cleanSettings } from '../src/settings.mjs';
import { LIMITS, Store } from '../src/store.mjs';
import { Issuer } from './fixtures/issuer.mjs';

const issuer = new Issuer();
const store = new Store();
useApi(store, issuer.service);
const server = createServer(handler);
await new Promise((ok) => server.listen(0, ok));
test.after(() => (server.close(), server.closeAllConnections()));
const base = `http://127.0.0.1:${server.address().port}`;

const call = (method, path, who, body) =>
	fetch(`${base}${path}`, {
		method,
		headers: who ? { Authorization: `Bearer ${typeof who === 'string' ? who : issuer.token(who)}` } : {},
		body: body && JSON.stringify(body)
	});
const b64 = (text) => Buffer.from(text).toString('base64');
const FILE = 'file-0001';

test('takes only tokens signed for this add-on', async () => {
	assert.equal((await call('GET', '/api/state')).status, 401);
	const now = Math.floor(Date.now() / 1000);
	for (const bad of [{ aud: ['calendar'] }, { iss: 'someone' }, { exp: now - 600 }]) {
		assert.equal((await call('GET', '/api/state', { session: 1, ...bad })).status, 401, JSON.stringify(bad));
	}
	const [head, , signature] = issuer.token({ session: 1 }).split('.');
	const forged = `${head}.${issuer.token({ session: 2 }).split('.')[1]}.${signature}`;
	assert.equal((await call('GET', '/api/state', forged)).status, 401);
	const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${head}.`;
	assert.equal((await call('GET', '/api/state', none)).status, 401);
	assert.equal((await call('GET', '/api/state', {})).status, 403, 'no conversation in the token');
	assert.equal((await call('GET', '/api/state', { session: 1 })).status, 200);
});

test('keeps conversations apart: case, chat of the same number, other Träger', async () => {
	const anna = { session: 10 };
	assert.equal((await call('PUT', `/api/files/${FILE}`, anna, { meta: 'sealed' })).status, 200);
	const saved = await (await call('POST', `/api/files/${FILE}/versions`, anna, { meta: 'v', data: b64('secret') })).json();
	assert.equal(saved.n, 1);
	for (const other of [{ session: 11 }, { chat: 10 }, { session: 10, tenantId: 2 }]) {
		assert.deepEqual((await (await call('GET', '/api/state', other)).json()).files, []);
		assert.equal((await call('GET', `/api/files/${FILE}/versions/1`, other)).status, 404);
		assert.equal((await call('GET', `/api/files/${FILE}/log`, other)).status, 404);
		assert.equal((await call('POST', `/api/files/${FILE}/log`, other, { data: b64('x') })).status, 404);
		await call('DELETE', `/api/files/${FILE}`, other);
	}
	const back = await call('GET', `/api/files/${FILE}/versions/1`, { ...anna, user: 'ben' });
	assert.equal(await back.text(), 'secret');
	assert.equal(contextOf({ tenantId: 1, sub: 'a', sessionId: 3 }), '1:session:3');
});

test('clients need the Träger’s setting, in cases and group chats', async () => {
	const own = new Issuer();
	useApi(store, own.service);
	const get = (claims) => call('GET', '/api/state', own.token(claims));
	assert.equal((await get({ session: 1, roles: ['user'] })).status, 200);
	own.settings = { clientAccess: false };
	for (const where of [{ session: 1 }, { chat: 1 }]) {
		assert.equal((await get({ ...where, roles: ['user'], tenantId: 7 })).status, 403);
		assert.equal((await get({ ...where, roles: ['consultant'], tenantId: 7 })).status, 200);
	}
	useApi(store, issuer.service);
	assert.equal(isClient({ roles: ['not-a-consultant'] }), true);
	assert.equal(isClient({}), true);
	// Unreadable settings never open the files to clients.
	const down = new AddonService('http://x', async () => new Response('', { status: 503 }));
	assert.equal((await down.settingsFor({ tenantId: 1 }, 't')).clientAccess, false);
	assert.deepEqual(cleanSettings({ panelView: 'evil', largeFiles: 'yes' }), cleanSettings({}));
});

test('old settings are not trusted for long', async (t) => {
	t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
	let status = 200;
	const service = new AddonService('http://x', async () => Response.json({ panelView: 'classic' }, { status }));
	const read = () => service.settingsFor({ tenantId: 1 }, 't');
	assert.equal((await read()).clientAccess, true);
	status = 503;
	t.mock.timers.tick(2 * 60_000);
	assert.equal((await read()).clientAccess, true, 'a short outage changes nothing');
	t.mock.timers.tick(4 * 60_000);
	assert.deepEqual({ ...(await read()) }, { ...cleanSettings({ panelView: 'classic' }), clientAccess: false });
	status = 403;
	assert.equal((await read()).clientAccess, false);
});

test('only one first key wins', async () => {
	const who = { session: 20 };
	assert.equal((await call('POST', '/api/keys', who, { ref: '$one', first: true })).status, 200);
	const second = await call('POST', '/api/keys', who, { ref: '$two', first: true });
	assert.equal(second.status, 409);
	assert.deepEqual((await second.json()).keys, ['$one']);
	assert.equal((await call('POST', '/api/keys', who, { ref: 'https://evil' })).status, 400);
	await call('POST', '/api/keys/ask', who);
	assert.equal((await (await call('GET', '/api/state', who)).json()).keyAsk, true);
	await call('POST', '/api/keys', who, { ref: '$three' });
	assert.equal((await (await call('GET', '/api/state', who)).json()).keyAsk, false);
});

test('numbers entries, wakes waiting polls and drops what a snapshot contains', async () => {
	const who = { session: 30 };
	await call('PUT', `/api/files/${FILE}`, who, { meta: 'm' });
	const add = async (data, more) => (await call('POST', `/api/files/${FILE}/log`, who, { data: b64(data), ...more })).json();
	const first = (await add('snap', { snap: 0, empty: true })).seq;
	assert.equal((await add('again', { snap: 0, empty: true })).error, 'document is open already');
	const { rev } = await (await call('GET', '/api/state', who)).json();
	const started = Date.now();
	const waiting = call('GET', `/api/poll?rev=${rev}&file=${FILE}&since=${first}&wait=5000`, who).then((r) => r.json());
	await new Promise((resolve) => setTimeout(resolve, 100));
	const edit = (await add('edit')).seq;
	const answer = await waiting;
	assert.ok(Date.now() - started < 2_000);
	assert.deepEqual(answer.entries.map((e) => [e.seq, Buffer.from(e.data, 'base64').toString()]), [[edit, 'edit']]);
	const late = (await add('late')).seq;
	const snap = (await add('snap2', { snap: edit })).seq;
	const log = await (await call('GET', `/api/files/${FILE}/log`, who)).json();
	assert.deepEqual(log.entries.map((e) => e.seq), [late, snap], 'an edit the snapshot does not know stays');
});

test('limits sizes', () => {
	const ctx = 'limits';
	store.putFile(ctx, FILE, 'm');
	assert.throws(() => store.addVersion(ctx, FILE, 'm', Buffer.alloc(LIMITS.blob + 1)), { status: 413 });
	assert.throws(() => store.putFile(ctx, '../etc', 'm'), { status: 400 });
	const big = Buffer.alloc(LIMITS.entry);
	for (let i = 0; i < 3; i++) store.addEntry(ctx, FILE, big, { snap: 0 });
	const { seq } = store.entries(ctx, FILE).at(-1);
	assert.throws(() => store.addEntry(ctx, FILE, big, { snap: 0 }), { status: 507 });
	assert.equal(store.entries(ctx, FILE).length, 3, 'a refused entry leaves the log as it was');
	store.addEntry(ctx, FILE, big, { snap: seq });
	assert.equal(store.entries(ctx, FILE).length, 1);
	for (let i = 0; i < LIMITS.versions + 5; i++) store.addVersion(ctx, FILE, 'm', Buffer.from('x'));
	const { versions } = store.state(ctx).files[0];
	assert.equal(versions.length, LIMITS.versions);
	assert.equal(versions[0].n, LIMITS.versions + 5);
});

test('hands the pen over, and not to strangers', () => {
	const ctx = 'pen';
	store.putFile(ctx, FILE, 'm');
	store.setPresence(ctx, 'client-a', 'anna', 'p');
	store.setPresence(ctx, 'client-b', 'ben', 'p');
	assert.throws(() => store.setPresence(ctx, 'client-a', 'ben', 'p'), { status: 403 });
	assert.throws(() => store.pen(ctx, FILE, 'client-a', 'ben', 'take'), { status: 403 });
	assert.equal(store.pen(ctx, FILE, 'client-a', 'anna', 'take').client, 'client-a');
	assert.equal(store.pen(ctx, FILE, 'client-b', 'ben', 'take').client, 'client-a');
	store.pen(ctx, FILE, 'client-b', 'ben', 'want');
	assert.equal(store.pen(ctx, FILE, 'client-a', 'anna', 'release').client, 'client-b');
	store.setPresence(ctx, 'client-b', 'ben', null);
	assert.equal(store.pen(ctx, FILE, 'client-a', 'anna', 'take').client, 'client-a');
});

test('a deleted case takes its files along; only the AddonService can say so', async () => {
	const who = { session: 40 };
	await call('PUT', `/api/files/${FILE}`, who, { meta: 'm' });
	await call('POST', `/api/files/${FILE}/versions`, who, { meta: 'v', data: b64('x') });
	const event = { type: 'session.deleted', sessionId: 40 };
	assert.equal((await call('POST', '/events', who, event)).status, 403);
	assert.equal((await call('POST', '/events', { roles: ['addon-service'], tenantId: 2 }, event)).status, 200);
	assert.equal(store.state('1:session:40').files.length, 1, 'another Träger’s case 40 is not this one');
	assert.equal((await call('POST', '/events', { roles: ['addon-service'] }, event)).status, 200);
	assert.equal(store.state('1:session:40').files.length, 0);
	assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM version WHERE ctx = '1:session:40'").get().n, 0);
});
