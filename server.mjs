// Packet Reef server: spawns nettop, aggregates real network flows, and
// streams 1 Hz snapshots to the browser over Server-Sent Events.
// Zero npm dependencies; nettop runs unprivileged (no sudo required).

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, access } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSampleParser } from './lib/nettop.mjs';
import { Aggregator } from './lib/aggregate.mjs';
import { parseIcmpLine, IcmpTracker, mergeIcmp } from './lib/icmp.mjs';
import { parsePsPings, PingWatcher } from './lib/pingwatch.mjs';
import { enrichSnapshot } from './lib/services.mjs';
import { ReverseCache } from './lib/resolve.mjs';
import { parseLsofUdp } from './lib/lsof.mjs';

const PORT = Number(process.env.PORT ?? 7333);
const PUBLIC_DIR = resolve(fileURLToPath(new URL('./public', import.meta.url)));
const NETTOP_ARGS = ['-L', '0', '-s', '1', '-J', 'time,interface,state,bytes_in,bytes_out'];
const HEARTBEAT_MS = 15_000;
const RESPAWN_BASE_MS = 1000;
const RESPAWN_MAX_MS = 15_000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.mp3': 'audio/mpeg',
  '.woff2': 'font/woff2',
};

const clients = new Set();
const aggregator = new Aggregator();
const reverseCache = new ReverseCache();
let lastSnapshot = null;
let captureStatus = { state: 'starting', mode: 'nettop' };
let respawnDelay = RESPAWN_BASE_MS;

function sseSend(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function broadcast(event, data) {
  for (const res of clients) sseSend(res, event, data);
}

function startCapture() {
  captureStatus = { state: 'starting', mode: 'nettop' };
  const child = spawn('/usr/bin/nettop', NETTOP_ARGS, {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const parser = createSampleParser((rows) => {
    respawnDelay = RESPAWN_BASE_MS; // healthy stream resets backoff
    if (captureStatus.state !== 'live') {
      captureStatus = { state: 'live', mode: 'nettop' };
      broadcast('status', captureStatus);
    }
    const ts = Date.now();
    lastSnapshot = enrichSnapshot(
      mergeIcmp(aggregator.ingest(rows, ts), [...icmp.drain(ts), ...pingWatch.flows()]),
      reverseCache,
      udpPeers
    );
    broadcast('sample', lastSnapshot);
  });

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => parser.feed(chunk));

  let stderrTail = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderrTail = (stderrTail + chunk).slice(-400); });

  child.on('exit', (code) => {
    captureStatus = {
      state: 'reconnecting', mode: 'nettop', code,
      error: stderrTail.trim() || undefined,
    };
    broadcast('status', captureStatus);
    console.error(`[capture] nettop exited (code ${code}); retrying in ${respawnDelay}ms`);
    setTimeout(startCapture, respawnDelay);
    respawnDelay = Math.min(respawnDelay * 2, RESPAWN_MAX_MS);
  });

  child.on('error', (err) => {
    console.error('[capture] failed to spawn nettop:', err.message);
  });
}

// lsof poller: reveals real peers of QUIC sockets nettop shows as wildcard.
let udpPeers = new Map();

function pollUdpPeers() {
  const child = spawn('/usr/sbin/lsof', ['-nP', '-i', 'udp'], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  let out = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (c) => { out += c; });
  child.on('exit', () => {
    if (out) udpPeers = parseLsofUdp(out);
  });
  child.on('error', () => {});
}
setInterval(pollUdpPeers, 5000).unref();
pollUdpPeers();

// ICMP sidecar, two tiers. When /dev/bpf is readable (ChmodBPF installed)
// a tcpdump filtered to icmp/icmp6 measures real ping bytes. Otherwise we
// fall back to watching `ps` for live ping processes — `ping 8.8.8.8` in
// any terminal still summons the pufferfish, with rates estimated from
// ping's own flags (see lib/pingwatch.mjs).
const icmp = new IcmpTracker();
const pingWatch = new PingWatcher();

function pollPings() {
  const child = spawn('/bin/ps', ['-axo', 'pid=,command='], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  let out = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (c) => { out += c; });
  child.on('exit', () => pingWatch.update(parsePsPings(out), Date.now()));
  child.on('error', () => {});
}

async function startIcmpCapture() {
  try {
    await access('/dev/bpf0', fsConstants.R_OK);
  } catch {
    console.log('[capture] /dev/bpf not readable — pufferfish will watch for ping processes via ps instead');
    setInterval(pollPings, 1000).unref();
    pollPings();
    return;
  }
  const child = spawn('/usr/sbin/tcpdump', ['-nn', '-q', '-l', 'icmp or icmp6'], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\n')) !== -1) {
      icmp.note(parseIcmpLine(buf.slice(0, nl)), Date.now());
      buf = buf.slice(nl + 1);
    }
  });
  child.on('exit', (code) => {
    console.error(`[capture] icmp tcpdump exited (${code}); not retrying`);
  });
  console.log('[capture] ICMP capture live — pufferfish enabled');
}

async function serveStatic(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  const filePath = resolve(join(PUBLIC_DIR, rel));
  // Path-traversal guard: resolved target must stay inside PUBLIC_DIR.
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + sep)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  try {
    const body = await readFile(filePath);
    res.writeHead(200, {
      'content-type': MIME[extname(filePath)] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
}

const server = createServer((req, res) => {
  if (req.method !== 'GET') {
    res.writeHead(405).end();
    return;
  }
  if (req.url === '/events') {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });
    res.write(': packet reef\n\n');
    sseSend(res, 'status', captureStatus);
    if (lastSnapshot) sseSend(res, 'sample', lastSnapshot);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (req.url === '/api/state') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: captureStatus, snapshot: lastSnapshot }));
    return;
  }
  serveStatic(req, res);
});

setInterval(() => {
  for (const res of clients) res.write(': hb\n\n');
}, HEARTBEAT_MS).unref();

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Packet Reef swimming at http://localhost:${PORT}`);
  startCapture();
  startIcmpCapture();
});
