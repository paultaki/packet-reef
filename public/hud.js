// HUD: legend (with spotlight/solo filters), tweened totals, tide chart,
// top talkers, capture status. Plain DOM; all dynamic values (process
// names!) are set via textContent — never markup.

import { SPECIES, setSpotlight } from './species.js';
// formatRate used to live here, which meant the one piece of pure display
// logic in the HUD could only be tested through a browser — hud.js pulls in
// species.js and THREE. It's now its own THREE-free module (format.js),
// covered by test/format.test.mjs like timeline.js and daynight.js are.
import { formatRate } from './format.js';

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
    tideLive: document.getElementById('tide-live'),
    tideLabel: document.getElementById('tide-label'),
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
  let paused = false;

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

  let lastStatus = { state: 'connecting' };

  function renderStatus() {
    const state = lastStatus.state ?? 'connecting';
    el.statusDot.dataset.state = state;
    const eco = perfLevel > 0 ? ' · eco' : '';
    const pausedFlag = paused ? ' · paused' : '';
    el.statusText.textContent =
      state === 'live' ? `live${eco}${pausedFlag}`
      : state === 'reconnecting' ? 'capture reconnecting…'
      : 'connecting…';
  }

  function setStatus(status) {
    lastStatus = status;
    renderStatus();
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
    let soloChanged = false;
    for (const [cls, r] of rows) {
      if (!present.has(cls)) {
        r.li.classList.add('leaving');
        if (solo.delete(cls)) soloChanged = true;
        setTimeout(() => { r.li.remove(); }, 260);
        rows.delete(cls);
      }
    }
    // Dropping the last soloed class without re-applying left the spotlight
    // set to a class that no longer exists — the whole reef ghosted at 8%
    // with nothing vivid, until an unrelated hover happened to reset it.
    if (soloChanged) applyFilter();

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
  //
  // `tide` is pushed on *every* SSE tick regardless of pause state (via
  // pushTide, called unconditionally by app.js) so its indices always stay
  // aligned 1:1 with app.js's timeline ring buffer — the scrubber maps a
  // pointer position straight to a tide[]/timeline index. `updateStats`
  // (legend/totals/top list) is the part that pauses, since it reflects
  // "what am I currently looking at" rather than "what happened."

  const tide = [];
  let scrubIndex = null; // null = following live; else a paused playhead index
  // Set once a parked playhead has been slid all the way to index 0 and the
  // moment it pointed at aged out of the ring — from then on the age label
  // would undercount ("119s ago" forever), so it degrades to "2+ min ago"
  // until the user picks a new position.
  let scrubAgedOut = false;
  let scrubCb = null;
  let dragging = false;

  // Index-space width of the chart. Once the buffer is full this is the
  // fixed 120-sample window; before that it's however many samples exist,
  // so the first two minutes fill the whole canvas instead of squeezing
  // into a sliver on the left while most of the width mapped to the newest
  // sample. Drawing and hit-testing MUST use the same number or the
  // playhead lands somewhere other than where the pointer is.
  function tideSpan() {
    return Math.max(1, Math.min(tide.length, TIDE_SAMPLES) - 1);
  }

  // ---- tide-live button: "● live" (disabled) vs "◀ back to live" ----
  //
  // Rewound whenever the reef is paused OR a playhead is parked mid-scrub —
  // covers spacebar pause (no scrub), drag-pause, and everything in
  // between. Called from drawTide() (every push + every scrub move, so the
  // seconds-ago count tracks a parked playhead sliding as pushTide() ages
  // it) and from setPaused() (the spacebar path, which doesn't touch
  // scrubIndex at all).
  function updateTideLive() {
    if (!el.tideLive) return;
    const scrubbed = scrubIndex != null;
    const rewound = paused || scrubbed;
    el.tideLive.disabled = !rewound;
    el.tideLive.replaceChildren();
    if (!rewound) {
      el.tideLive.append(node('span', 'tide-live-dot', '●'), document.createTextNode(' live'));
      return;
    }
    // A spacebar pause freezes the reef at *now* — nothing was rewound, so
    // "back" would promise the wrong direction. Only a parked playhead is
    // actually behind live.
    el.tideLive.append(document.createTextNode(scrubbed ? '◀ back to live' : '▶ resume live'));
  }

  // While scrubbed, the header label swaps from the standing instruction to
  // the playhead's age. Keeping the seconds out of the button stops its
  // growing text from squeezing the label into a mid-word ellipsis (the
  // .tide-head row is fixed-width, so one side has to give). "sec", not
  // "s": the label is uppercased by CSS and "45S AGO" reads as a letter.
  function updateTideLabel() {
    if (!el.tideLabel) return;
    el.tideLabel.textContent = scrubIndex != null
      ? (scrubAgedOut
        ? 'viewing 2+ min ago'
        : `viewing ${Math.max(0, tide.length - 1 - scrubIndex)} sec ago`)
      : 'last 2 min · drag to rewind';
  }

  function drawTide() {
    if (!el.tide) return;
    updateTideLive();
    updateTideLabel();
    const ctx = el.tide.getContext('2d');
    const { width: w, height: h } = el.tide;
    ctx.clearRect(0, 0, w, h);
    if (tide.length < 2) return;
    const span = tideSpan();

    const totals = tide.map((s) => Object.values(s).reduce((a, b) => a + b, 0));
    const peak = Math.max(...totals, 1);
    const classList = [...new Set(tide.flatMap((s) => Object.keys(s)))];

    const acc = new Float32Array(tide.length);
    for (const cls of classList) {
      const def = SPECIES[cls];
      if (!def) continue;
      ctx.beginPath();
      for (let i = 0; i < tide.length; i++) {
        const x = (i / span) * w;
        const y = h - (acc[i] / peak) * (h - 3);
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      for (let i = tide.length - 1; i >= 0; i--) {
        acc[i] += tide[i][cls] ?? 0;
        const x = (i / span) * w;
        ctx.lineTo(x, h - (acc[i] / peak) * (h - 3));
      }
      ctx.closePath();
      ctx.fillStyle = def.css + 'aa';
      ctx.fill();
    }

    if (scrubIndex != null) {
      const x = (scrubIndex / span) * w;
      ctx.strokeStyle = 'oklch(97% 0.01 90 / 0.95)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, h);
      ctx.stroke();
    } else {
      // Live badge: a small dot at the leading edge when following live.
      const x = ((tide.length - 1) / span) * w;
      ctx.fillStyle = 'oklch(80% 0.18 150 / 0.9)';
      ctx.beginPath();
      ctx.arc(x, 3, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Always called, live or paused — keeps the chart (and the index space
  // the scrubber maps into) recording continuously in the background.
  function pushTide(snap) {
    const sample = {};
    for (const [cls, c] of Object.entries(snap.classes)) sample[cls] = c.inBps + c.outBps;
    tide.push(sample);
    let slid = false;
    if (tide.length > TIDE_SAMPLES) { tide.shift(); slid = true; }
    // Once the ring is full, every new sample slides the whole history one
    // slot left — so a parked playhead at index 50 would silently come to
    // mean a *different* moment each second, while the tide pixels moved
    // under a line that never did. Follow the data instead: decrement the
    // index so it keeps pointing at the moment the visitor actually paused
    // on, and the line visually travels left with it. Clamped at 0, where
    // the moment has aged out of the buffer entirely.
    if (slid && scrubIndex != null) {
      if (scrubIndex === 0) scrubAgedOut = true; // clamped: the moment left the buffer
      scrubIndex = Math.max(0, scrubIndex - 1);
    }
    drawTide();
  }

  // Legend / totals / top-list — the "what am I looking at" half. Called
  // for live ticks (when not paused) and for a replayed snapshot while
  // scrubbing, so the whole HUD (not just the reef) rewinds with you.
  function updateStats(snap) {
    updateLegend(snap.classes);

    tweens.in.target = snap.totals.inBps;
    tweens.out.target = snap.totals.outBps;
    el.conns.textContent = snap.totals.conns;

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

  function indexFromEvent(e) {
    const rect = el.tide.getBoundingClientRect();
    const frac = rect.width ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0;
    const i = Math.round(frac * tideSpan());
    return Math.max(0, Math.min(tide.length - 1, i));
  }

  function handleScrubMove(e) {
    if (tide.length < 2) return;
    scrubAgedOut = false; // the user just picked a fresh, in-buffer position
    scrubIndex = indexFromEvent(e);
    drawTide();
    scrubCb?.(scrubIndex);
  }

  function handleScrubEnd(e) {
    if (!dragging) return;
    dragging = false;
    el.tide.releasePointerCapture?.(e.pointerId);
    // Releasing at the right edge resumes live playback.
    if (scrubIndex != null && scrubIndex >= tide.length - 1) {
      scrubIndex = null;
      drawTide();
      scrubCb?.(null);
    }
  }

  if (el.tide) {
    el.tide.addEventListener('pointerdown', (e) => {
      if (tide.length < 2) return;
      dragging = true;
      el.tide.setPointerCapture?.(e.pointerId);
      handleScrubMove(e);
    });
    el.tide.addEventListener('pointermove', (e) => { if (dragging) handleScrubMove(e); });
    el.tide.addEventListener('pointerup', handleScrubEnd);
    el.tide.addEventListener('pointercancel', handleScrubEnd);
  }

  // Click resumes live via the exact same path a drag-release at the live
  // edge uses (handleScrubEnd above) — no separate resume contract for
  // app.js to wire up.
  el.tideLive?.addEventListener('click', () => {
    scrubIndex = null;
    drawTide();
    scrubCb?.(null);
  });
  updateTideLive();

  return {
    pushTide,
    updateStats,
    setStatus,
    setPerf(level) { perfLevel = level; renderStatus(); },
    // Extends the status chip with '· paused' while the reef is frozen or
    // the user is scrubbing the tide chart. Also drives the tide-live
    // button's rewound state for the one path that doesn't touch
    // scrubIndex at all: a spacebar pause/resume with no drag involved.
    setPaused(isPaused) { paused = isPaused; renderStatus(); updateTideLive(); },
    // Register a callback fired with a tide-chart index while dragging, or
    // null when the drag releases at the live edge (resume). app.js applies
    // timeline.at(i) to the reef + hud on every call and auto-pauses.
    onScrub(fn) { scrubCb = fn; },
    // Clear the playhead back to the live badge — used when resuming via
    // spacebar (not a drag release) so the chart matches the paused flag.
    resumeLive() { scrubIndex = null; drawTide(); },
    // Re-assert the user's solo/spotlight choices (cinema borrows the
    // spotlight for its species shots and must hand it back).
    refilter: applyFilter,
    // Register a callback fired with the proc name on top-talker row
    // hover, or null on leave. app.js uses this to ghost the reef down to
    // that process's creatures and ripple them into view.
    onTopHover(fn) { topHoverCb = fn; },
  };
}
