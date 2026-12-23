#!/usr/bin/env node
// Lightweight, dependency-free load smoke for OpenCord HTTP endpoints.
// Usage: node scripts/loadtest.mjs <url> [durationMs=3000] [concurrency=5]
// Intended for a health/readiness endpoint or a staging deployment.
const url = process.argv[2];
const durationMs = Number(process.argv[3] || 3000);
const concurrency = Math.max(1, Number(process.argv[4] || 5));
if (!url) {
  console.error('Usage: node scripts/loadtest.mjs <url> [durationMs] [concurrency]');
  process.exit(2);
}
const samples = [];
let errors = 0;
let total = 0;
const startedAt = new Date().toISOString();

async function worker() {
  const endAt = Date.now() + durationMs;
  while (Date.now() < endAt) {
    const started = performance.now();
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
      await response.arrayBuffer();
      samples.push(performance.now() - started);
      total += 1;
      if (!response.ok) errors += 1;
    } catch {
      errors += 1;
      total += 1;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

await Promise.all(Array.from({ length: concurrency }, () => worker()));
samples.sort((a, b) => a - b);
const percentile = (p) => samples.length ? samples[Math.min(samples.length - 1, Math.ceil(samples.length * p) - 1)] : null;
const round = (value) => value === null ? null : Math.round(value * 10) / 10;
const result = {
  url,
  startedAt,
  durationMs,
  concurrency,
  requests: total,
  requestsPerSecond: Math.round((total / (durationMs / 1000)) * 10) / 10,
  errors,
  errorRatePercent: total ? Math.round((errors / total) * 10000) / 100 : 0,
  latencyMs: {
    min: round(samples[0] ?? null),
    avg: round(samples.length ? samples.reduce((sum, value) => sum + value, 0) / samples.length : null),
    p50: round(percentile(0.5)),
    p95: round(percentile(0.95)),
    p99: round(percentile(0.99)),
    max: round(samples[samples.length - 1] ?? null),
  },
};
console.log(JSON.stringify(result, null, 2));
