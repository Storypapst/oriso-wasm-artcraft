import { createSign, generateKeyPairSync } from 'node:crypto';
import { AddonService } from '../../src/auth.mjs';

/** A stand-in AddonService: signs tokens as it does and answers its key and settings. */
export class Issuer {
	constructor() {
		const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
		this.privateKey = privateKey;
		this.jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
		this.settings = {};
		this.service = new AddonService('http://addonservice/addons', async (url) =>
			Response.json(url.endsWith('jwks.json') ? { keys: [this.jwk] } : this.settings)
		);
	}

	token({ user = 'anna', session, chat, ...claims } = {}) {
		const now = Math.floor(Date.now() / 1000);
		const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
		const body = `${encode({ alg: 'RS256', kid: 'k1' })}.${encode({
			iss: 'oriso-addonservice',
			aud: ['wasm-artcraft'],
			sub: user,
			iat: now,
			exp: now + 120,
			tenantId: 1,
			roles: ['consultant'],
			...(session ? { sessionId: Number(session) } : {}),
			...(chat ? { chatId: Number(chat) } : {}),
			...claims
		})}`;
		return `${body}.${createSign('RSA-SHA256').update(body).sign(this.privateKey, 'base64url')}`;
	}
}
