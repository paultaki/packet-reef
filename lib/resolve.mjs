// Non-blocking reverse-DNS cache. lookup() returns instantly with whatever
// is known (null if not yet resolved) and kicks off at most a handful of
// in-flight PTR queries; results land in the cache for the next snapshot.

import { reverse } from 'node:dns/promises';

const TTL_MS = 10 * 60_000;
const NEG_TTL_MS = 5 * 60_000;
const MAX_INFLIGHT = 8;

const PRIVATE_RE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|127\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|fe80|fd|fc|::1$)/i;

export class ReverseCache {
  constructor(resolver = reverse) {
    this.resolver = resolver;
    this.cache = new Map(); // ip -> { name|null, ts }
    this.inflight = new Set();
  }

  /** @returns {string|null} resolved hostname if known right now */
  lookup(ip) {
    if (!ip || PRIVATE_RE.test(ip)) return null;
    const hit = this.cache.get(ip);
    const now = Date.now();
    if (hit && now - hit.ts < (hit.name ? TTL_MS : NEG_TTL_MS)) return hit.name;

    if (!this.inflight.has(ip) && this.inflight.size < MAX_INFLIGHT) {
      this.inflight.add(ip);
      this.resolver(ip)
        .then((names) => this.cache.set(ip, { name: names?.[0] ?? null, ts: Date.now() }))
        .catch(() => this.cache.set(ip, { name: null, ts: Date.now() }))
        .finally(() => this.inflight.delete(ip));
    }
    return hit?.name ?? null;
  }
}
