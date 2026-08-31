import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify } from '../lib/classify.mjs';
import { parseEndpoint, parseLine, createSampleParser } from '../lib/nettop.mjs';
import { Aggregator, flowId } from '../lib/aggregate.mjs';

// ---------- classify ----------

test('classifies well-known remote ports per protocol', () => {
  assert.equal(classify('tcp', 443, 52656), 'https');
  assert.equal(classify('udp', 443, 60000), 'quic');
  assert.equal(classify('tcp', 80, 50000), 'http');
  assert.equal(classify('udp', 53, 50000), 'dns');
  assert.equal(classify('tcp', 22, 50000), 'ssh');
  assert.equal(classify('udp', 123, 50000), 'ntp');
  assert.equal(classify('tcp', 993, 50000), 'mail');
  assert.equal(classify('udp', 51820, 50000), 'vpn');
});

test('dynamic-port VPNs are identified by process name', () => {
  assert.equal(classify('udp', 41641, 41641, 'io.tailscale.ipn.macsys.network-extension'), 'vpn');
  assert.equal(classify('udp', 443, null, 'Chrome'), 'quic');
});

test('falls back to local port only for unconnected sockets', () => {
  assert.equal(classify('udp', null, 5353), 'local');
  // A connected flow whose remote port is unknown stays "other" even if the
  // local port is well-known (we are the server side of someone's request).
  assert.equal(classify('udp', 60001, 5353), 'udpOther');
  assert.equal(classify('tcp', 49152, null), 'tcpOther');
});

// ---------- nettop parsing ----------

test('parses ipv4, ipv6, and wildcard endpoints', () => {
  assert.deepEqual(parseEndpoint('192.168.1.42:52656', 4), {
    addr: '192.168.1.42', port: 52656,
  });
  assert.deepEqual(parseEndpoint('fe80::b4e8:66ff:fe85:fd56%en14.49155', 6), {
    addr: 'fe80::b4e8:66ff:fe85:fd56%en14', port: 49155,
  });
  assert.deepEqual(parseEndpoint('*:*', 4), { addr: '*', port: null });
  assert.deepEqual(parseEndpoint('*.*', 6), { addr: '*', port: null });
  assert.deepEqual(parseEndpoint('*:59494', 4), { addr: '*', port: 59494 });
});

test('parses process, connection, listen, and header lines', () => {
  assert.equal(parseLine('time,,interface,state,bytes_in,bytes_out,').type, 'header');

  const proc = parseLine('07:36:57.909073,remoted.581,,,1931331,1537293,');
  assert.deepEqual(proc, { type: 'proc', proc: 'remoted', pid: 581 });

  const conn = parseLine(
    '07:36:57.903119,tcp4 192.168.1.42:52656<->17.57.144.183:5223,en0,Established,7441009,2083959,'
  );
  assert.equal(conn.type, 'conn');
  assert.equal(conn.proto, 'tcp');
  assert.equal(conn.remote.port, 5223);
  assert.equal(conn.iface, 'en0');
  assert.equal(conn.bytesIn, 7441009);
  assert.equal(conn.bytesOut, 2083959);

  const listen = parseLine('07:36:57.899495,tcp4 127.0.0.1:8021<->*:*,lo0,Listen,,,');
  assert.equal(listen.type, 'conn');
  assert.equal(listen.bytesIn, null);

  // Process name containing a comma still parses via end-anchored fields.
  const weird = parseLine('07:36:57.1,My,App.42,,,10,20,');
  assert.deepEqual(weird, { type: 'proc', proc: 'My,App', pid: 42 });
});

