#!/usr/bin/env node
// Generates an Ed25519 update-signing keypair. The private key goes to the
// caller-provided path (keep it OUTSIDE the repository); the public key is
// printed as base64 for OPENCORD_UPDATE_PUBLIC_KEY.
// Usage: node scripts/generate_update_key.mjs <private-key.pem>
import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const outPath = process.argv[2];
if (!outPath) {
  console.error('Usage: node scripts/generate_update_key.mjs <private-key.pem>');
  process.exit(2);
}
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const publicDer = publicKey.export({ type: 'spki', format: 'der' });
const raw = publicDer.subarray(publicDer.length - 32);
const absolute = resolve(outPath);
writeFileSync(absolute, privatePem, { mode: 0o600 });
console.log(JSON.stringify({ privateKeyPath: absolute, publicKeyBase64: raw.toString('base64') }, null, 2));
console.error('Keep the private key secret and outside git. Set OPENCORD_UPDATE_PUBLIC_KEY to publicKeyBase64.');
