// P2P room identity. In the desktop app the existing device Ed25519 key
// (ring, stored in the encrypted local cache) signs invite/offer/answer codes.
// In a plain browser (UI tests) an equivalent WebCrypto Ed25519 key is used.

export type P2PIdentity = {
  pub: string;
  sign: (payload: string) => Promise<string>;
  verify: (pub: string, payload: string, signature: string) => Promise<boolean>;
  backend: 'device' | 'webcrypto';
};

export function bytesToB64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export function b64ToBytes(value: string): Uint8Array {
  const bin = atob(value);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToB64Url(bytes: Uint8Array): string {
  return bytesToB64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function b64UrlToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
  return b64ToBytes(padded);
}

export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function randomId(): string {
  return Array.from(randomBytes(12), (b) => b.toString(16).padStart(2, '0')).join('');
}

const WEB_KEY_STORAGE = 'opencord-p2p-ed25519-v1';

type TauriCore = { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };

async function tauriCore(): Promise<TauriCore | null> {
  const host = window as unknown as { __TAURI_INTERNALS__?: unknown };
  if (!host.__TAURI_INTERNALS__) return null;
  try {
    const mod = await import('@tauri-apps/api/core');
    return mod as unknown as TauriCore;
  } catch {
    return null;
  }
}

async function deviceIdentity(): Promise<P2PIdentity | null> {
  const core = await tauriCore();
  if (!core) return null;
  try {
    const pub = await core.invoke('p2p_public_key');
    if (typeof pub !== 'string' || pub.length < 32) return null;
    // Probe signing once: an older backend without p2p_sign must fall back.
    const probe = await core.invoke('p2p_sign', { payload: 'opencord-p2p-probe' });
    if (typeof probe !== 'string' || probe.length < 32) return null;
    return {
      pub,
      backend: 'device',
      sign: async (payload) => String(await core.invoke('p2p_sign', { payload })),
      verify: async (key, payload, signature) => Boolean(await core.invoke('p2p_verify', { publicKey: key, payload, signature })),
    };
  } catch {
    return null;
  }
}

async function webCryptoIdentity(): Promise<P2PIdentity> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('WebCrypto недоступен: невозможно создать ключ для P2P-комнаты.');
  const stored = localStorage.getItem(WEB_KEY_STORAGE);
  let privateKey: CryptoKey;
  let publicKey: CryptoKey;
  try {
    if (!stored) throw new Error('generate');
    const pkcs8 = b64ToBytes(stored);
    privateKey = await subtle.importKey('pkcs8', pkcs8.buffer as ArrayBuffer, { name: 'Ed25519' }, true, ['sign']);
    const jwk = await subtle.exportKey('jwk', privateKey);
    publicKey = await subtle.importKey('jwk', { ...jwk, key_ops: ['verify'] } as JsonWebKey, { name: 'Ed25519' }, true, ['verify']);
  } catch {
    const pair = (await subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    privateKey = pair.privateKey;
    publicKey = pair.publicKey;
    const pkcs8 = new Uint8Array(await subtle.exportKey('pkcs8', privateKey));
    localStorage.setItem(WEB_KEY_STORAGE, bytesToB64(pkcs8));
  }
  const rawPublic = new Uint8Array(await subtle.exportKey('raw', publicKey));
  return {
    pub: bytesToB64(rawPublic),
    backend: 'webcrypto',
    sign: async (payload) => bytesToB64(new Uint8Array(await subtle.sign({ name: 'Ed25519' }, privateKey, utf8(payload) as BufferSource))),
    verify: async (key, payload, signature) => {
      try {
        const raw = b64ToBytes(key);
        if (raw.length !== 32) return false;
        const imported = await subtle.importKey('raw', raw.buffer as ArrayBuffer, { name: 'Ed25519' }, true, ['verify']);
        return await subtle.verify({ name: 'Ed25519' }, imported, b64ToBytes(signature) as BufferSource, utf8(payload) as BufferSource);
      } catch {
        return false;
      }
    },
  };
}

let cached: Promise<P2PIdentity> | null = null;

export function loadIdentity(): Promise<P2PIdentity> {
  if (!cached) {
    cached = (async () => (await deviceIdentity()) ?? (await webCryptoIdentity()))().catch((error) => {
      cached = null;
      throw error;
    });
  }
  return cached;
}
