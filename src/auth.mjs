import { createPublicKey, verify } from 'node:crypto';
import { NAME } from './manifest.mjs';
import { cleanSettings } from './settings.mjs';

const ISSUER = process.env.ADDON_TOKEN_ISSUER ?? 'oriso-addonservice';
const CLOCK_SKEW_S = 30;
/** How long settings are still trusted while the AddonService does not answer. */
const STALE_MS = 5 * 60_000;

export class ApiError extends Error {
	constructor(status, message, body) {
		super(message);
		this.status = status;
		this.body = body;
	}
}

const part = (text) => JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));

/** Checks the RS256 token the AddonService issues for this add-on; returns its claims. */
export function verifyToken(token, keys, now = Date.now()) {
	const [head, body, signature, rest] = String(token ?? '').split('.');
	if (!head || !body || !signature || rest !== undefined) throw new ApiError(401, 'no token');
	let header;
	let claims;
	try {
		header = part(head);
		claims = part(body);
	} catch {
		throw new ApiError(401, 'bad token');
	}
	const jwk = header.alg === 'RS256' && keys.find((key) => key.kid === header.kid);
	if (!jwk) throw new ApiError(401, 'unknown key');
	const key = createPublicKey({ key: jwk, format: 'jwk' });
	if (!verify('RSA-SHA256', Buffer.from(`${head}.${body}`), key, Buffer.from(signature, 'base64url'))) {
		throw new ApiError(401, 'bad signature');
	}
	const seconds = now / 1000;
	if (claims.iss !== ISSUER || ![claims.aud].flat().includes(NAME)) throw new ApiError(401, 'token for someone else');
	if (!(claims.exp > seconds - CLOCK_SKEW_S)) throw new ApiError(401, 'token expired');
	return claims;
}

/**
 * The conversation a token is for, as the key of everything stored. It comes only from the
 * signed claims, so no request can name another case, chat or Träger.
 */
export function contextOf(claims) {
	const tenant = claims.tenantId;
	if (tenant == null || !claims.sub) throw new ApiError(403, 'no user');
	if (claims.chatId != null) return `${tenant}:chat:${claims.chatId}`;
	if (claims.sessionId != null) return `${tenant}:session:${claims.sessionId}`;
	throw new ApiError(403, 'no conversation');
}

/** The Keycloak realm role every counsellor has, as the AddonService passes it on. */
const COUNSELLOR = 'consultant';

/** Anyone who is not a counsellor, in a case as well as in a group chat. */
export const isClient = (claims) => !(claims.roles ?? []).includes(COUNSELLOR);

/** Talks to the AddonService: its public keys and the settings of a Träger/agency. */
export class AddonService {
	constructor(base = process.env.ADDON_SERVICE_URL ?? 'http://addonservice.caritas:8090/addons', fetcher = fetch) {
		this.base = base.replace(/\/+$/, '');
		this.fetch = fetcher;
		this.keys = [];
		this.keysAt = 0;
		this.settings = new Map();
	}

	async claims(token) {
		try {
			return verifyToken(token, this.keys);
		} catch (error) {
			// A restarted AddonService may sign with a new key; ask again, but not for every bad token.
			if (error.message !== 'unknown key' || Date.now() - this.keysAt < 5_000) throw error;
		}
		this.keysAt = Date.now();
		const response = await this.fetch(`${this.base}/.well-known/jwks.json`, { signal: AbortSignal.timeout(5_000) });
		if (!response.ok) throw new ApiError(502, 'no keys');
		this.keys = (await response.json()).keys ?? [];
		return verifyToken(token, this.keys);
	}

	async settingsFor(claims, token) {
		const id = `${claims.tenantId}:${claims.agencyId ?? ''}`;
		const known = this.settings.get(id);
		if (known && Date.now() - known.at < 60_000) return known.value;
		try {
			const response = await this.fetch(`${this.base}/host/settings`, {
				headers: { Authorization: `Bearer ${token}` },
				signal: AbortSignal.timeout(5_000)
			});
			if (response.status === 401 || response.status === 403) this.settings.delete(id);
			if (!response.ok) throw new Error(String(response.status));
			const value = cleanSettings(await response.json());
			this.settings.set(id, { value, at: Date.now() });
			return value;
		} catch (error) {
			console.warn(`settings of ${id} not readable: ${error.message}`);
			// `clientAccess` limits who sees files: unknown means no access for clients.
			const recent = this.settings.get(id);
			const value = recent?.value ?? cleanSettings({});
			return recent && Date.now() - recent.at < STALE_MS ? value : { ...value, clientAccess: false };
		}
	}
}
