// tape-deck/js/tape.js
// Deck de Fita K7 (metadados e segmentos em localStorage — sem PCM bruto).
import {
  getLatestTvAudioSnapshot,
  getLatestRfAudioSnapshot,
  publishTapePlayFrame,
  publishTapeRecFrame,
  onBusEvent
} from '../../shared/bus.js';

const TAPES_STORAGE_KEY = 'bancada84_tapes_v1';
const DECK_STATE_KEY = 'bancada84_tape_deck_state_v1';
const MAX_COUNTER = 999;
const SEC_PER_BLOCK = 4;
const LOW_QUALITY_THRESHOLD = 0.55;

function createDefaultTapes() {
  return [
    {
      id: 'fita-01',
      label: 'FITA-01',
      side: 'A',
      durationSec: 0,
      maxDurationSec: 300,
      sides: {
        A: [],
        B: []
      }
    },
    {
      id: 'fita-teste',
      label: 'FITA-TESTE',
      side: 'A',
      durationSec: 28,
      maxDurationSec: 300,
      sides: {
        A: [
          {
            start: 0,
            end: 14,
            source: 'TV RF',
            quality: 0.92,
            snr: 36,
            freqMhz: 55.25,
            payloadId: 'TEST_TONE_01',
            corrupted: false
          },
          {
            start: 16,
            end: 28,
            source: 'TV RF',
            quality: 0.28,
            snr: 12,
            freqMhz: 67.25,
            payloadId: 'NOISY_SAMPLE_01',
            corrupted: true
          }
        ],
        B: []
      }
    }
  ];
}

function loadTapes() {
  try {
    const raw = localStorage.getItem(TAPES_STORAGE_KEY);
    if (!raw) return createDefaultTapes();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.length) return createDefaultTapes();
    return parsed.map((t) => ({
      id: t.id,
      label: t.label || t.id.toUpperCase(),
      side: t.side === 'B' ? 'B' : 'A',
      maxDurationSec: Number(t.maxDurationSec) || 300,
      durationSec: Number(t.durationSec) || 0,
      sides: {
        A: Array.isArray(t.sides?.A) ? t.sides.A : (Array.isArray(t.segments) && t.side !== 'B' ? t.segments : []),
        B: Array.isArray(t.sides?.B) ? t.sides.B : (Array.isArray(t.segments) && t.side === 'B' ? t.segments : [])
      }
    }));
  } catch {
    return createDefaultTapes();
  }
}

function computeSideDuration(segs) {
  if (!Array.isArray(segs) || !segs.length) return 0;
  return segs.reduce((max, s) => Math.max(max, Number(s.end) || 0), 0);
}

function serializeTapeForStorage(t) {
  const activeSide = t.side === 'B' ? 'B' : 'A';
  const segs = t.sides[activeSide] || [];
  return {
    id: t.id,
    label: t.label,
    side: activeSide,
    durationSec: Number(computeSideDuration(segs).toFixed(2)),
    maxDurationSec: t.maxDurationSec,
    segments: segs,
    sides: t.sides
  };
}

let tapes = loadTapes();

function saveTapes() {
  try {
    localStorage.setItem(TAPES_STORAGE_KEY, JSON.stringify(tapes.map(serializeTapeForStorage)));
  } catch {}
}

