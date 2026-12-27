// rf-deck/js/rf.js
// Receptor MW / SW / SSB genérico conectado ao barramento shared/bus.js (sem lógica de caso e sem PCM em localStorage).
import { getClockSnapshot, publishRfAudioSnapshot } from '../../shared/bus.js';

const STORAGE_KEY = 'bancada84_rf_deck_v1';

const BANDS = {
  MW: { min: 530,  max: 1700, unit: 'kHz', defaultFreq: 840,  ticks: [530, 700, 900, 1100, 1300, 1500, 1700] },
  SW: { min: 3000, max: 18000, unit: 'MHz', defaultFreq: 7000, ticks: [3000, 5000, 7000, 10000, 13000, 15000, 18000] }
};

// Sinais sintéticos genéricos de rádio (sem narrativa fixa de caso)
const RF_CARRIERS = [
  { band: 'MW', freqKhz: 680,   bwKhz: 18, mode: 'AM',  power: 0.88, carrierType: 'none',    payloadId: null,             nightBoost: 0.15 },
  { band: 'MW', freqKhz: 1120,  bwKhz: 14, mode: 'AM',  power: 0.78, carrierType: 'morse',   payloadId: 'RF_MW_MORSE_01', nightBoost: 0.25 },
  { band: 'SW', freqKhz: 4920,  bwKhz: 14, mode: 'USB', power: 0.80, carrierType: 'numbers', payloadId: 'RF_SW_NUM_01',   nightBoost: 0.35 },
  { band: 'SW', freqKhz: 7040,  bwKhz: 10, mode: 'LSB', power: 0.84, carrierType: 'morse',   payloadId: 'RF_SW_CW_01',    nightBoost: 0.25 },
  { band: 'SW', freqKhz: 10110, bwKhz: 12, mode: 'USB', power: 0.82, carrierType: 'fsk',     payloadId: 'RF_SW_FSK_01',   nightBoost: 0.20 },
  { band: 'SW', freqKhz: 14230, bwKhz: 16, mode: 'AM',  power: 0.76, carrierType: 'none',    payloadId: null,             nightBoost: -0.15 }
];

function loadPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

const saved = loadPrefs();
const state = {
  isOn: saved.isOn !== undefined ? Boolean(saved.isOn) : true,
  band: saved.band === 'MW' ? 'MW' : 'SW',
  freqKhz: Number(saved.freqKhz) || 7000,
  mode: ['AM', 'FM', 'USB', 'LSB'].includes(saved.mode) ? saved.mode : 'AM',
  bfoKhz: Number(saved.bfoKhz) || 0,
  volume: Number.isFinite(Number(saved.volume)) ? Number(saved.volume) : 55,
  muted: Boolean(saved.muted),
  snr: 0,
  quality: 0,
  fadeFactor: 1,
  isNight: false,
  carrier: null,
  bfoErrorKhz: 0
};

function clampFreq(band, f) {
  const b = BANDS[band];
  return Math.max(b.min, Math.min(b.max, Math.round(f)));
}
state.freqKhz = clampFreq(state.band, state.freqKhz);

function savePrefs() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      isOn: state.isOn,
      band: state.band,
      freqKhz: state.freqKhz,
      mode: state.mode,
      bfoKhz: state.bfoKhz,
      volume: state.volume,
      muted: state.muted
    }));
  } catch {}
}