test('sample parser groups connections under their process across chunks', () => {
  const samples = [];
  const p = createSampleParser((rows) => samples.push(rows));
  const block =
    'time,,interface,state,bytes_in,bytes_out,\n' +
    '07:00:00.1,apsd.604,,,100,50,\n' +
    '07:00:00.2,tcp4 10.0.0.2:1<->17.0.0.1:5223,en0,Established,100,50,\n' +
    'time,,interface,state,bytes_in,bytes_out,\n' +
    '07:00:01.1,apsd.604,,,150,80,\n' +
    '07:00:01.2,tcp4 10.0.0.2:1<->17.0.0.1:5223,en0,Established,150,80,\n';
  // Feed in awkward chunk sizes to exercise line buffering.
  for (let i = 0; i < block.length; i += 7) p.feed(block.slice(i, i + 7));
  p.flush();

  assert.equal(samples.length, 2);
  assert.equal(samples[0][0].proc, 'apsd');
  assert.equal(samples[1][0].bytesIn, 150);
});

// ---------- aggregator ----------

const conn = (over = {}) => ({
  proto: 'tcp', family: 4,
  local: { addr: '10.0.0.2', port: 50000 },
  remote: { addr: '1.2.3.4', port: 443 },
  iface: 'en0', state: 'Established',
  bytesIn: 0, bytesOut: 0,
  key: 'tcp4 10.0.0.2:50000<->1.2.3.4:443',
  proc: 'Chrome', pid: 1,
  ...over,
});

test('first sample baselines, later samples produce rates', () => {
  const agg = new Aggregator();
  let snap = agg.ingest([conn({ bytesIn: 1_000_000, bytesOut: 500 })], 1000);
  assert.equal(snap.totals.inBps, 0, 'startup backlog must not count');

  snap = agg.ingest([conn({ bytesIn: 1_200_000, bytesOut: 600 })], 2000);
  assert.equal(snap.totals.inBps, 200_000);
  assert.equal(snap.classes.https.flows, 1);
  assert.equal(snap.flows[0].proc, 'Chrome');
});

test('new flow appearing mid-run counts its full backlog as fresh traffic', () => {
  const agg = new Aggregator();
  agg.ingest([], 1000);
  const snap = agg.ingest([conn({ bytesIn: 5000 })], 2000);
  assert.equal(snap.totals.inBps, 5000);
});

test('counter reset re-baselines instead of going negative', () => {
  const agg = new Aggregator();
  agg.ingest([conn({ bytesIn: 9000 })], 1000);
  const snap = agg.ingest([conn({ bytesIn: 100 })], 2000);
  assert.equal(snap.totals.inBps, 0);
});

test('flows close after three missing samples', () => {
  const agg = new Aggregator();
  agg.ingest([conn({ bytesIn: 100 })], 1000);
  agg.ingest([], 2000);
  agg.ingest([], 3000);
  const snap = agg.ingest([], 4000);
  assert.equal(snap.totals.conns, 0);
});

test('loopback interfaces are excluded', () => {
  const agg = new Aggregator();
  agg.ingest([conn({ iface: 'lo0', bytesIn: 100 })], 1000);
  const snap = agg.ingest([conn({ iface: 'lo0', bytesIn: 999_999 })], 2000);
  assert.equal(snap.totals.conns, 0);
});

test('sustained heavy flow is promoted to bigflow (whale shark)', () => {
  const agg = new Aggregator({ bigflowBps: 1000 });
  const mb = (n) => conn({ bytesIn: n });
  agg.ingest([mb(0)], 1000);
  agg.ingest([mb(5000)], 2000);
  agg.ingest([mb(10000)], 3000);
  let snap = agg.ingest([mb(15000)], 4000);
  assert.equal(snap.flows[0].cls, 'bigflow');
  // Slows down -> demoted back to its true class.
  snap = agg.ingest([mb(15001)], 5000);
  assert.equal(snap.flows[0].cls, 'https');
});

