(() => {
  'use strict';

  const STEM_DEFS = [
    { key: 'drums', url: './assets/drums.m4a' },
    { key: 'stem1', url: './assets/stem1.m4a' },
    { key: 'stem2', url: './assets/stem2.m4a' },
    { key: 'stem3', url: './assets/stem3.m4a' },
    { key: 'stem4', url: './assets/stem4.m4a' },
    { key: 'stem5', url: './assets/stem5.m4a' },
    { key: 'lead', url: './assets/lead.m4a' }
  ];

  class DarktimeAudioEngine {
    constructor() {
      this.ctx = null;
      this.analyser = null;
      this.masterGain = null;
      this.mechGain = null;
      this.stemSum = null;

      this.highpass = null;
      this.warmth = null;
      this.lowpass = null;
      this.shaper = null;
      this.noiseGain = null;
      this.noiseSource = null;

      this.lfoOsc = null;
      this.lfoGain = null;

      this.buffers = {};
      this.sources = {};
      this.stemGains = {};
      this.mutedStems = new Set();
      this.unlockedStems = new Set();
      this._rawPromises = null;

      this.started = false;
      this.starting = false;
      this.usingFallback = false;
      this.currentFormat = 'digital';
      this.baseSpeed = 1.0;
      this.masterVolume = 0.92;
      this.isMasterMuted = false;

      this._eightTrackTimer = null;
      this._vinylTimer = null;
    }

    preload() {
      if (this._rawPromises) return this._rawPromises;
      this._rawPromises = {};
      for (const def of STEM_DEFS) {
        this._rawPromises[def.key] = fetch(def.url)
          .then((res) => {
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.arrayBuffer();
          })
          .catch(() => null);
      }
      return this._rawPromises;
    }

    async wake() {
      if (this.started || this.starting) {
        if (this.ctx && this.ctx.state === 'suspended') {
          await this.ctx.resume();
        }
        return;
      }

      this.starting = true;
      this.preload();
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }

      this._buildMasterGraph();
      await this._loadAllStems();
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      this._startSynchronizedLoops();
      this.setFormat(this.currentFormat);

      this.started = true;
      this.starting = false;
    }

    _buildMasterGraph() {
      const ctx = this.ctx;

      this.stemSum = ctx.createGain();
      this.stemSum.gain.value = 0.65;

      this.highpass = ctx.createBiquadFilter();
      this.highpass.type = 'highpass';
      this.highpass.frequency.value = 20;

      this.warmth = ctx.createBiquadFilter();
      this.warmth.type = 'peaking';
      this.warmth.frequency.value = 180;
      this.warmth.Q.value = 0.9;
      this.warmth.gain.value = 0;

      this.lowpass = ctx.createBiquadFilter();
      this.lowpass.type = 'lowpass';
      this.lowpass.frequency.value = 20000;
      this.lowpass.Q.value = 0.7;

      this.shaper = ctx.createWaveShaper();
      this.shaper.curve = this._makeLinearCurve();
      this.shaper.oversample = '2x';

      this.mechGain = ctx.createGain();
      this.mechGain.gain.value = 1.0;

      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = this.isMasterMuted ? 0 : this.masterVolume;

      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.smoothingTimeConstant = 0.72;

      // Noise floor generator (for cassette / 8-track)
      this.noiseGain = ctx.createGain();
      this.noiseGain.gain.value = 0;
      this.noiseSource = ctx.createBufferSource();
      this.noiseSource.buffer = this._createNoiseBuffer(ctx, 3.0);
      this.noiseSource.loop = true;
      this.noiseSource.connect(this.noiseGain);
      this.noiseSource.start();

      // Shared LFO for synchronized tape/vinyl pitch drift
      this.lfoOsc = ctx.createOscillator();
      this.lfoOsc.type = 'sine';
      this.lfoOsc.frequency.value = 0.45;
      this.lfoGain = ctx.createGain();
      this.lfoGain.gain.value = 0;
      this.lfoOsc.connect(this.lfoGain);
      this.lfoOsc.start();

      // Signal chain
      this.stemSum.connect(this.highpass);
      this.noiseGain.connect(this.highpass);
      this.highpass.connect(this.warmth);
      this.warmth.connect(this.lowpass);
      this.lowpass.connect(this.shaper);
      this.shaper.connect(this.mechGain);
      this.mechGain.connect(this.masterGain);
      this.masterGain.connect(this.analyser);
      this.analyser.connect(ctx.destination);
    }

    async _loadAllStems() {
      const rawMap = this.preload();
      const results = await Promise.all(
        STEM_DEFS.map(async (def) => {
          try {
            const arr = await rawMap[def.key];
            if (!arr) throw new Error('Fetch failed');
            const decoded = await this.ctx.decodeAudioData(arr.slice(0));
            return { key: def.key, buffer: decoded, fallback: false };
          } catch (_err) {
            return {
              key: def.key,
              buffer: this._synthesizeFallbackStem(def.key),
              fallback: true
            };
          }
        })
      );

      for (const item of results) {
        this.buffers[item.key] = item.buffer;
        if (item.fallback) {
          this.usingFallback = true;
        }
      }
    }

    _startSynchronizedLoops() {
      const ctx = this.ctx;
      const startTime = ctx.currentTime + 0.05;

      for (const def of STEM_DEFS) {
        const gainNode = ctx.createGain();
        gainNode.gain.setValueAtTime(0, ctx.currentTime);
        gainNode.connect(this.stemSum);
        this.stemGains[def.key] = gainNode;

        const src = ctx.createBufferSource();
        src.buffer = this.buffers[def.key];
        src.loop = true;
        src.playbackRate.setValueAtTime(this.baseSpeed, ctx.currentTime);
        this.lfoGain.connect(src.playbackRate);
        src.connect(gainNode);
        src.start(startTime);

        this.sources[def.key] = src;
      }

      // Fade in any stems unlocked while buffers were still decoding
      for (const key of this.unlockedStems) {
        this.fadeInStem(key, 1.0);
      }
    }

    fadeInStem(key, durationSec = 1.1) {
      this.unlockedStems.add(key);
      if (!this.ctx || !this.stemGains[key]) return;
      const now = this.ctx.currentTime;
      const target = this.mutedStems.has(key) ? 0 : 1;
      const g = this.stemGains[key].gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(target, now + durationSec);
    }

    toggleStemMute(stemKey) {
      if (!this.stemGains[stemKey] || !this.ctx) return false;
      const now = this.ctx.currentTime;
      const g = this.stemGains[stemKey].gain;

      if (this.mutedStems.has(stemKey)) {
        this.mutedStems.delete(stemKey);
        g.setTargetAtTime(1.0, now, 0.04);
        return false;
      } else {
        this.mutedStems.add(stemKey);
        g.setTargetAtTime(0.0, now, 0.04);
        return true;
      }
    }

    setMasterVolume(norm) {
      const clamped = Math.max(0, Math.min(1, norm));
      this.masterVolume = clamped;
      if (!this.ctx || !this.masterGain) return;
      const target = this.isMasterMuted ? 0 : clamped;
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.02);
    }

    toggleMasterMute() {
      this.isMasterMuted = !this.isMasterMuted;
      if (this.ctx && this.masterGain) {
        const target = this.isMasterMuted ? 0 : this.masterVolume;
        this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.02);
      }
      return this.isMasterMuted;
    }

    setSpeed(rate) {
      const clamped = Math.max(0.7, Math.min(1.15, rate));
      this.baseSpeed = clamped;
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      for (const def of STEM_DEFS) {
        const src = this.sources[def.key];
        if (src) {
          src.playbackRate.setTargetAtTime(clamped, now, 0.02);
        }
      }
    }

    setFormat(format) {
      this.currentFormat = format;
      this._clearFormatTimers();
      if (!this.ctx) return;

      const now = this.ctx.currentTime;
      const tau = 0.06;

      if (format === 'digital') {
        this.highpass.frequency.setTargetAtTime(20, now, tau);
        this.warmth.gain.setTargetAtTime(0, now, tau);
        this.lowpass.frequency.setTargetAtTime(20000, now, tau);
        this.shaper.curve = this._makeLinearCurve();
        this.noiseGain.gain.setTargetAtTime(0, now, tau);
        this.lfoGain.gain.setTargetAtTime(0, now, tau);
      } else if (format === 'cassette') {
        this.highpass.frequency.setTargetAtTime(42, now, tau);
        this.warmth.frequency.setTargetAtTime(180, now, tau);
        this.warmth.gain.setTargetAtTime(3.2, now, tau);
        this.lowpass.frequency.setTargetAtTime(7500, now, tau);
        this.shaper.curve = this._makeSaturationCurve(2.4);
        this.noiseGain.gain.setTargetAtTime(0.012, now, tau);
        this.lfoOsc.frequency.setTargetAtTime(0.45, now, tau);
        this.lfoGain.gain.setTargetAtTime(0.007, now, tau);
      } else if (format === 'eighttrack') {
        this.highpass.frequency.setTargetAtTime(110, now, tau);
        this.warmth.frequency.setTargetAtTime(420, now, tau);
        this.warmth.gain.setTargetAtTime(1.5, now, tau);
        this.lowpass.frequency.setTargetAtTime(5800, now, tau);
        this.shaper.curve = this._makeSaturationCurve(3.1);
        this.noiseGain.gain.setTargetAtTime(0.022, now, tau);
        this.lfoOsc.frequency.setTargetAtTime(0.32, now, tau);
        this.lfoGain.gain.setTargetAtTime(0.004, now, tau);

        this._eightTrackTimer = setInterval(() => {
          this._triggerEightTrackChunk();
        }, 18000);
      } else if (format === 'vinyl') {
        this.highpass.frequency.setTargetAtTime(32, now, tau);
        this.warmth.frequency.setTargetAtTime(160, now, tau);
        this.warmth.gain.setTargetAtTime(1.6, now, tau);
        this.lowpass.frequency.setTargetAtTime(11500, now, tau);
        this.shaper.curve = this._makeSaturationCurve(1.4);
        this.noiseGain.gain.setTargetAtTime(0.004, now, tau);
        this.lfoOsc.frequency.setTargetAtTime(0.55, now, tau); // ~33 1/3 RPM
        this.lfoGain.gain.setTargetAtTime(0.0055, now, tau);

        this._scheduleVinylPop();
      }
    }

    _clearFormatTimers() {
      if (this._eightTrackTimer) {
        clearInterval(this._eightTrackTimer);
        this._eightTrackTimer = null;
      }
      if (this._vinylTimer) {
        clearTimeout(this._vinylTimer);
        this._vinylTimer = null;
      }
    }

    _triggerEightTrackChunk() {
      if (!this.ctx || this.currentFormat !== 'eighttrack') return;
      const now = this.ctx.currentTime;

      // Split-second mechanical volume dip
      const g = this.mechGain.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(1.0, now);
      g.linearRampToValueAtTime(0.14, now + 0.025);
      g.setValueAtTime(0.14, now + 0.11);
      g.linearRampToValueAtTime(1.0, now + 0.22);

      // Brief low-end mechanical thump
      const osc = this.ctx.createOscillator();
      const thumpGain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(88, now);
      osc.frequency.exponentialRampToValueAtTime(32, now + 0.09);

      thumpGain.gain.setValueAtTime(0.32, now);
      thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

      osc.connect(thumpGain);
      thumpGain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.12);
    }

    _scheduleVinylPop() {
      if (this.currentFormat !== 'vinyl') return;
      const delayMs = 350 + Math.random() * 1400;
      this._vinylTimer = setTimeout(() => {
        this._emitVinylDustPop();
        this._scheduleVinylPop();
      }, delayMs);
    }

    _emitVinylDustPop() {
      if (!this.ctx || this.currentFormat !== 'vinyl') return;
      const len = Math.floor(this.ctx.sampleRate * 0.006);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      const amp = 0.04 + Math.random() * 0.08;
      data[0] = amp;
      data[1] = -amp * 0.6;
      for (let i = 2; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * amp * Math.exp(-i / 18);
      }

      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 1800;
      src.connect(hp);
      hp.connect(this.masterGain);
      src.start();
    }

    _createNoiseBuffer(ctx, seconds) {
      const len = Math.floor(ctx.sampleRate * seconds);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let b0 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.96 * b0 + white * 0.04;
        data[i] = white * 0.45 + b0 * 0.55;
      }
      return buf;
    }

    _makeLinearCurve() {
      const curve = new Float32Array(256);
      for (let i = 0; i < 256; i++) {
        curve[i] = (i * 2) / 255 - 1;
      }
      return curve;
    }

    _makeSaturationCurve(amount) {
      const n = 512;
      const curve = new Float32Array(n);
      const k = amount;
      for (let i = 0; i < n; i++) {
        const x = (i * 2) / (n - 1) - 1;
        curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
      }
      return curve;
    }

    /**
     * Lightweight Web Audio synthesizer fallback loop generator (8.0s / 4 bars @ 120 BPM)
     * Ensures all 6 stems stay phase-locked if local .m4a files are absent.
     */
    _synthesizeFallbackStem(key) {
      const sr = this.ctx.sampleRate;
      const duration = 8.0; // 16 beats @ 120 BPM
      const len = Math.floor(sr * duration);
      const buf = this.ctx.createBuffer(1, len, sr);
      const out = buf.getChannelData(0);
      const beatSec = 0.5;

      if (key === 'drums') {
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const beatPos = t % beatSec;
          const step16 = Math.floor(t / (beatSec / 4)) % 16;
          let s = 0;
          // Kick on 1 & 3 (and syncopated 11)
          if (step16 % 4 === 0 || step16 === 10) {
            const kt = t % (beatSec / 4);
            const freq = 110 * Math.exp(-kt * 26) + 42;
            s += Math.sin(2 * Math.PI * freq * kt) * Math.exp(-kt * 14) * 0.48;
          }
          // Snare on 2 & 4
          if (step16 === 4 || step16 === 12) {
            const st = t % (beatSec / 4);
            s += ((Math.random() * 2 - 1) * Math.exp(-st * 22)) * 0.28;
          }
          // Crisp 16th hat
          const ht = beatPos % (beatSec / 4);
          s += ((Math.random() * 2 - 1) * Math.exp(-ht * 55)) * 0.08;
          out[i] = s;
        }
      } else if (key === 'stem1') {
        // Sub-bass drone (D2 -> Bb1 -> C2 -> A1)
        const freqs = [73.42, 73.42, 58.27, 65.41];
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const bar = Math.floor(t / 2.0) % 4;
          const f = freqs[bar];
          const phase = (t * f) % 1;
          const tri = 4 * Math.abs(phase - 0.5) - 1;
          out[i] = (Math.sin(2 * Math.PI * f * t) * 0.7 + tri * 0.3) * 0.32;
        }
      } else if (key === 'stem2') {
        // Hollow dark fifth pad
        const roots = [146.83, 146.83, 116.54, 130.81];
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const bar = Math.floor(t / 2.0) % 4;
          const f = roots[bar];
          const env = 0.55 + 0.45 * Math.sin(2 * Math.PI * (t / 2.0) - Math.PI / 2);
          const v1 = Math.sin(2 * Math.PI * f * t);
          const v2 = Math.sin(2 * Math.PI * (f * 1.498) * t) * 0.65;
          out[i] = (v1 + v2) * env * 0.14;
        }
      } else if (key === 'stem3') {
        // Cold 8th-note minor arpeggio
        const arp = [293.66, 349.23, 440.0, 523.25, 440.0, 349.23, 329.63, 293.66];
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const step = Math.floor(t / 0.25) % arp.length;
          const nt = t % 0.25;
          const f = arp[step];
          const saw = 2 * ((t * f) % 1) - 1;
          out[i] = saw * Math.exp(-nt * 9.5) * 0.14;
        }
      } else if (key === 'stem4') {
        // Counter-melody bell
        const notes = [587.33, 0, 523.25, 440.0, 466.16, 0, 440.0, 349.23];
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const step = Math.floor(t / 1.0) % notes.length;
          const f = notes[step];
          if (f > 0) {
            const nt = t % 1.0;
            const mod = Math.sin(2 * Math.PI * f * 2 * t) * 1.2 * Math.exp(-nt * 6);
            out[i] = Math.sin(2 * Math.PI * f * t + mod) * Math.exp(-nt * 4.5) * 0.16;
          }
        }
      } else if (key === 'stem5' || key === 'lead') {
        // Lead melody
        const lead = [
          587.33, 659.25, 698.46, 587.33,
          880.0, 783.99, 698.46, 659.25,
          587.33, 523.25, 466.16, 523.25,
          587.33, 440.0, 392.0, 440.0
        ];
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const step = Math.floor(t / 0.5) % lead.length;
          const nt = t % 0.5;
          const f = lead[step];
          const sq = Math.sin(2 * Math.PI * f * t) >= 0 ? 1 : -1;
          const env = Math.min(1, nt * 40) * Math.exp(-nt * 4.2);
          out[i] = (sq * 0.45 + Math.sin(2 * Math.PI * f * t) * 0.55) * env * 0.16;
        }
      }

      return buf;
    }

    getTimeDomainData(targetArray) {
      if (!this.analyser) return false;
      this.analyser.getByteTimeDomainData(targetArray);
      return true;
    }
  }

  window.DarktimeAudio = new DarktimeAudioEngine();
})();
