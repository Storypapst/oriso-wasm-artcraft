import { ApiError, contextOf, isClient } from './auth.mjs';
import { LIMITS } from './store.mjs';

const MAX_BODY = Math.ceil((Math.max(LIMITS.blob, LIMITS.entry) * 4) / 3) + 64 * 1024;
const MAX_WAIT_MS = 20_000;

async function json(req) {
	const chunks = [];
	let size = 0;
	for await (const chunk of req) {
		size += chunk.length;
		if (size > MAX_BODY) throw new ApiError(413, 'too large');
		chunks.push(chunk);
	}
	try {
		const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
		if (value && typeof value === 'object') return value;
	} catch {
		// Answered below.
	}
	throw new ApiError(400, 'bad json');
}

const bytes = (value) => (typeof value === 'string' ? Buffer.from(value, 'base64') : Buffer.alloc(0));
const bearer = (req) => /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];

/** Requests of the panels, forwarded by the AddonService with its token: /api/**, and /events. */
export function createApi(store, service) {
	const routes = [
		['GET', /^\/state$/, ({ ctx, settings, claims }) => ({ ...store.state(ctx), settings, user: claims.sub })],
		[
			'GET',
			/^\/poll$/,
			({ ctx, query, signal }) =>
				store.poll(ctx, {
					since: Number(query.get('since')) || 0,
					rev: Number(query.get('rev')) || 0,
					file: query.get('file') || null,
					wait: Math.min(Math.max(Number(query.get('wait')) || 0, 0), MAX_WAIT_MS),
					signal
				})
		],
		['POST', /^\/keys$/, async ({ ctx, req }) => { const { ref, first } = await json(req); store.addKey(ctx, ref, Boolean(first)); return {}; }],
		['POST', /^\/keys\/ask$/, ({ ctx }) => { store.askKey(ctx); return {}; }],
		['PUT', /^\/files\/([\w-]+)$/, async ({ ctx, req, args }) => { store.putFile(ctx, args[0], (await json(req)).meta); return {}; }],
		['DELETE', /^\/files\/([\w-]+)$/, ({ ctx, args }) => { store.deleteFile(ctx, args[0]); return {}; }],
		['POST', /^\/files\/([\w-]+)\/versions$/, async ({ ctx, req, args }) => { const { meta, data } = await json(req); return { n: store.addVersion(ctx, args[0], meta, bytes(data)) }; }],
		['GET', /^\/files\/([\w-]+)\/versions\/(\d+)$/, ({ ctx, args }) => store.version(ctx, args[0], Number(args[1]))],
		['GET', /^\/files\/([\w-]+)\/log$/, ({ ctx, args }) => { store.needFile(ctx, args[0]); return { entries: store.entries(ctx, args[0]) }; }],
		['POST', /^\/files\/([\w-]+)\/log$/, async ({ ctx, req, args }) => { const { data, snap, empty } = await json(req); return { seq: store.addEntry(ctx, args[0], bytes(data), { snap: snap ?? null, empty: Boolean(empty) }) }; }],
		['POST', /^\/files\/([\w-]+)\/pen$/, async ({ ctx, req, args, claims }) => { const { client, action } = await json(req); return store.pen(ctx, args[0], client, claims.sub, action); }],
		['POST', /^\/presence$/, async ({ ctx, req, claims }) => { const { client, data } = await json(req); store.setPresence(ctx, client, claims.sub, data ?? null); return {}; }]
	];

	const answer = (res, status, body) => {
		const binary = Buffer.isBuffer(body);
		res.writeHead(status, {
			'Content-Type': binary ? 'application/octet-stream' : 'application/json',
			'Cache-Control': 'no-store',
			'X-Content-Type-Options': 'nosniff'
		});
		res.end(binary ? body : JSON.stringify(body));
	};

	return async function api(req, res, url) {
		try {
			const token = bearer(req);
			const claims = await service.claims(token);
			if (url.pathname === '/events') {
				if (req.method !== 'POST' || !(claims.roles ?? []).includes('addon-service')) throw new ApiError(403, 'not allowed');
				const event = await json(req);
				if (event.type === 'session.deleted' && event.sessionId != null && claims.tenantId != null) {
					store.purge(`${claims.tenantId}:session:${event.sessionId}`);
				}
				return answer(res, 200, {});
			}
			const ctx = contextOf(claims);
			const settings = await service.settingsFor(claims, token);
			if (isClient(claims) && !settings.clientAccess) throw new ApiError(403, 'clients have no access');
			const path = url.pathname.slice('/api'.length);
			for (const [method, pattern, run] of routes) {
				const match = method === req.method && pattern.exec(path);
				if (!match) continue;
				const gone = new AbortController();
				res.on('close', () => gone.abort());
				return answer(res, 200, await run({ ctx, claims, settings, req, query: url.searchParams, args: match.slice(1), signal: gone.signal }));
			}
			throw new ApiError(404, 'not found');
		} catch (error) {
			if (res.headersSent) return res.end();
			if (!(error instanceof ApiError)) console.error('api error:', error.message);
			answer(res, error.status ?? 500, { error: error instanceof ApiError ? error.message : 'internal error', ...error.body });
		}
	};
}