test('QUIC socket rotation keeps one logical flow (and its rates)', () => {
  const agg = new Aggregator({ bigflowBps: 1000 });
  const udp = (localPort, bytesIn) => ({
    proto: 'udp', family: 4,
    local: { addr: '10.0.0.2', port: localPort },
    remote: { addr: '104.16.1.1', port: 443 },
    iface: 'en0', state: '',
    bytesIn, bytesOut: 0,
    key: `udp4 10.0.0.2:${localPort}<->104.16.1.1:443`,
    proc: 'WebKit', pid: 9,
  });
  agg.ingest([udp(50001, 0)], 1000);
  const s2 = agg.ingest([udp(50002, 2000)], 2000); // socket rotated
  const s3 = agg.ingest([udp(50003, 2500)], 3000); // rotated again
  assert.equal(s2.flows.length, 1, 'one logical flow despite rotation');
  assert.equal(s2.flows[0].id, s3.flows[0].id, 'identity survives rotation');
  assert.equal(s2.flows[0].inBps, 2000, 'new socket backlog counts');
  assert.equal(s3.flows[0].inBps, 2500);
  assert.equal(s2.flows[0].cls, 'quic');
  // Overlapping sockets in one sample: deltas sum, no double counting.
  const s4 = agg.ingest([udp(50003, 3000), udp(50004, 700)], 4000);
  assert.equal(s4.flows[0].inBps, 1200); // 500 delta + 700 backlog
});

test('single overwhelming sample promotes to whale shark instantly', () => {
  const agg = new Aggregator({ bigflowBps: 1000 });
  agg.ingest([conn({ bytesIn: 0 })], 1000);
  const snap = agg.ingest([conn({ bytesIn: 50_000 })], 2000);
  assert.equal(snap.flows[0].cls, 'bigflow');
});

test('top processes ranked by combined rate', () => {
  const agg = new Aggregator();
  const a = conn();
  const b = conn({ key: 'tcp4 10.0.0.2:50001<->1.2.3.4:443', proc: 'Slack' });
  agg.ingest([a, b], 1000);
  const snap = agg.ingest([
    { ...a, bytesIn: 100 },
    { ...b, bytesIn: 90_000 },
  ], 2000);
  assert.equal(snap.top[0].proc, 'Slack');
});

test('flow ids are stable', () => {
  assert.equal(flowId('abc'), flowId('abc'));
  assert.notEqual(flowId('abc'), flowId('abd'));
});

// ---------- listeners (coral) ----------

test('listening sockets become coral, dedupe v4/v6, and erode when gone', () => {
  const agg = new Aggregator();
  const listen = (proto, family, port) => ({
    proto, family,
    local: { addr: family === 6 ? '::1' : '127.0.0.1', port },
    remote: { addr: '*', port: null },
    iface: 'lo0', state: 'Listen',
    bytesIn: null, bytesOut: null,
    key: `${proto}${family} listen:${port}`,
    proc: 'node', pid: 7,
  });
  let snap = agg.ingest([listen('tcp', 4, 7333), listen('tcp', 6, 7333)], 1000);
  assert.deepEqual(snap.listeners, [{ proc: 'node', port: 7333 }]);
  // Still present (lastSeen within 30s window) even if missing one sample.
  snap = agg.ingest([], 11_000);
  assert.equal(snap.listeners.length, 1);
  snap = agg.ingest([], 42_000);
  assert.equal(snap.listeners.length, 0);
});

// ---------- service identification ----------

test('identifies streaming services from CDN reverse-DNS names', async () => {
  const { serviceFor, splitRemote, enrichSnapshot } = await import('../lib/services.mjs');
  assert.equal(serviceFor('rr4---sn-q4flrnek.googlevideo.com'), 'YouTube');
  assert.equal(serviceFor('ipv4-c001-lax005-ix.1.oca.nflxvideo.net'), 'Netflix');
  assert.equal(serviceFor('video-edge-83b2c0.sjc01.abs.hls.ttvnw.net'), 'Twitch');
  assert.equal(serviceFor('lhr48s28-in-f14.1e100.net'), 'Google');
  assert.equal(serviceFor('speed.cloudflare.com'), 'Cloudflare speed test');
  assert.equal(serviceFor('sea1.speedtest.net'), 'Speed test');
  assert.equal(serviceFor('ec2-18-232-19-173.compute-1.amazonaws.com'), 'AWS / CloudFront');
  assert.equal(serviceFor('claudias-mac-studio.tailad45e5.ts.net'), 'Tailscale');
  assert.equal(serviceFor('totally-unknown.example.org'), null);
  assert.equal(serviceFor(null), null);

  // IPv6 remotes contain colons; the port is after the LAST one.
  assert.deepEqual(splitRemote('2607:f8b0:4007:80f::200e:443'),
    { host: '2607:f8b0:4007:80f::200e', port: '443' });

  const fakeCache = { lookup: (ip) => ip === '1.2.3.4' ? 'rr1.googlevideo.com' : null };
  const snap = enrichSnapshot({
    flows: [
      { remote: '1.2.3.4:443' },          // numeric → resolved → YouTube
      { remote: 'api.github.com:443' },   // nettop already resolved it
      { remote: '9.9.9.9:443' },          // unknown stays unlabeled
      { remote: null },
    ],
  }, fakeCache);
  assert.equal(snap.flows[0].service, 'YouTube');
  assert.equal(snap.flows[0].remote, 'rr1.googlevideo.com:443');
  assert.equal(snap.flows[1].service, 'GitHub');
  assert.equal(snap.flows[2].service, undefined);
});

