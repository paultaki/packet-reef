// Photo share card: grabs the WebGL frame (canvas only — no HUD, that's
// the point, same idea as the 'h' hide-HUD key in interact.js) and
// composites a caption strip underneath it, then triggers a PNG download.

import { formatRate } from './format.js';

const STRIP_CSS_HEIGHT = 56;
const STRIP_BG = 'rgba(4, 24, 38, 0.82)';
const INK = '#eef6f9';
const INK_DIM = 'rgba(238, 246, 249, 0.78)';
const FONT = "'Space Grotesk', system-ui, sans-serif";

function pad2(n) {
  return String(n).padStart(2, '0');
}

// packet-reef-YYYYMMDD-HHMMSS.png, from local wall clock.
export function formatFilename(date = new Date()) {
  const y = date.getFullYear();
  const m = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const mm = pad2(date.getMinutes());
  const ss = pad2(date.getSeconds());
  return `packet-reef-${y}${m}${d}-${hh}${mm}${ss}.png`;
}

// Right-hand caption: "⟨n⟩ connections · ▼⟨rate⟩ ▲⟨rate⟩ · ⟨local date, time⟩"
export function formatCaption(snapshot, date = new Date()) {
  const totals = snapshot?.totals ?? { conns: 0, inBps: 0, outBps: 0 };
  const day = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return `${totals.conns} connections · ▼${formatRate(totals.inBps)} ▲${formatRate(totals.outBps)} · ${day}, ${time}`;
}

function drawStrip(ctx, canvasW, canvasH, dpr, snapshot) {
  const stripH = Math.round(STRIP_CSS_HEIGHT * dpr);
  const top = canvasH - stripH;
  ctx.fillStyle = STRIP_BG;
  ctx.fillRect(0, top, canvasW, stripH);

  const midY = top + stripH / 2;
  const pad = Math.round(18 * dpr);
  ctx.textBaseline = 'middle';

  ctx.font = `700 ${Math.round(15 * dpr)}px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  ctx.fillText('Packet Reef', pad, midY);

  ctx.font = `500 ${Math.round(12.5 * dpr)}px ${FONT}`;
  ctx.fillStyle = INK_DIM;
  ctx.textAlign = 'right';
  ctx.fillText(formatCaption(snapshot), canvasW - pad, midY);
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Fix round 1: revoking synchronously right after click() raced the
  // browser's own (async) handoff of the blob: URL to its download
  // machinery — reviewer reproduced a deterministic A/B (sync revoke →
  // net::ERR_FILE_NOT_FOUND / silently-empty download; a few seconds
  // deferred → clean every time) and saw it fire once against this real
  // path. Deferring the revoke well past that handoff window fixes it.
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// capturePhoto({ renderer, pipeline, snapshot }) -> Promise<boolean>
//
// preserveDrawingBuffer is false on the renderer (perf — see effects.js),
// so the WebGL backbuffer is only guaranteed valid immediately after a
// render call, before the browser's own compositing step can clear it.
// The fix: render one more frame right now and read the canvas via
// drawImage synchronously, in the same task, with no `await` in between —
// any font-loading wait happens *before* this block, never after.
// Verified empirically in Chromium/WebKit: the composited frame reads back
// correctly this way. If a browser ever proves stubborn, the documented
// fallback is to redo this same render+drawImage pair inside the next rAF
// callback instead of eagerly here.
export async function capturePhoto({ renderer, pipeline, snapshot }) {
  if (!document.fonts.check(`700 16px ${FONT}`)) {
    await Promise.all([
      document.fonts.load(`700 16px ${FONT}`),
      document.fonts.load(`500 16px ${FONT}`),
    ]);
  }

  pipeline.render(0);
  const source = renderer.domElement;

  const out = document.createElement('canvas');
  out.width = source.width;
  out.height = source.height;
  const ctx = out.getContext('2d');
  ctx.drawImage(source, 0, 0);

  const dpr = renderer.getPixelRatio();
  drawStrip(ctx, out.width, out.height, dpr, snapshot);

  const blob = await new Promise((resolve) => out.toBlob(resolve, 'image/png'));
  if (!blob) return false;

  downloadBlob(blob, formatFilename());
  return true;
}
