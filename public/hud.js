// HUD: legend, totals, top talkers, capture status. Plain DOM, no framework.
// All dynamic values (process names!) are set via textContent — never markup.

import { SPECIES } from './species.js';

// Network convention: display bits per second (server reports bytes/s).
export function formatRate(bytesPerSec) {
  const bits = bytesPerSec * 8;
  if (bits < 1000) return `${Math.round(bits)} b/s`;
  if (bits < 1_000_000) return `${(bits / 1000).toFixed(bits < 10_000 ? 1 : 0)} kb/s`;
  if (bits < 1_000_000_000) return `${(bits / 1_000_000).toFixed(1)} Mb/s`;
  return `${(bits / 1_000_000_000).toFixed(2)} Gb/s`;
}

function node(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text != null) n.textContent = text;
  return n;
}

export function createHud() {
  const el = {
    statusDot: document.querySelector('#status .dot'),
    statusText: document.querySelector('#status .status-text'),
    legendList: document.getElementById('legend-list'),
    legendEmpty: document.querySelector('.legend-empty'),
    rateIn: document.getElementById('rate-in'),
    rateOut: document.getElementById('rate-out'),
    conns: document.getElementById('conns'),
    topList: document.getElementById('top-list'),
  };

  function setStatus(status) {
    const state = status.state ?? 'connecting';
    el.statusDot.dataset.state = state;
    el.statusText.textContent =
      state === 'live' ? 'live · nettop'
      : state === 'reconnecting' ? 'capture reconnecting…'
      : 'connecting…';
  }

  function legendRow(cls, c) {
    const def = SPECIES[cls];
    if (!def) return null;
    const li = node('li');
    const swatch = node('span', 'legend-swatch');
    swatch.style.color = def.css;

    const name = node('span', 'legend-name');
    name.append(node('b', null, def.creature), node('small', null, def.label));

    const stat = node('span', 'legend-stat');
    stat.append(
      node('b', null, formatRate(c.inBps + c.outBps)),
      document.createTextNode(`${c.flows} flow${c.flows === 1 ? '' : 's'}`)
    );

    li.append(swatch, name, stat);
    return li;
  }

  function update(snap) {
    const entries = Object.entries(snap.classes)
      .sort((a, b) => (b[1].inBps + b[1].outBps) - (a[1].inBps + a[1].outBps) || b[1].flows - a[1].flows);

    el.legendList.replaceChildren(
      ...entries.map(([cls, c]) => legendRow(cls, c)).filter(Boolean)
    );
    el.legendEmpty.hidden = entries.length > 0;

    el.rateIn.textContent = formatRate(snap.totals.inBps);
    el.rateOut.textContent = formatRate(snap.totals.outBps);
    el.conns.textContent = snap.totals.conns;

    const rows = snap.top.map((p) => {
      const li = node('li');
      const proc = node('span', 'proc', p.proc);
      proc.title = p.proc;
      li.append(proc, node('span', 'bps', formatRate(p.bps)));
      return li;
    });
    el.topList.replaceChildren(
      ...(rows.length ? rows : [node('li', null, 'all quiet')])
    );
  }

  return { update, setStatus };
}
