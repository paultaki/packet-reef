// HUD: legend (with spotlight/solo filters), tweened totals, tide chart,
// top talkers, capture status. Plain DOM; all dynamic values (process
// names!) are set via textContent — never markup.

import { SPECIES, setSpotlight } from './species.js';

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

const TIDE_SAMPLES = 120;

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
    tide: document.getElementById('tide'),
  };

  // ---- tweened numbers: rates glide between samples ----
  const tweens = {
    in: { shown: 0, target: 0, el: el.rateIn },
    out: { shown: 0, target: 0, el: el.rateOut },
  };
  (function tick() {
    for (const tw of Object.values(tweens)) {
      tw.shown += (tw.target - tw.shown) * 0.12;
      if (Math.abs(tw.shown - tw.target) < 1) tw.shown = tw.target;
      tw.el.textContent = formatRate(tw.shown);
    }
    requestAnimationFrame(tick);
  })();

  let perfLevel = 0;

  // ---- top-talker hover ↔ tank linkage ----
  // Rows are rebuilt every second (replaceChildren below), so listeners
  // live on the UL itself (delegation) rather than per-row — a row's own
  // listener would be gone a second later even if the mouse never moved.
  let topHoverCb = null;
  let lastHoverProc = null;

  el.topList.addEventListener('mouseover', (e) => {
    const li = e.target.closest('li');
    if (!li || !el.topList.contains(li)) return;
    const proc = li.dataset.proc;
    if (!proc || proc === lastHoverProc) return;
    lastHoverProc = proc;
    topHoverCb?.(proc);
  });
  el.topList.addEventListener('mouseout', (e) => {
    const li = e.target.closest('li');
    if (!li || li.contains(e.relatedTarget)) return;
    lastHoverProc = null;
    topHoverCb?.(null);
  });

  function setStatus(status) {
    const state = status.state ?? 'connecting';
    el.statusDot.dataset.state = state;
    const eco = perfLevel > 0 ? ' · eco' : '';
    el.statusText.textContent =
      state === 'live' ? `live · nettop${eco}`
      : state === 'reconnecting' ? 'capture reconnecting…'
      : 'connecting…';
  }

  // ---- legend with spotlight (hover) and solo (click) ----

  const rows = new Map(); // cls -> {li, stat}
  const solo = new Set();

  function applyFilter() {
    setSpotlight(solo.size ? solo : null);
    for (const [cls, r] of rows) r.li.classList.toggle('solo', solo.has(cls));
  }

  function makeRow(cls) {
    const def = SPECIES[cls];
    const li = node('li');
    li.tabIndex = 0;
    li.setAttribute('role', 'button');
    li.title = 'hover to spotlight · click to solo';
    const swatch = node('span', 'legend-swatch');
    swatch.style.color = def.css;
    const name = node('span', 'legend-name');
    name.append(node('b', null, def.creature), node('small', null, def.label));
    const stat = node('span', 'legend-stat');
    const rate = node('b');
    const flows = document.createTextNode('');
    stat.append(rate, flows);
    li.append(swatch, name, stat);

    li.addEventListener('mouseenter', () => { if (!solo.size) setSpotlight(new Set([cls])); });
    li.addEventListener('mouseleave', () => { if (!solo.size) setSpotlight(null); });
    li.addEventListener('click', () => {
      solo.has(cls) ? solo.delete(cls) : solo.add(cls);
      applyFilter();
    });
    li.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); li.click(); }
    });
    return { li, rate, flows };
  }

  function updateLegend(classes) {
    const entries = Object.entries(classes)
      .sort((a, b) => (b[1].inBps + b[1].outBps) - (a[1].inBps + a[1].outBps) || b[1].flows - a[1].flows);

    const present = new Set(entries.map(([cls]) => cls));
    for (const [cls, r] of rows) {
      if (!present.has(cls)) {
        r.li.classList.add('leaving');
        solo.delete(cls);
        setTimeout(() => { r.li.remove(); }, 260);
        rows.delete(cls);
      }
    }

    entries.forEach(([cls, c], i) => {
      if (!SPECIES[cls]) return;
      let r = rows.get(cls);
      if (!r) {
        r = makeRow(cls);
        rows.set(cls, r);
        r.li.classList.add('entering');
        requestAnimationFrame(() => r.li.classList.remove('entering'));
      }
      r.rate.textContent = formatRate(c.inBps + c.outBps);
      r.flows.textContent = `${c.flows} flow${c.flows === 1 ? '' : 's'}`;
      // Keep DOM order in sync with rate ranking.
      if (el.legendList.children[i] !== r.li) {
        el.legendList.insertBefore(r.li, el.legendList.children[i] ?? null);
      }
    });

    el.legendEmpty.hidden = entries.length > 0;
  }

  // ---- tide chart: last 2 minutes of bandwidth, stacked by class ----

  const tide = [];

  function drawTide() {
    if (!el.tide) return;
    const ctx = el.tide.getContext('2d');
    const { width: w, height: h } = el.tide;
    ctx.clearRect(0, 0, w, h);
    if (tide.length < 2) return;

    const totals = tide.map((s) => Object.values(s).reduce((a, b) => a + b, 0));
    const peak = Math.max(...totals, 1);
    const classList = [...new Set(tide.flatMap((s) => Object.keys(s)))];

    const acc = new Float32Array(tide.length);
    for (const cls of classList) {
      const def = SPECIES[cls];
      if (!def) continue;
      ctx.beginPath();
      for (let i = 0; i < tide.length; i++) {
        const x = (i / (TIDE_SAMPLES - 1)) * w;
        const y = h - (acc[i] / peak) * (h - 3);
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      for (let i = tide.length - 1; i >= 0; i--) {
        acc[i] += tide[i][cls] ?? 0;
        const x = (i / (TIDE_SAMPLES - 1)) * w;
        ctx.lineTo(x, h - (acc[i] / peak) * (h - 3));
      }
      ctx.closePath();
      ctx.fillStyle = def.css + 'aa';
      ctx.fill();
    }
  }

  function update(snap) {
    updateLegend(snap.classes);

    tweens.in.target = snap.totals.inBps;
    tweens.out.target = snap.totals.outBps;
    el.conns.textContent = snap.totals.conns;

    const sample = {};
    for (const [cls, c] of Object.entries(snap.classes)) sample[cls] = c.inBps + c.outBps;
    tide.push(sample);
    if (tide.length > TIDE_SAMPLES) tide.shift();
    drawTide();

    const procRows = snap.top.map((p) => {
      const li = node('li');
      li.dataset.proc = p.proc;
      const proc = node('span', 'proc', p.proc);
      proc.title = p.proc;
      li.append(proc, node('span', 'bps', formatRate(p.bps)));
      return li;
    });
    el.topList.replaceChildren(
      ...(procRows.length ? procRows : [node('li', null, 'all quiet')])
    );

    // The rebuild above swaps DOM nodes out from under the cursor with no
    // native mouseout — if the hovered proc fell out of the top list,
    // clear the ghost explicitly instead of leaving it stuck until the
    // next real mouse move.
    if (lastHoverProc && !snap.top.some((p) => p.proc === lastHoverProc)) {
      lastHoverProc = null;
      topHoverCb?.(null);
    }
  }

  return {
    update,
    setStatus,
    setPerf(level) { perfLevel = level; },
    // Re-assert the user's solo/spotlight choices (cinema borrows the
    // spotlight for its species shots and must hand it back).
    refilter: applyFilter,
    // Register a callback fired with the proc name on top-talker row
    // hover, or null on leave. app.js uses this to ghost the reef down to
    // that process's creatures and ripple them into view.
    onTopHover(fn) { topHoverCb = fn; },
  };
}