// --- Web Audio leve ---
const audio = {
  ctx: null,
  master: null,
  noiseGain: null,
  beatOsc: null,
  beatGain: null,
  sigOsc: null,
  sigGain: null,
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();

    this.master = this.ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(this.ctx.destination);

    const buf = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1400;
    bp.Q.value = 0.65;

    this.noiseGain = this.ctx.createGain();
    this.noiseGain.gain.value = 0;
    src.connect(bp);
    bp.connect(this.noiseGain);
    this.noiseGain.connect(this.master);
    src.start();

    this.beatOsc = this.ctx.createOscillator();
    this.beatOsc.type = 'sine';
    this.beatOsc.frequency.value = 900;
    this.beatGain = this.ctx.createGain();
    this.beatGain.gain.value = 0;
    this.beatOsc.connect(this.beatGain);
    this.beatGain.connect(this.master);
    this.beatOsc.start();

    this.sigOsc = this.ctx.createOscillator();
    this.sigOsc.type = 'triangle';
    this.sigOsc.frequency.value = 700;
    this.sigGain = this.ctx.createGain();
    this.sigGain.gain.value = 0;
    this.sigOsc.connect(this.sigGain);
    this.sigGain.connect(this.master);
    this.sigOsc.start();
  },
  update(nowSec) {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    if (!state.isOn || state.muted || state.volume === 0) {
      this.master.gain.setTargetAtTime(0, t, 0.04);
      return;
    }

    this.master.gain.setTargetAtTime((state.volume / 100) * 0.28, t, 0.04);
    const atmNoise = state.band === 'SW' ? (state.isNight ? 0.14 : 0.22) : 0.18;
    const noiseLvl = Math.max(0.025, atmNoise * (1 - state.quality * 0.72));
    this.noiseGain.gain.setTargetAtTime(noiseLvl, t, 0.05);

    const isSsb = state.mode === 'USB' || state.mode === 'LSB';
    if (state.carrier && state.quality > 0.18) {
      // Tom de batimento SSB distorce conforme BFO sai do zero
      if (isSsb || Math.abs(state.bfoKhz) > 0.15) {
        const beatHz = Math.min(2800, 320 + Math.abs(state.bfoErrorKhz) * 680);
        this.beatOsc.frequency.setTargetAtTime(beatHz, t, 0.02);
        const amp = Math.min(0.11, 0.025 + Math.abs(state.bfoErrorKhz) * 0.04) * state.quality;
        this.beatGain.gain.setTargetAtTime(amp, t, 0.03);
      } else {
        this.beatGain.gain.setTargetAtTime(0, t, 0.04);
      }

      const cType = state.carrier.carrierType;
      const pitchShift = isSsb ? state.bfoErrorKhz * 190 : 0;
      if (cType === 'morse') {
        const pat = '1011010010101110100101';
        const on = pat[Math.floor(nowSec * 4.5) % pat.length] === '1';
        this.sigOsc.type = 'sine';
        this.sigOsc.frequency.setTargetAtTime(Math.max(200, 740 + pitchShift), t, 0.01);
        this.sigGain.gain.setTargetAtTime(on ? 0.11 * state.quality : 0, t, 0.012);
      } else if (cType === 'fsk') {
        const bit = Math.sin(nowSec * 24) > 0;
        this.sigOsc.type = 'square';
        this.sigOsc.frequency.setTargetAtTime(Math.max(200, (bit ? 2125 : 2295) + pitchShift), t, 0.008);
        this.sigGain.gain.setTargetAtTime(0.06 * state.quality, t, 0.01);
      } else if (cType === 'numbers') {
        const pulse = Math.sin(nowSec * 3.8) > 0.25;
        const f = 520 + (Math.floor(nowSec * 1.8) % 5) * 85 + pitchShift;
        this.sigOsc.type = 'triangle';
        this.sigOsc.frequency.setTargetAtTime(Math.max(180, f), t, 0.02);
        this.sigGain.gain.setTargetAtTime(pulse ? 0.095 * state.quality : 0, t, 0.02);
      } else {
        const hum = 440 + Math.sin(nowSec * 1.2) * 35 + pitchShift;
        this.sigOsc.type = 'sine';
        this.sigOsc.frequency.setTargetAtTime(Math.max(180, hum), t, 0.04);
        this.sigGain.gain.setTargetAtTime(0.03 * state.quality, t, 0.04);
      }
    } else {
      this.beatGain.gain.setTargetAtTime(0, t, 0.04);
      this.sigGain.gain.setTargetAtTime(0, t, 0.04);
    }
  }
};

// --- DOM refs ---
const el = {
  shell: document.querySelector('.rf-shell'),
  powerLed: document.getElementById('power-led'),
  btnPower: document.getElementById('btn-power'),
  propBadge: document.getElementById('prop-badge'),
  clockBadge: document.getElementById('clock-badge'),
  smeterNeedle: document.getElementById('smeter-needle'),
  snrReadout: document.getElementById('snr-readout'),
  bandReadout: document.getElementById('band-readout'),
  modeReadout: document.getElementById('mode-readout'),
  carrierBadge: document.getElementById('carrier-badge'),
  freqDisplay: document.getElementById('freq-display'),
  freqUnit: document.getElementById('freq-unit'),
  bfoReadout: document.getElementById('bfo-readout'),
  fadeReadout: document.getElementById('fade-readout'),
  dialWindow: document.getElementById('dial-window'),
  dialTicks: document.getElementById('dial-ticks'),
  dialNeedle: document.getElementById('dial-needle'),
  sliderTune: document.getElementById('slider-tune'),
  dialMin: document.getElementById('dial-min'),
  dialMax: document.getElementById('dial-max'),
  btnBandMw: document.getElementById('btn-band-mw'),
  btnBandSw: document.getElementById('btn-band-sw'),
  sliderBfo: document.getElementById('slider-bfo'),
  btnBfoZero: document.getElementById('btn-bfo-zero'),
  sliderVol: document.getElementById('slider-vol'),
  volReadout: document.getElementById('vol-readout'),
  btnMute: document.getElementById('btn-mute')
};

