import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePsPings, PingWatcher } from '../lib/pingwatch.mjs';

// ---------- ps parsing ----------

test('finds live ping processes and their targets', () => {
  const out = [
    '62360 ping -c 30 8.8.8.8',
    '  101 /sbin/ping -i 0.5 -s 120 one.one.one.one',
    '  102 ping6 2606:4700:4700::1111',
  ].join('\n');
  const pings = parsePsPings(out);
  assert.equal(pings.length, 3);
  assert.deepEqual(pings[0], { pid: 62360, target: '8.8.8.8', payload: 56, intervalSec: 1 });
  assert.deepEqual(pings[1], { pid: 101, target: 'one.one.one.one', payload: 120, intervalSec: 0.5 });
  assert.equal(pings[2].target, '2606:4700:4700::1111');
});

test('ignores processes that merely contain "ping"', () => {
  const out = [
    '56199 /opt/node/bin/node /lib/typingsInstaller.js --globalTypingsCacheLocation /x',
    '  201 grep ping',
    '  202 node ping-server.js',
    '  203 /usr/bin/pingsweeper 10.0.0.1',
  ].join('\n');
  assert.equal(parsePsPings(out).length, 0);
});

test('handles attached flag values and flags after the target', () => {
  const pings = parsePsPings('103 ping -c30 -s120 host.example');
  assert.deepEqual(pings[0], { pid: 103, target: 'host.example', payload: 120, intervalSec: 1 });
  // Sub-100ms intervals clamp (flood needs sudo anyway).
  assert.equal(parsePsPings('104 ping -i 0.01 h')[0].intervalSec, 0.1);
  // A bare ping with no target parses to nothing.
  assert.equal(parsePsPings('105 ping').length, 0);
});

// ---------- watcher lifecycle ----------

const ping = (over = {}) => ({ pid: 1, target: '8.8.8.8', payload: 56, intervalSec: 1, ...over });

test('synthesizes symmetric icmp flows from live pings', () => {
  const w = new PingWatcher();
  w.update([ping()], 1000);
  const flows = w.flows();
  assert.equal(flows.length, 1);
  assert.equal(flows[0].cls, 'icmp');
  assert.equal(flows[0].proc, 'ping');
  assert.equal(flows[0].remote, '8.8.8.8');
  assert.equal(flows[0].inBps, 84); // (56 + 28) / 1s
  assert.equal(flows[0].outBps, 84);
});

test('concurrent pings to the same host sum; ids are stable', () => {
  const w = new PingWatcher();
  w.update([ping(), ping({ pid: 2 })], 1000);
  assert.equal(w.flows()[0].inBps, 168);
  const id = w.flows()[0].id;
  w.update([ping()], 2000);
  assert.equal(w.flows()[0].id, id);
});

test('exited pings linger at 0 b/s, then disappear', () => {
  const w = new PingWatcher();
  w.update([ping()], 1000);
  w.update([], 2000); // Ctrl-C
  assert.equal(w.flows().length, 1, 'flow lingers so the creature can exit gracefully');
  assert.equal(w.flows()[0].inBps, 0);
  w.update([], 8000); // past the linger window
  assert.equal(w.flows().length, 0);
});