function loadDeckMeta() {
  try {
    const raw = localStorage.getItem(DECK_STATE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

const savedMeta = loadDeckMeta();
const deck = {
  loadedTapeId: savedMeta.loadedTapeId !== undefined ? savedMeta.loadedTapeId : 'fita-01',
  side: savedMeta.side === 'B' ? 'B' : 'A',
  positionSec: Number(savedMeta.positionSec) || 0,
  mode: 'STOP', // STOP | PLAY | REC | REW | FF
  source: savedMeta.source || 'TV RF',
  output: savedMeta.output || 'ALTO-FALANTE',
  muted: false,
  activeRecSeg: null,
  lastTvSnap: getLatestTvAudioSnapshot()
};

function saveDeckMeta() {
  try {
    localStorage.setItem(DECK_STATE_KEY, JSON.stringify({
      loadedTapeId: deck.loadedTapeId,
      side: deck.side,
      positionSec: Number(deck.positionSec.toFixed(2)),
      source: deck.source,
      output: deck.output
    }));
  } catch {}
}

function getLoadedTape() {
  if (!deck.loadedTapeId) return null;
  return tapes.find((t) => t.id === deck.loadedTapeId) || null;
}

function getActiveSegments(tape = getLoadedTape()) {
  if (!tape) return [];
  return tape.sides[deck.side] || [];
}

function getSegmentAt(sec, tape = getLoadedTape()) {
  if (!tape) return null;
  const segs = getActiveSegments(tape);
  return segs.find((s) => sec >= s.start && sec <= s.end) || null;
}

function getTotalOccupiedSec(tape = getLoadedTape()) {
  if (!tape) return 0;
  const segs = getActiveSegments(tape);
  if (!segs.length) return 0;
  return Math.min(tape.maxDurationSec, computeSideDuration(segs));
}

function posToCounter(sec, maxSec) {
  const ratio = maxSec > 0 ? Math.max(0, Math.min(1, sec / maxSec)) : 0;
  return String(Math.round(ratio * MAX_COUNTER)).padStart(3, '0');
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

// --- Web Audio leve (chiado, bip/FSK, som acelerado de REW/FF, clique mecânico) ---
const audio = {
  ctx: null,
  hissGain: null,
  toneOsc: null,
  toneGain: null,
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();

    const buf = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2600;
    bp.Q.value = 0.8;

    this.hissGain = this.ctx.createGain();
    this.hissGain.gain.value = 0;
    src.connect(bp);
    bp.connect(this.hissGain);
    this.hissGain.connect(this.ctx.destination);
    src.start();

    this.toneOsc = this.ctx.createOscillator();
    this.toneOsc.type = 'square';
    this.toneOsc.frequency.value = 1200;
    this.toneGain = this.ctx.createGain();
    this.toneGain.gain.value = 0;
    this.toneOsc.connect(this.toneGain);
    this.toneGain.connect(this.ctx.destination);
    this.toneOsc.start();
  },
  click(freq = 210) {
    if (!this.ctx || deck.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(65, now + 0.045);
    g.gain.setValueAtTime(0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start();
    osc.stop(now + 0.055);
  },
  update(seg, nowSec) {
    if (!this.ctx || !this.hissGain || !this.toneGain) return;
    const t = this.ctx.currentTime;
    const audible = !deck.muted && (deck.output === 'ALTO-FALANTE' || deck.mode === 'REW' || deck.mode === 'FF');

    if (!audible || deck.mode === 'STOP' || !getLoadedTape()) {
      this.hissGain.gain.setTargetAtTime(0, t, 0.04);
      this.toneGain.gain.setTargetAtTime(0, t, 0.04);
      return;
    }

    if (deck.mode === 'REW' || deck.mode === 'FF') {
      this.hissGain.gain.setTargetAtTime(0.018, t, 0.03);
      const base = deck.mode === 'FF' ? 680 : 480;
      this.toneOsc.type = 'sine';
      this.toneOsc.frequency.setTargetAtTime(base + Math.sin(nowSec * 36) * 210, t, 0.015);
      this.toneGain.gain.setTargetAtTime(0.012, t, 0.02);
      return;
    }

    if (deck.mode === 'PLAY') {
      const noiseLvl = seg ? (seg.corrupted ? 0.042 : 0.012) : 0.016;
      this.hissGain.gain.setTargetAtTime(noiseLvl, t, 0.04);
      if (seg?.payloadId) {
        const bit = Math.sin(nowSec * 22) > 0;
        const drop = seg.corrupted && Math.random() > 0.6;
        this.toneOsc.type = 'square';
        this.toneOsc.frequency.setTargetAtTime(bit ? 2125 : 2295, t, 0.008);
        this.toneGain.gain.setTargetAtTime(drop ? 0 : 0.024, t, 0.01);
      } else {
        this.toneGain.gain.setTargetAtTime(0, t, 0.03);
      }
      return;
    }

    if (deck.mode === 'REC') {
      this.hissGain.gain.setTargetAtTime(0.01, t, 0.04);
      this.toneGain.gain.setTargetAtTime(0, t, 0.04);
    }
  }
};

// --- DOM refs ---
const el = {
  statusBadge: document.getElementById('status-badge'),
  rfBadge: document.getElementById('rf-badge'),
  cassetteBody: document.getElementById('cassette-body'),
  bayEmpty: document.getElementById('bay-empty-msg'),
  sideBadge: document.getElementById('tape-side-badge'),
  tapeLabel: document.getElementById('tape-label'),
  tapeMeta: document.getElementById('tape-meta'),
  reelLeft: document.getElementById('reel-left'),
  reelRight: document.getElementById('reel-right'),
  packLeft: document.getElementById('tape-pack-left'),
  packRight: document.getElementById('tape-pack-right'),
  counter: document.getElementById('tape-counter'),
  time: document.getElementById('tape-time'),
  blocks: document.getElementById('tape-blocks'),
  vuLeft: document.getElementById('vu-left'),
  vuRight: document.getElementById('vu-right'),
  segIndicator: document.getElementById('seg-indicator'),
  snrIndicator: document.getElementById('snr-indicator'),
  selSource: document.getElementById('sel-source'),
  selOutput: document.getElementById('sel-output'),
  btnSideA: document.getElementById('btn-side-a'),
  btnSideB: document.getElementById('btn-side-b'),
  btnMute: document.getElementById('btn-mute'),
  btnRec: document.getElementById('btn-rec'),
  btnPlay: document.getElementById('btn-play'),
  btnRew: document.getElementById('btn-rew'),
  btnFf: document.getElementById('btn-ff'),
  btnStop: document.getElementById('btn-stop'),
  btnEject: document.getElementById('btn-eject'),
  btnEraseSide: document.getElementById('btn-erase-side'),
  tlSide: document.getElementById('tl-side'),
  tlSummary: document.getElementById('tl-summary'),
  tlTrack: document.getElementById('timeline-track'),
  tlHead: document.getElementById('timeline-head'),
  drawer: document.getElementById('tape-drawer')
};

function emitFrameSnapshot(mode = deck.mode) {
  const tape = getLoadedTape();
  const maxSec = tape ? tape.maxDurationSec : 300;
  const occupied = tape ? getTotalOccupiedSec(tape) : 0;
  const seg = tape ? getSegmentAt(deck.positionSec, tape) : null;

  const baseFrame = {
    tapeId: tape?.id || null,
    tapeLabel: tape?.label || null,
    side: deck.side,
    mode,
    source: deck.source,
    output: deck.output,
    positionSec: Number(deck.positionSec.toFixed(2)),
    counter: posToCounter(deck.positionSec, maxSec),
    durationSec: Number(occupied.toFixed(2)),
    maxDurationSec: maxSec,
    freeSec: Number(Math.max(0, maxSec - occupied).toFixed(2)),
    blocksUsed: Math.ceil(occupied / SEC_PER_BLOCK),
    blocksTotal: Math.floor(maxSec / SEC_PER_BLOCK),
    segment: seg ? { ...seg } : null,
    payloadId: seg?.payloadId || null,
    quality: seg ? seg.quality : 0,
    snr: seg ? (seg.snr ?? Math.round(seg.quality * 40)) : 0,
    corrupted: Boolean(seg?.corrupted)
  };

  if (mode === 'REC') publishTapeRecFrame(baseFrame);
  else publishTapePlayFrame(baseFrame);
}

function finalizeRecordingSegment() {
  if (!deck.activeRecSeg) return;
  const tape = getLoadedTape();
  if (tape) {
    const raw = deck.activeRecSeg;
    if (raw.end - raw.start >= 0.35) {
      const q = Number(raw.quality.toFixed(2));
      const seg = {
        start: Number(raw.start.toFixed(2)),
        end: Number(raw.end.toFixed(2)),
        source: raw.source,
        quality: q,
        snr: Math.round(raw.snr ?? q * 40),
        freqMhz: raw.freqMhz ?? null,
        payloadId: raw.payloadId || null,
        corrupted: q < LOW_QUALITY_THRESHOLD
      };
      // Remove sobreposição total caso regrave por cima
      const list = tape.sides[deck.side];
      const next = [];
      for (const existing of list) {
        if (existing.end <= seg.start || existing.start >= seg.end) {
          next.push(existing);
        } else {
          if (existing.start < seg.start) next.push({ ...existing, end: seg.start });
          if (existing.end > seg.end) next.push({ ...existing, start: seg.end });
        }
      }
      next.push(seg);
      next.sort((a, b) => a.start - b.start);
      tape.sides[deck.side] = next;
      tape.side = deck.side;
      tape.durationSec = Number(computeSideDuration(next).toFixed(2));
      saveTapes();
    }
  }
  deck.activeRecSeg = null;
}

function setMode(nextMode) {
  if (deck.mode === 'REC' && nextMode !== 'REC') {
    finalizeRecordingSegment();
  }
  const tape = getLoadedTape();
  if (!tape && nextMode !== 'STOP') {
    deck.mode = 'STOP';
    renderAll();
    return;
  }

  deck.mode = nextMode;
  audio.click(nextMode === 'REC' ? 160 : (nextMode === 'STOP' ? 130 : 220));

  if (nextMode === 'REC' && tape) {
    const isTv = deck.source === 'TV RF';
    const isRf = deck.source === 'RF DECK';
    const snap = isRf ? getLatestRfAudioSnapshot() : getLatestTvAudioSnapshot();
    if (isTv) deck.lastTvSnap = snap;
    const q = (isTv || isRf) ? (snap.isOn ? snap.quality : 0.05) : 0.85;
    const snr = (isTv || isRf) ? (snap.isOn ? snap.snr : 2) : 34;
    deck.activeRecSeg = {
      start: deck.positionSec,
      end: deck.positionSec,
      source: deck.source,
      quality: q,
      snr,
      freqMhz: isTv ? snap.freqMhz : (isRf ? snap.freqKhz / 1000 : null),
      payloadId: (isTv || isRf) && snap.isOn ? snap.payloadId : null,
      corrupted: q < LOW_QUALITY_THRESHOLD,
      _samples: 1,
      _qSum: q,
      _snrSum: snr
    };
  }

  saveDeckMeta();
  emitFrameSnapshot(deck.mode);
  renderAll();
}

function renderDrawer() {
  el.drawer.innerHTML = '';
  tapes.forEach((t) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    const isLoaded = deck.loadedTapeId === t.id;
    btn.className = `drawer-item${isLoaded ? ' loaded' : ''}`;
    const usedA = Math.round(computeSideDuration(t.sides.A));
    const usedB = Math.round(computeSideDuration(t.sides.B));
    btn.innerHTML = `<strong>${t.label}</strong><span>A:${usedA}s B:${usedB}s</span>`;
    btn.addEventListener('click', () => {
      audio.init();
      setMode('STOP');
      deck.loadedTapeId = t.id;
      deck.positionSec = 0;
      t.side = deck.side;
      saveDeckMeta();
      emitFrameSnapshot('STOP');
      renderAll();
    });
    el.drawer.appendChild(btn);
  });
}

function renderTimeline() {
  const tape = getLoadedTape();
  el.tlSide.textContent = deck.side;
  el.tlTrack.querySelectorAll('.timeline-seg').forEach((n) => n.remove());

  if (!tape) {
    el.tlSummary.textContent = 'SEM FITA';
    el.tlHead.style.left = '0%';
    return;
  }

  const segs = getActiveSegments(tape);
  const max = tape.maxDurationSec;
  segs.forEach((s) => {
    const div = document.createElement('div');
    div.className = `timeline-seg${s.corrupted ? ' low' : (s.payloadId ? ' data' : '')}`;
    const leftPct = (s.start / max) * 100;
    const widthPct = Math.max(0.8, ((s.end - s.start) / max) * 100);
    div.style.left = `${leftPct}%`;
    div.style.width = `${widthPct}%`;
    div.title = `${formatTime(s.start)}-${formatTime(s.end)} • ${s.source} • SNR ${s.snr ?? Math.round(s.quality * 40)} dB`;
    el.tlTrack.appendChild(div);
  });

  if (deck.activeRecSeg) {
    const s = deck.activeRecSeg;
    const div = document.createElement('div');
    div.className = `timeline-seg${s.quality < LOW_QUALITY_THRESHOLD ? ' low' : (s.payloadId ? ' data' : '')}`;
    div.style.left = `${(s.start / max) * 100}%`;
    div.style.width = `${Math.max(0.8, ((s.end - s.start) / max) * 100)}%`;
    el.tlTrack.appendChild(div);
  }

  const used = getTotalOccupiedSec(tape);
  const free = Math.max(0, max - used);
  el.tlSummary.textContent = `${Math.round(used)}s usados / ${Math.round(free)}s livres`;
  el.tlHead.style.left = `${Math.max(0, Math.min(100, (deck.positionSec / max) * 100))}%`;
}

function renderAll() {
  const tape = getLoadedTape();
  el.selSource.value = deck.source;
  el.selOutput.value = deck.output;
  el.btnSideA.classList.toggle('active', deck.side === 'A');
  el.btnSideB.classList.toggle('active', deck.side === 'B');
  el.btnMute.textContent = deck.muted ? 'SOM: MUDO' : 'SOM: ON';

  el.btnRec.classList.toggle('active', deck.mode === 'REC');
  el.btnPlay.classList.toggle('active', deck.mode === 'PLAY');
  el.btnRew.classList.toggle('active', deck.mode === 'REW');
  el.btnFf.classList.toggle('active', deck.mode === 'FF');
  el.btnStop.classList.toggle('active', deck.mode === 'STOP');

  el.statusBadge.textContent = tape ? deck.mode : 'EJECT';
  el.statusBadge.className = `badge${deck.mode === 'PLAY' ? ' play' : (deck.mode === 'REC' ? ' rec' : '')}`;

  const rf = deck.lastTvSnap;
  if (rf?.isOn) {
    el.rfBadge.textContent = `RF: ${rf.freqMhz.toFixed(2)} MHz / ${rf.snr} dB`;
    el.rfBadge.className = `badge rf-ok`;
  } else {
    el.rfBadge.textContent = 'RF: OFF';
    el.rfBadge.className = 'badge muted';
  }

  if (!tape) {
    el.cassetteBody.hidden = true;
    el.bayEmpty.hidden = false;
    el.counter.textContent = '---';
    el.time.textContent = '--:-- / --:--';
    el.blocks.textContent = '-- / -- BLK';
    el.segIndicator.textContent = 'SEM FITA';
    el.snrIndicator.textContent = 'SNR -- dB';
    el.reelLeft.className = 'reel left';
    el.reelRight.className = 'reel right';
    renderTimeline();
    renderDrawer();
    return;
  }

  el.cassetteBody.hidden = false;
  el.bayEmpty.hidden = true;
  el.sideBadge.textContent = deck.side;
  el.tapeLabel.textContent = tape.label;
  const used = getTotalOccupiedSec(tape);
  const segCount = getActiveSegments(tape).length;
  el.tapeMeta.textContent = `${segCount ? `${segCount} TRECHO(S)` : 'VIRGEM'} • ${formatTime(tape.maxDurationSec)}`;

  const max = tape.maxDurationSec;
  const ratio = max > 0 ? deck.positionSec / max : 0;
  el.counter.textContent = posToCounter(deck.positionSec, max);
  el.time.textContent = `${formatTime(deck.positionSec)} / ${formatTime(max)}`;
  el.blocks.textContent = `${Math.ceil(used / SEC_PER_BLOCK)} / ${Math.floor(max / SEC_PER_BLOCK)} BLK`;

  // Pack visual de fita nos carretéis
  const leftSize = Math.round(42 - ratio * 16);
  const rightSize = Math.round(26 + ratio * 16);
  el.packLeft.style.width = `${leftSize}px`;
  el.packLeft.style.height = `${leftSize}px`;
  el.packRight.style.width = `${rightSize}px`;
  el.packRight.style.height = `${rightSize}px`;

  const spinCls = (deck.mode === 'PLAY' || deck.mode === 'REC')
    ? 'spinning'
    : (deck.mode === 'FF' ? 'spinning-fast' : (deck.mode === 'REW' ? 'spinning-rev' : ''));
  el.reelLeft.className = `reel left${spinCls ? ' ' + spinCls : ''}`;
  el.reelRight.className = `reel right${spinCls ? ' ' + spinCls : ''}`;

  const seg = deck.activeRecSeg || getSegmentAt(deck.positionSec, tape);
  if (seg) {
    const tag = seg.payloadId ? 'DADOS' : seg.source;
    el.segIndicator.textContent = seg.corrupted ? `${tag} (PERDA)` : tag;
    el.snrIndicator.textContent = `SNR ${seg.snr ?? Math.round(seg.quality * 40)} dB`;
  } else {
    el.segIndicator.textContent = 'TRECHO VAZIO';
    el.snrIndicator.textContent = 'SNR -- dB';
  }

  renderTimeline();
  renderDrawer();
}

// --- Controles ---
el.btnRec.addEventListener('click', () => { audio.init(); setMode('REC'); });
el.btnPlay.addEventListener('click', () => { audio.init(); setMode('PLAY'); });
el.btnRew.addEventListener('click', () => { audio.init(); setMode('REW'); });
el.btnFf.addEventListener('click', () => { audio.init(); setMode('FF'); });
el.btnStop.addEventListener('click', () => { audio.init(); setMode('STOP'); });
el.btnEject.addEventListener('click', () => {
  audio.init();
  setMode('STOP');
  deck.loadedTapeId = null;
  deck.positionSec = 0;
  saveDeckMeta();
  emitFrameSnapshot('EJECT');
  renderAll();
});

el.btnSideA.addEventListener('click', () => {
  audio.init();
  setMode('STOP');
  deck.side = 'A';
  deck.positionSec = 0;
  const tape = getLoadedTape();
  if (tape) tape.side = 'A';
  saveDeckMeta();
  emitFrameSnapshot('STOP');
  renderAll();
});

el.btnSideB.addEventListener('click', () => {
  audio.init();
  setMode('STOP');
  deck.side = 'B';
  deck.positionSec = 0;
  const tape = getLoadedTape();
  if (tape) tape.side = 'B';
  saveDeckMeta();
  emitFrameSnapshot('STOP');
  renderAll();
});

el.btnMute.addEventListener('click', () => {
  audio.init();
  deck.muted = !deck.muted;
  renderAll();
});

el.selSource.addEventListener('change', (e) => {
  deck.source = e.target.value;
  saveDeckMeta();
  emitFrameSnapshot(deck.mode);
});

el.selOutput.addEventListener('change', (e) => {
  deck.output = e.target.value;
  saveDeckMeta();
  emitFrameSnapshot(deck.mode);
});

el.btnEraseSide.addEventListener('click', () => {
  const tape = getLoadedTape();
  if (!tape) return;
  audio.init();
  setMode('STOP');
  tape.sides[deck.side] = [];
  tape.durationSec = 0;
  deck.positionSec = 0;
  saveTapes();
  saveDeckMeta();
  emitFrameSnapshot('STOP');
  renderAll();
});

el.tlTrack.addEventListener('click', (e) => {
  const tape = getLoadedTape();
  if (!tape) return;
  audio.init();
  if (deck.mode === 'REC') setMode('STOP');
  const rect = el.tlTrack.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  deck.positionSec = ratio * tape.maxDurationSec;
  saveDeckMeta();
  emitFrameSnapshot(deck.mode);
  renderAll();
});

// Escuta o snapshot de áudio publicado pelo tv-sim via shared/bus.js
onBusEvent((msg) => {
  if (msg?.type === 'tv_audio_snapshot' && msg.payload) {
    deck.lastTvSnap = msg.payload;
    if (deck.mode !== 'PLAY' && deck.mode !== 'REC') {
      const rf = deck.lastTvSnap;
      if (rf?.isOn) {
        el.rfBadge.textContent = `RF: ${rf.freqMhz.toFixed(2)} MHz / ${rf.snr} dB`;
        el.rfBadge.className = 'badge rf-ok';
      } else {
        el.rfBadge.textContent = 'RF: OFF';
        el.rfBadge.className = 'badge muted';
      }
    }
  }
});

// --- Loop principal ---
let lastTs = 0;
let lastEmitAt = 0;

function tick(ts) {
  const dt = Math.min(0.1, (ts - lastTs) / 1000 || 0.016);
  lastTs = ts;
  const nowSec = ts / 1000;
  const tape = getLoadedTape();

  let vuL = 0;
  let vuR = 0;

  if (tape && deck.mode !== 'STOP') {
    const max = tape.maxDurationSec;
    if (deck.mode === 'PLAY') {
      deck.positionSec += dt;
      if (deck.positionSec >= max) {
        deck.positionSec = max;
        setMode('STOP');
      }
      const seg = getSegmentAt(deck.positionSec, tape);
      vuL = seg ? (18 + seg.quality * 62 + Math.sin(nowSec * 19) * 14) : (4 + Math.random() * 8);
      vuR = seg ? (16 + seg.quality * 60 + Math.cos(nowSec * 15) * 14) : (4 + Math.random() * 8);
      audio.update(seg, nowSec);
    } else if (deck.mode === 'REC') {
      deck.positionSec += dt;
      if (deck.activeRecSeg) {
        deck.activeRecSeg.end = deck.positionSec;
        if (deck.source === 'TV RF' || deck.source === 'RF DECK') {
          const isRf = deck.source === 'RF DECK';
          const snap = isRf ? getLatestRfAudioSnapshot() : getLatestTvAudioSnapshot();
          if (!isRf) deck.lastTvSnap = snap;
          const q = snap.isOn ? snap.quality : 0.04;
          const snr = snap.isOn ? snap.snr : 2;
          deck.activeRecSeg._samples++;
          deck.activeRecSeg._qSum += q;
          deck.activeRecSeg._snrSum += snr;
          deck.activeRecSeg.quality = deck.activeRecSeg._qSum / deck.activeRecSeg._samples;
          deck.activeRecSeg.snr = Math.round(deck.activeRecSeg._snrSum / deck.activeRecSeg._samples);
          deck.activeRecSeg.freqMhz = isRf ? (snap.freqKhz / 1000) : (snap.freqMhz || deck.activeRecSeg.freqMhz);
          deck.activeRecSeg.corrupted = deck.activeRecSeg.quality < LOW_QUALITY_THRESHOLD;
          if (snap.isOn && snap.payloadId) {
            deck.activeRecSeg.payloadId = snap.payloadId;
          }
          vuL = 10 + q * 74 + Math.random() * 12;
          vuR = 10 + q * 72 + Math.random() * 12;
        } else {
          vuL = 22 + Math.abs(Math.sin(nowSec * 8)) * 42;
          vuR = 20 + Math.abs(Math.cos(nowSec * 7)) * 40;
        }
      }
      if (deck.positionSec >= max) {
        deck.positionSec = max;
        setMode('STOP');
      }
      audio.update(deck.activeRecSeg, nowSec);
    } else if (deck.mode === 'FF') {
      deck.positionSec = Math.min(max, deck.positionSec + dt * 14);
      if (deck.positionSec >= max) setMode('STOP');
      vuL = 8;
      vuR = 12;
      audio.update(null, nowSec);
    } else if (deck.mode === 'REW') {
      deck.positionSec = Math.max(0, deck.positionSec - dt * 14);
      if (deck.positionSec <= 0) setMode('STOP');
      vuL = 12;
      vuR = 8;
      audio.update(null, nowSec);
    }

    if (ts - lastEmitAt >= 250) {
      lastEmitAt = ts;
      saveDeckMeta();
      emitFrameSnapshot(deck.mode);
      renderAll();
    }
  } else {
    audio.update(null, nowSec);
  }

  el.vuLeft.style.width = `${Math.max(0, Math.min(100, vuL))}%`;
  el.vuRight.style.width = `${Math.max(0, Math.min(100, vuR))}%`;

  requestAnimationFrame(tick);
}

renderAll();
emitFrameSnapshot('STOP');
requestAnimationFrame(tick);