function buildDialTicks() {
  const b = BANDS[state.band];
  el.dialTicks.innerHTML = '';
  b.ticks.forEach((f, idx) => {
    const div = document.createElement('div');
    div.className = `dial-tick${idx % 2 === 0 ? ' major' : ''}`;
    const label = state.band === 'SW' ? (f / 1000).toFixed(1) : String(f);
    div.innerHTML = `<span>${label}</span><i></i>`;
    el.dialTicks.appendChild(div);
  });
  el.sliderTune.min = String(b.min);
  el.sliderTune.max = String(b.max);
  el.sliderTune.value = String(state.freqKhz);
  el.dialMin.textContent = state.band === 'SW' ? '3.0 MHz' : '530 kHz';
  el.dialMax.textContent = state.band === 'SW' ? '18.0 MHz' : '1700 kHz';
}

function evaluateSignal(nowSec) {
  const clk = getClockSnapshot();
  const hour = clk.hours;
  state.isNight = hour >= 18 || hour < 6;
  el.clockBadge.textContent = clk.timeShort;
  el.propBadge.textContent = state.isNight ? 'PROP: NOTURNA' : 'PROP: DIURNA';
  el.propBadge.className = `badge${state.isNight ? ' night' : ''}`;

  if (!state.isOn) {
    state.carrier = null;
    state.quality = 0;
    state.snr = 0;
    state.fadeFactor = 0;
    return;
  }

  let best = null;
  let bestStr = 0;
  const effFreq = state.freqKhz;

  for (const c of RF_CARRIERS) {
    if (c.band !== state.band) continue;
    const diff = Math.abs(effFreq - c.freqKhz);
    if (diff > c.bwKhz) continue;
    let spectral = Math.max(0, 1 - diff / c.bwKhz);
    spectral = spectral * spectral * (3 - 2 * spectral);

    const nightMod = state.band === 'SW'
      ? (state.isNight ? (1 + c.nightBoost) : (1 - Math.max(0, c.nightBoost * 0.5)))
      : (state.isNight ? 1.15 : 0.92);

    const modeMatch = c.mode === state.mode
      ? 1.0
      : ((c.mode === 'USB' || c.mode === 'LSB') && (state.mode === 'USB' || state.mode === 'LSB') ? 0.65 : 0.72);

    const slowFade = 0.76 + 0.24 * Math.sin(nowSec * 0.45 + c.freqKhz * 0.01 + clk.minutesOfDay * 0.15);
    const str = Math.max(0, Math.min(1, c.power * spectral * nightMod * modeMatch * slowFade));
    if (str > bestStr) {
      bestStr = str;
      best = c;
      state.fadeFactor = slowFade;
    }
  }

  state.carrier = best;
  if (best) {
    const isSsb = state.mode === 'USB' || state.mode === 'LSB';
    const bfoPenalty = isSsb ? Math.min(0.45, Math.abs(state.bfoKhz) * 0.14) : 0;
    state.bfoErrorKhz = (effFreq - best.freqKhz) * 0.2 + state.bfoKhz;
    state.quality = Math.max(0, Math.min(1, bestStr - bfoPenalty));
    state.snr = Math.round(4 + state.quality * 38);
  } else {
    state.bfoErrorKhz = state.bfoKhz;
    state.quality = 0;
    state.snr = Math.round(3 + Math.random() * 4);
    state.fadeFactor = 0.78 + 0.22 * Math.sin(nowSec * 0.35);
  }
}

