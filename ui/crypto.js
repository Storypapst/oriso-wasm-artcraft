/**
 * End-to-end encryption of the file store: AES-256-GCM with one random key per conversation. The
 * key travels only in an encrypted Matrix event (host contract `room`); the add-on's server sees
 * ciphertext. `purpose` is authenticated, so the server cannot pass one thing off as another.
 */
const IV = 12;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const toBase64 = (buffer) => {
	const bytes = new Uint8Array(buffer);
	let text = '';
	for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(text);
};
export const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export const randomId = () =>
	toBase64(crypto.getRandomValues(new Uint8Array(15))).replace(/\+/g, '-').replace(/\//g, '_');

export const newSecret = () => toBase64(crypto.getRandomValues(new Uint8Array(32)));

export const importSecret = async (secret) => {
	const raw = fromBase64(secret);
	if (raw.length !== 32) throw new Error('bad secret');
	return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
};

/** `head` is a small JSON value, `body` optional bytes; the result is iv + ciphertext. */
export async function seal(key, purpose, head, body = new Uint8Array(0)) {
	const json = encoder.encode(JSON.stringify(head));
	const data = new Uint8Array(body instanceof ArrayBuffer ? body : body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength));
	const plain = new Uint8Array(4 + json.length + data.length);
	new DataView(plain.buffer).setUint32(0, json.length);
	plain.set(json, 4);
	plain.set(data, 4 + json.length);
	const iv = crypto.getRandomValues(new Uint8Array(IV));
	const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(purpose) }, key, plain));
	const out = new Uint8Array(IV + sealed.length);
	out.set(iv);
	out.set(sealed, IV);
	return out;
}

export async function unseal(key, purpose, sealed) {
	const data = new Uint8Array(sealed);
	const plain = await crypto.subtle.decrypt(
		{ name: 'AES-GCM', iv: data.subarray(0, IV), additionalData: encoder.encode(purpose) },
		key,
		data.subarray(IV)
	);
	const length = new DataView(plain).getUint32(0);
	return { head: JSON.parse(decoder.decode(new Uint8Array(plain, 4, length))), body: plain.slice(4 + length) };
}
