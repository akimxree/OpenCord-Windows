#!/usr/bin/env node
// Signs an OpenCord update manifest using the same canonical payload as
// src-tauri/src/updates.rs: opencord-update-v1|version|sha256|url|pubDate|notes
// Usage: node scripts/sign_update_manifest.mjs <private-key.pem> <out.json> <version> <url> <sha256> [notes] [pubDate]
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const [privatePath, outPath, version, url, sha256, notes = '', pubDate = new Date().toISOString().slice(0, 10)] = process.argv.slice(2);
if (!privatePath || !outPath || !version || !url || !sha256) {
  console.error('Usage: node scripts/sign_update_manifest.mjs <private-key.pem> <out.json> <version> <url> <sha256> [notes] [pubDate]');
  process.exit(2);
}
if (!/^[0-9a-fA-F]{64}$/.test(sha256)) {
  console.error('sha256 must be 64 hex characters');
  process.exit(2);
}
const privateKey = createPrivateKey(readFileSync(privatePath));
if (privateKey.asymmetricKeyType !== 'ed25519') {
  console.error('Expected an Ed25519 private key (PKCS#8 PEM).');
  process.exit(2);
}
const payload = `opencord-update-v1|${version}|${sha256}|${url}|${pubDate}|${notes}`;
const signature = sign(null, Buffer.from(payload, 'utf8'), privateKey).toString('base64');
const manifest = { version, notes, url, sha256, pubDate, signature };
writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(`Wrote signed manifest: ${outPath}`);