function renderUi() {
  const b = BANDS[state.band];
  el.shell.classList.toggle('is-off', !state.isOn);
  el.powerLed.classList.toggle('on', state.isOn);
  el.btnPower.classList.toggle('active', state.isOn);

  el.bandReadout.textContent = state.band;
  el.modeReadout.textContent = state.mode;
  el.btnBandMw.classList.toggle('active', state.band === 'MW');
  el.btnBandSw.classList.toggle('active', state.band === 'SW');

  document.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === state.mode);
  });

  if (state.isOn) {
    el.freqDisplay.textContent = state.band === 'SW'
      ? (state.freqKhz / 1000).toFixed(3)
      : String(state.freqKhz);
  } else {
    el.freqDisplay.textContent = state.band === 'SW' ? '--.---' : '----';
  }
  el.freqUnit.textContent = b.unit;

  const pct = ((state.freqKhz - b.min) / (b.max - b.min)) * 100;
  el.dialNeedle.style.left = `${Math.max(0, Math.min(100, pct))}%`;
  el.sliderTune.value = String(state.freqKhz);

  el.bfoReadout.textContent = `${state.bfoKhz >= 0 ? '+' : ''}${state.bfoKhz.toFixed(2)} kHz`;
  el.sliderBfo.value = String(state.bfoKhz);
  el.volReadout.textContent = `VOL: ${state.volume}%`;
  el.btnMute.textContent = state.muted ? 'SOM: MUDO' : 'SOM: ON';
  el.fadeReadout.textContent = `FADE: ${Math.round(state.fadeFactor * 100)}%`;

  if (state.isOn && state.carrier && state.quality > 0.25) {
    const ct = state.carrier.carrierType;
    el.carrierBadge.textContent = ct === 'none' ? 'PORTADORA AM' : `SINAL: ${ct.toUpperCase()}`;
    el.carrierBadge.className = 'tag carrier live';
  } else {
    el.carrierBadge.textContent = state.isOn ? 'SEM PORTADORA' : 'DESLIGADO';
    el.carrierBadge.className = 'tag carrier';
  }

  const meterDeg = state.isOn ? (-46 + state.quality * 92 + (Math.random() - 0.5) * 4) : -46;
  el.smeterNeedle.style.transform = `translateX(-50%) rotate(${meterDeg.toFixed(1)}deg)`;
  el.snrReadout.textContent = state.isOn ? `SNR ${state.snr} dB` : 'SNR -- dB';
}

function publishSnapshot() {
  const c = state.carrier;
  const activeData = Boolean(state.isOn && c && state.quality > 0.25 && c.carrierType !== 'none');
  publishRfAudioSnapshot({
    isOn: state.isOn,
    band: state.band,
    freqKhz: state.freqKhz,
    mode: state.mode,
    bfoKhz: state.bfoKhz,
    snr: state.snr,
    quality: state.quality,
    hasDataCarrier: activeData,
    carrierType: activeData ? c.carrierType : 'none',
    payloadId: activeData ? c.payloadId : null
  });
}

// --- Eventos ---
el.btnPower.addEventListener('click', () => {
  audio.init();
  state.isOn = !state.isOn;
  savePrefs();
  renderUi();
  publishSnapshot();
});

el.btnBandMw.addEventListener('click', () => {
  audio.init();
  if (state.band === 'MW') return;
  state.band = 'MW';
  state.freqKhz = BANDS.MW.defaultFreq;
  buildDialTicks();
  savePrefs();
  renderUi();
  publishSnapshot();
});

el.btnBandSw.addEventListener('click', () => {
  audio.init();
  if (state.band === 'SW') return;
  state.band = 'SW';
  state.freqKhz = BANDS.SW.defaultFreq;
  buildDialTicks();
  savePrefs();
  renderUi();
  publishSnapshot();
});

document.querySelectorAll('[data-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    audio.init();
    state.mode = btn.dataset.mode;
    savePrefs();
    renderUi();
    publishSnapshot();
  });
});

el.sliderTune.addEventListener('input', (e) => {
  audio.init();
  state.freqKhz = clampFreq(state.band, Number(e.target.value));
  savePrefs();
  renderUi();
});

document.querySelectorAll('[data-step]').forEach((btn) => {
  btn.addEventListener('click', () => {
    audio.init();
    state.freqKhz = clampFreq(state.band, state.freqKhz + Number(btn.dataset.step));
    savePrefs();
    renderUi();
  });
});

el.dialWindow.addEventListener('pointerdown', (e) => {
  audio.init();
  const move = (ev) => {
    const rect = el.dialWindow.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const b = BANDS[state.band];
    state.freqKhz = clampFreq(state.band, b.min + ratio * (b.max - b.min));
    savePrefs();
    renderUi();
  };
  move(e);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true });
});

el.sliderBfo.addEventListener('input', (e) => {
  audio.init();
  state.bfoKhz = Number(e.target.value);
  savePrefs();
  renderUi();
});

el.btnBfoZero.addEventListener('click', () => {
  audio.init();
  state.bfoKhz = 0;
  savePrefs();
  renderUi();
});

el.sliderVol.addEventListener('input', (e) => {
  audio.init();
  state.volume = Number(e.target.value);
  savePrefs();
  renderUi();
});

el.btnMute.addEventListener('click', () => {
  audio.init();
  state.muted = !state.muted;
  savePrefs();
  renderUi();
});

// --- Loop ---
let lastPub = 0;
function loop(ts) {
  const nowSec = ts / 1000;
  evaluateSignal(nowSec);
  audio.update(nowSec);
  renderUi();
  if (ts - lastPub >= 450) {
    lastPub = ts;
    publishSnapshot();
  }
  requestAnimationFrame(loop);
}

buildDialTicks();
evaluateSignal(0);
renderUi();
publishSnapshot();
requestAnimationFrame(loop);