// ---------- lsof udp peers ----------

test('lsof reveals peers for wildcard QUIC sockets, enriching flows', async () => {
  const { parseLsofUdp } = await import('../lib/lsof.mjs');
  const { enrichSnapshot } = await import('../lib/services.mjs');
  const peers = parseLsofUdp([
    'COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME',
    'Google 123 user 45u IPv6 0xdead 0t0 UDP [2600:1:2::3]:51008->[2607:f8b0:400e:c0a::88]:443',
    'firefox 99 user 12u IPv4 0xbeef 0t0 UDP 192.168.1.42:55555->142.250.69.78:443',
    'syslogd 1 root 5u IPv4 0xcafe 0t0 UDP *:514', // unconnected: ignored
  ].join('\n'));
  assert.equal(peers.get(51008), '2607:f8b0:400e:c0a::88:443');
  assert.equal(peers.get(55555), '142.250.69.78:443');
  assert.equal(peers.size, 2);

  const cache = { lookup: (ip) => ip === '142.250.69.78' ? 'sea30s10-in-f14.1e100.net' : null };
  const snap = enrichSnapshot({
    flows: [{ remote: null, localPort: 55555, cls: 'quic' }],
  }, cache, peers);
  assert.equal(snap.flows[0].service, 'Google');
  assert.equal(snap.flows[0].remote, 'sea30s10-in-f14.1e100.net:443');
});

// ---------- icmp ----------

test('parses tcpdump icmp lines and tracks ping pairs', async () => {
  const { parseIcmpLine, IcmpTracker, mergeIcmp } = await import('../lib/icmp.mjs');
  const req = parseIcmpLine(
    '12:00:00.000001 IP 192.168.1.42 > 8.8.8.8: ICMP echo request, id 7, seq 1, length 64'
  );
  assert.equal(req.kind, 'request');
  assert.equal(req.dst, '8.8.8.8');
  assert.equal(req.bytes, 92);
  assert.equal(parseIcmpLine('garbage line'), null);

  const tracker = new IcmpTracker();
  tracker.note(req, 1000);
  tracker.note(parseIcmpLine(
    '12:00:00.010 IP 8.8.8.8 > 192.168.1.42: ICMP echo reply, id 7, seq 1, length 64'
  ), 1010);
  const flows = tracker.drain(2000, 1);
  assert.equal(flows.length, 1);
  assert.equal(flows[0].cls, 'icmp');
  assert.equal(flows[0].outBps, 92);
  assert.equal(flows[0].inBps, 92);

  const base = {
    totals: { inBps: 10, outBps: 10, conns: 1 },
    classes: { https: { inBps: 10, outBps: 10, flows: 1 } },
    flows: [{ id: 'x' }],
  };
  const merged = mergeIcmp(base, flows);
  assert.equal(merged.classes.icmp.flows, 1);
  assert.equal(merged.totals.inBps, 102);
  assert.equal(merged.flows.length, 2);
  // No icmp traffic -> snapshot passes through untouched.
  assert.equal(mergeIcmp(base, []), base);
});
