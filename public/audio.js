// Sound: an ElevenLabs-generated underwater ambience loop plus sparse event
// sounds (whale call on heavy-transfer arrival, soft ping on inspect).
// Muted by default; the AudioContext is only created after a user gesture,
// and the preference persists.

const STORE_KEY = 'packet-reef-sound';
const WHALE_COOLDOWN_MS = 30_000;

export function createAudio() {
  let ctx = null;
  let master = null;
  let ambientGain = null;
  const buffers = new Map();
  let on = false;
  let lastWhale = 0;

  async function loadBuffer(name) {
    if (buffers.has(name)) return buffers.get(name);
    const res = await fetch(`/audio/${name}.mp3`);
    const buf = await ctx.decodeAudioData(await res.arrayBuffer());
    buffers.set(name, buf);
    return buf;
  }

  async function ensureCtx() {
    if (ctx) return;
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);

    const ambience = await loadBuffer('ambience');
    const src = ctx.createBufferSource();
    src.buffer = ambience;
    src.loop = true;
    ambientGain = ctx.createGain();
    ambientGain.gain.value = 0.32;
    src.connect(ambientGain).connect(master);
    src.start();
  }

  async function play(name, level) {
    if (!on || !ctx) return;
    const buf = await loadBuffer(name);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = level;
    src.connect(g).connect(master);
    src.start();
  }

  async function setOn(next) {
    on = next;
    localStorage.setItem(STORE_KEY, next ? '1' : '0');
    if (next) {
      await ensureCtx();
      await ctx.resume();
      master.gain.linearRampToValueAtTime(1, ctx.currentTime + 1.2);
    } else if (ctx) {
      master.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.4);
    }
  }

  // Restore a previously-enabled preference on the first user gesture
  // (browsers refuse audio before one).
  if (localStorage.getItem(STORE_KEY) === '1') {
    const arm = () => { setOn(true); removeEventListener('pointerdown', arm); };
    addEventListener('pointerdown', arm);
  }

  return {
    isOn: () => on,
    toggle: () => setOn(!on),
    whale() {
      const now = performance.now();
      if (now - lastWhale < WHALE_COOLDOWN_MS) return;
      lastWhale = now;
      play('whale', 0.55);
    },
    ping: () => play('ping', 0.3),
  };
}
