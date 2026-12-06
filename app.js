(() => {
  'use strict';

  // 5 irregular straight-edged polygons that tile [0..100] x [0..100] with zero gaps
  const SHARDS = [
    {
      id: 0,
      stemKey: 'stem1',
      cue: 'THAT SOUNDS DOPE...',
      points: [[0, 0], [54, 0], [38, 42], [0, 62]]
    },
    {
      id: 1,
      stemKey: 'stem2',
      cue: 'KEEP GOING',
      points: [[54, 0], [100, 0], [100, 36], [66, 58], [38, 42]]
    },
    {
      id: 2,
      stemKey: 'stem3',
      cue: 'NOW WE\'RE COOKING',
      points: [[100, 36], [100, 100], [46, 100], [66, 58]]
    },
    {
      id: 3,
      stemKey: 'stem4',
      cue: 'ALMOST THERE',
      points: [[0, 62], [38, 42], [46, 100], [0, 100]]
    },
    {
      id: 4,
      stemKey: 'stem5',
      cue: 'PLAY WITH IT',
      points: [[38, 42], [66, 58], [46, 100]]
    }
  ];

  // Visual order in tray (non-sequential so placement feels deliberate)
  const TRAY_ORDER = [3, 1, 4, 0, 2];
  const BEAT_PACE_MS = 4500;

  const targetFrame = document.getElementById('target-frame');
  const coverGhost = document.getElementById('cover-ghost');
  const fallbackGhost = document.getElementById('fallback-ghost');
  const slotGuides = document.getElementById('slot-guides');
  const snappedLayer = document.getElementById('snapped-layer');
  const coverFinal = document.getElementById('cover-final');
  const stemRegions = document.getElementById('stem-regions');

  const puzzleStage = document.getElementById('puzzle-stage');
  const shardTray = document.getElementById('shard-tray');
  const transientVoid = document.getElementById('transient-void');
  const unmuteBtn = document.getElementById('unmute-btn');
  const cueText = document.getElementById('cue-text');
  const postPuzzleTier = document.getElementById('post-puzzle-tier');

  const formatBtns = Array.from(document.querySelectorAll('.format-btn'));
  const speedTrack = document.getElementById('speed-track');
  const speedThumb = document.getElementById('speed-thumb');
  const speedReadout = document.getElementById('speed-readout');
  const bandcampToggle = document.getElementById('bandcamp-toggle');
  const bandcampSlot = document.getElementById('bandcamp-slot');
  const bandcampIframe = document.getElementById('bandcamp-iframe');

  const volTrack = document.getElementById('vol-track');
  const volThumb = document.getElementById('vol-thumb');
  const volReadout = document.getElementById('vol-readout');
  const muteAllBtn = document.getElementById('mute-all-btn');

  const waveformCanvas = document.getElementById('waveform-canvas');
  const waveCtx = waveformCanvas.getContext('2d');

  let sourceDrawable = null;
  let coverFinalAvailable = true;
  let activeUnlockIndex = 0; // 0..4 sequential unlock
  let isNextShardReady = true;
  let audioAwoken = false;
  let allLocked = false;
  let completed = false;
  let finaleTextLocked = false;
  let cueTimeout = null;
  let nudgeTimeout = null;
  let keyHintTimeout = null;

  const trayElements = new Map();
  const guidePolygons = new Map();
  const snappedCanvases = new Map();
  const regionPolygons = new Map();

  /* =========================================================
     INIT & IMAGE LOADING
     ========================================================= */
  function init() {
    window.DarktimeAudio.preload();
    loadCoverAssets().then((drawable) => {
      sourceDrawable = drawable;
      buildSlotGuides();
      buildShards();
      buildPostStemRegions();
      setShardAwake(-1);
    });

    initUnmuteButton();
    initMuteAllButton();
    initVolumeFader();
    initSpeedFader();
    initFormatButtons();
    initBandcampToggle();
    startWaveformLoop();
  }

  function initUnmuteButton() {
    unmuteBtn.addEventListener('click', () => {
      ensureAudioAwake();
      unmuteBtn.hidden = true;
      setShardAwake(-1);
      isNextShardReady = false;
      showCue('DRUMS AWAKE', 3000);
      setTimeout(() => {
        if (activeUnlockIndex === 0 && !completed) {
          isNextShardReady = true;
          setShardAwake(0);
          showCue('TOUCH THE SHARD', 4500);
        }
      }, 3800);
    });
  }

  function initMuteAllButton() {
    muteAllBtn.addEventListener('click', () => {
      const muted = window.DarktimeAudio.toggleMasterMute();
      muteAllBtn.classList.toggle('is-muted', muted);
      muteAllBtn.setAttribute('aria-pressed', String(muted));
      muteAllBtn.textContent = muted ? 'MUTED' : 'MUTE';
    });
  }

  function loadCoverAssets() {
    return new Promise((resolve) => {
      const cleanImg = new Image();
      cleanImg.onload = () => {
        resolve(cleanImg);
      };
      cleanImg.onerror = () => {
        coverGhost.style.display = 'none';
        const fallbackCanvas = createFallbackPatternCanvas(512);
        fallbackGhost.width = 512;
        fallbackGhost.height = 512;
        fallbackGhost.style.display = 'block';
        fallbackGhost.getContext('2d').drawImage(fallbackCanvas, 0, 0);
        resolve(fallbackCanvas);
      };
      cleanImg.src = './assets/cover_clean.png';

      coverFinal.addEventListener('error', () => {
        coverFinalAvailable = false;
      });
    });
  }

  function createFallbackPatternCanvas(size) {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#090909';
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = '#e6e2d3';
    ctx.lineWidth = 1;

    // Minimalist architectural sigil fallback when cover_clean.png is absent
    const center = size / 2;
    for (let r = 48; r <= 220; r += 34) {
      ctx.strokeRect(center - r, center - r, r * 2, r * 2);
    }
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(size, size);
    ctx.moveTo(size, 0);
    ctx.lineTo(0, size);
    ctx.moveTo(center, 0);
    ctx.lineTo(center, size);
    ctx.moveTo(0, center);
    ctx.lineTo(size, center);
    ctx.stroke();

    return c;
  }

  /* =========================================================
     GEOMETRY & CANVAS SLICING
     ========================================================= */
  function polygonCentroid(points) {
    let x = 0;
    let y = 0;
    for (const p of points) {
      x += p[0];
      y += p[1];
    }
    return [x / points.length, y / points.length];
  }

  function polygonBounds(points) {
    let minX = 100;
    let minY = 100;
    let maxX = 0;
    let maxY = 0;
    for (const [x, y] of points) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
  }

  function buildSlotGuides() {
    const svgNS = 'http://www.w3.org/2000/svg';
    slotGuides.innerHTML = '';
    for (const shard of SHARDS) {
      const poly = document.createElementNS(svgNS, 'polygon');
      poly.setAttribute('points', shard.points.map((p) => p.join(',')).join(' '));
      slotGuides.appendChild(poly);
      guidePolygons.set(shard.id, poly);
    }
  }

  function buildShards() {
    shardTray.innerHTML = '';
    snappedLayer.innerHTML = '';

    // Build snapped full-frame canvases
    for (const shard of SHARDS) {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 512;
      c.className = 'snapped-shard-canvas';
      renderSnappedShard(c, shard.points);
      snappedLayer.appendChild(c);
      snappedCanvases.set(shard.id, c);
    }

    // Build tray buttons in shuffled TRAY_ORDER
    for (const id of TRAY_ORDER) {
      const shard = SHARDS[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tray-shard';
      btn.dataset.shardId = String(id);
      btn.setAttribute('aria-label', `Artifact shard ${id + 1}`);

      const c = document.createElement('canvas');
      c.width = 140;
      c.height = 140;
      renderTrayShard(c, shard.points);
      btn.appendChild(c);

      btn.addEventListener('pointerdown', (e) => onShardPointerDown(e, shard, btn));
      shardTray.appendChild(btn);
      trayElements.set(id, btn);
    }
  }

  function renderSnappedShard(canvas, points) {
    const ctx = canvas.getContext('2d');
    const size = canvas.width;
    ctx.clearRect(0, 0, size, size);

    ctx.save();
    ctx.beginPath();
    points.forEach(([px, py], idx) => {
      const x = (px / 100) * size;
      const y = (py / 100) * size;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(sourceDrawable, 0, 0, size, size);
    ctx.restore();

    ctx.strokeStyle = 'rgba(230, 226, 211, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    points.forEach(([px, py], idx) => {
      const x = (px / 100) * size;
      const y = (py / 100) * size;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.stroke();
  }

  function renderTrayShard(canvas, points) {
    const ctx = canvas.getContext('2d');
    const size = canvas.width;
    const pad = 10;
    const b = polygonBounds(points);
    const scale = (size - pad * 2) / Math.max(b.w, b.h);
    const offsetX = (size - b.w * scale) / 2 - b.minX * scale;
    const offsetY = (size - b.h * scale) / 2 - b.minY * scale;

    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    points.forEach(([px, py], idx) => {
      const x = px * scale + offsetX;
      const y = py * scale + offsetY;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.clip();

    // Draw full source image transformed into tray shard space
    ctx.drawImage(sourceDrawable, offsetX, offsetY, 100 * scale, 100 * scale);
    ctx.restore();

    ctx.strokeStyle = '#e6e2d3';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    points.forEach(([px, py], idx) => {
      const x = px * scale + offsetX;
      const y = py * scale + offsetY;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.stroke();
  }

  /* =========================================================
     PACED SHARD INTERACTION (DRAG-SNAP + TAP-TO-PLACE)
     ========================================================= */
  function setShardAwake(id) {
    for (const [sid, el] of trayElements.entries()) {
      el.classList.toggle('is-awake', sid === id);
    }
    for (const [sid, poly] of guidePolygons.entries()) {
      poly.classList.toggle('is-target-active', sid === id);
    }
  }

  function triggerShudder(el) {
    el.classList.remove('is-shudder');
    void el.offsetWidth;
    el.classList.add('is-shudder');
    showCue('WAIT FOR THE BEAT');
  }

  async function ensureAudioAwake() {
    if (!audioAwoken) {
      audioAwoken = true;
      window.DarktimeAudio.fadeInStem('drums', 1.0);
    }
    await window.DarktimeAudio.wake();
  }

  function onShardPointerDown(e, shard, btn) {
    if (completed) return;
    if (btn.classList.contains('is-placed')) return;

    // Must press UNMUTE ME before shards wake
    if (!audioAwoken) {
      btn.classList.remove('is-shudder');
      void btn.offsetWidth;
      btn.classList.add('is-shudder');
      return;
    }

    // Dormant or pacing-locked shard: shudder 2px
    if (!isNextShardReady || shard.id !== activeUnlockIndex) {
      triggerShudder(btn);
      return;
    }

    e.preventDefault();
    ensureAudioAwake();

    const startX = e.clientX;
    const startY = e.clientY;
    let moved = false;

    const frameRect = targetFrame.getBoundingClientRect();
    const proxySize = Math.round(frameRect.width * 0.48);
    const proxy = document.createElement('canvas');
    proxy.width = proxySize;
    proxy.height = proxySize;
    proxy.className = 'drag-proxy';
    renderTrayShard(proxy, shard.points);
    proxy.style.left = `${startX}px`;
    proxy.style.top = `${startY}px`;
    document.body.appendChild(proxy);
    btn.classList.add('is-dragging');

    const [cxPct, cyPct] = polygonCentroid(shard.points);
    const targetX = frameRect.left + (cxPct / 100) * frameRect.width;
    const targetY = frameRect.top + (cyPct / 100) * frameRect.height;
    const snapRadius = Math.max(68, frameRect.width * 0.28);

    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.hypot(dx, dy) > 8) moved = true;
      proxy.style.left = `${ev.clientX}px`;
      proxy.style.top = `${ev.clientY}px`;
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      proxy.remove();
      btn.classList.remove('is-dragging');
    };

    const onUp = (ev) => {
      const distToTarget = Math.hypot(ev.clientX - targetX, ev.clientY - targetY);
      const insideFrame =
        ev.clientX >= frameRect.left - 24 &&
        ev.clientX <= frameRect.right + 24 &&
        ev.clientY >= frameRect.top - 24 &&
        ev.clientY <= frameRect.bottom + 24;

      cleanup();

      // Tap-to-place OR generous magnetic snap
      if (!moved || distToTarget <= snapRadius || insideFrame) {
        snapShard(shard, btn);
      }
    };

    const onCancel = () => {
      cleanup();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  }

  function snapShard(shard, btn) {
    btn.classList.remove('is-awake');
    btn.classList.add('is-placed');

    const guide = guidePolygons.get(shard.id);
    if (guide) {
      guide.classList.remove('is-target-active');
      guide.classList.add('is-locked');
    }

    if (nudgeTimeout) {
      clearTimeout(nudgeTimeout);
      nudgeTimeout = null;
    }

    const snapped = snappedCanvases.get(shard.id);
    if (snapped) {
      snapped.classList.add('is-visible');
    }

    const region = regionPolygons.get(shard.id);
    if (region) {
      region.classList.add('is-unlocked');
    }

    window.DarktimeAudio.fadeInStem(shard.stemKey, 1.15);

    // Mini-tutorial after first shard locks so they know shards can be toggled
    if (shard.id === 0) {
      showCue('TAP A LOCKED SHARD TO MUTE / UNMUTE', 3800);
    }

    activeUnlockIndex += 1;

    if (activeUnlockIndex >= SHARDS.length) {
      allLocked = true;
      isNextShardReady = false;
      setShardAwake(-1);
      checkKeyTurn();
      return;
    }

    // Bar-by-bar pacing before next shard wakes
    const expectedIndex = activeUnlockIndex;
    isNextShardReady = false;
    setShardAwake(-1);
    setTimeout(() => {
      isNextShardReady = true;
      setShardAwake(expectedIndex);
      nudgeTimeout = setTimeout(() => {
        if (activeUnlockIndex === expectedIndex && !completed) {
          showCue('TOUCH THE NEXT SHARD', 3200);
        }
      }, 4200);
    }, BEAT_PACE_MS);
  }

  function allStemsActive() {
    return SHARDS.every((s) => !window.DarktimeAudio.mutedStems.has(s.stemKey));
  }

  function checkKeyTurn() {
    if (!allLocked || completed) return;

    if (allStemsActive()) {
      if (keyHintTimeout) {
        clearTimeout(keyHintTimeout);
        keyHintTimeout = null;
      }
      completeAssembly();
      return;
    }

    if (!keyHintTimeout) {
      keyHintTimeout = setTimeout(() => {
        keyHintTimeout = null;
        if (allLocked && !completed && !allStemsActive()) {
          showCue('ACTIVATE ALL TRACKS AT ONCE TO TURN THE KEY', 5000);
        }
      }, 5000);
    }
  }

  function completeAssembly() {
    completed = true;
    isNextShardReady = false;

    // Let the 5th shard sit on its own before the finale
    showCue('WELCOME TO DARKTIME', 4000);

    setTimeout(() => {
      targetFrame.classList.add('is-glowing');
    }, 4500);

    // Bring in cover_final + lead line together after the frame glow
    setTimeout(() => {
      targetFrame.classList.remove('is-glowing');
      if (coverFinalAvailable) {
        coverFinal.classList.add('is-revealed');
      }
      window.DarktimeAudio.fadeInStem('lead', 1.4);

      // Collapse shard tray now so the announcement types directly in its final spot
      puzzleStage.classList.add('is-collapsed');

      // Replace text with Matrix-style typing animation; roll marquee once in place
      typeMatrixText('Darktime, the new album from Inq\u00fciline drops 12/21/2026', () => {
        postPuzzleTier.hidden = false;
      });
    }, 5700);
  }

  function typeMatrixText(targetText, onComplete) {
    finaleTextLocked = true;
    if (cueTimeout) {
      clearTimeout(cueTimeout);
      cueTimeout = null;
    }

    transientVoid.classList.add('is-finale');
    cueText.classList.add('is-finale', 'is-visible');

    const glyphs = '#$%&*+/_01';
    let index = 0;
    let scrambleTick = 0;

    const step = () => {
      if (index >= targetText.length) {
        cueText.textContent = targetText;
        if (onComplete) onComplete();
        return;
      }

      const settled = targetText.slice(0, index);
      const ch = targetText[index];

      if (ch === ' ' || scrambleTick >= 2) {
        index += 1;
        scrambleTick = 0;
        cueText.textContent = targetText.slice(0, index) + (index < targetText.length ? '\u2588' : '');
        setTimeout(step, ch === ' ' ? 22 : 34);
      } else {
        const randGlyph = glyphs[Math.floor(Math.random() * glyphs.length)];
        cueText.textContent = settled + randGlyph + '\u2588';
        scrambleTick += 1;
        setTimeout(step, 20);
      }
    };

    step();
  }

  /* =========================================================
     POST-PUZZLE CONTROLS
     ========================================================= */
  function buildPostStemRegions() {
    const svgNS = 'http://www.w3.org/2000/svg';
    stemRegions.innerHTML = '';
    stemRegions.hidden = false;
    regionPolygons.clear();
    SHARDS.forEach((shard) => {
      const poly = document.createElementNS(svgNS, 'polygon');
      poly.setAttribute('points', shard.points.map((p) => p.join(',')).join(' '));
      poly.setAttribute('aria-label', `Toggle ${shard.stemKey}`);
      poly.addEventListener('click', () => {
        if (!poly.classList.contains('is-unlocked')) return;
        const isMuted = window.DarktimeAudio.toggleStemMute(shard.stemKey);
        poly.classList.toggle('is-muted', isMuted);

        if (allLocked && !completed) {
          checkKeyTurn();
          if (completed) return;
        }

        if (shard.stemKey === 'stem3') {
          showCue(isMuted ? 'DROP THE BASS, MON' : 'BASS BACK IN');
        } else {
          showCue(isMuted ? 'PULLED BACK' : 'BACK IN THE MIX');
        }
      });
      stemRegions.appendChild(poly);
      regionPolygons.set(shard.id, poly);
    });
  }

  function initFormatButtons() {
    formatBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const fmt = btn.dataset.format;
        formatBtns.forEach((b) => {
          const active = b === btn;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-pressed', String(active));
        });
        window.DarktimeAudio.setFormat(fmt);
        showCue(`PROFILE // ${btn.textContent.trim()}`);
      });
    });
  }

  function initSpeedFader() {
    const MIN = 0.70;
    const MAX = 1.15;
    let current = 1.00;

    const updateUI = (val) => {
      current = Math.max(MIN, Math.min(MAX, val));
      const pct = 1 - (current - MIN) / (MAX - MIN); // top = 1.15, bottom = 0.70
      speedThumb.style.top = `${(pct * 100).toFixed(2)}%`;
      const label = `${current.toFixed(2)}X`;
      speedReadout.textContent = label;
      speedTrack.setAttribute('aria-valuenow', current.toFixed(2));
      speedTrack.setAttribute('aria-valuetext', label.toLowerCase());
      window.DarktimeAudio.setSpeed(current);
    };

    const setFromClientY = (clientY) => {
      const rect = speedTrack.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
      const val = MAX - ratio * (MAX - MIN);
      updateUI(val);
    };

    speedTrack.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      speedTrack.setPointerCapture(e.pointerId);
      setFromClientY(e.clientY);

      const onMove = (ev) => setFromClientY(ev.clientY);
      const onUp = () => {
        speedTrack.removeEventListener('pointermove', onMove);
        speedTrack.removeEventListener('pointerup', onUp);
        speedTrack.removeEventListener('pointercancel', onUp);
      };

      speedTrack.addEventListener('pointermove', onMove);
      speedTrack.addEventListener('pointerup', onUp);
      speedTrack.addEventListener('pointercancel', onUp);
    });

    speedTrack.addEventListener('dblclick', () => {
      updateUI(1.0);
      showCue('SPEED RESET // 1.00X');
    });

    speedTrack.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
        e.preventDefault();
        updateUI(current + 0.01);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
        e.preventDefault();
        updateUI(current - 0.01);
      }
    });

    updateUI(1.0);
  }

  function initVolumeFader() {
    let current = 0.92;

    const updateUI = (val) => {
      current = Math.max(0, Math.min(1, val));
      const pct = Math.round(current * 100);
      volThumb.style.left = `${pct}%`;
      volReadout.textContent = `${pct}%`;
      volTrack.setAttribute('aria-valuenow', String(pct));
      volTrack.setAttribute('aria-valuetext', `${pct}%`);
      window.DarktimeAudio.setMasterVolume(current);
    };

    const setFromClientX = (clientX) => {
      const rect = volTrack.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      updateUI(ratio);
    };

    volTrack.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      volTrack.setPointerCapture(e.pointerId);
      setFromClientX(e.clientX);

      const onMove = (ev) => setFromClientX(ev.clientX);
      const onUp = () => {
        volTrack.removeEventListener('pointermove', onMove);
        volTrack.removeEventListener('pointerup', onUp);
        volTrack.removeEventListener('pointercancel', onUp);
      };

      volTrack.addEventListener('pointermove', onMove);
      volTrack.addEventListener('pointerup', onUp);
      volTrack.addEventListener('pointercancel', onUp);
    });

    volTrack.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        e.preventDefault();
        updateUI(current + 0.05);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        e.preventDefault();
        updateUI(current - 0.05);
      }
    });

    updateUI(0.92);
  }

  function initBandcampToggle() {
    bandcampToggle.addEventListener('click', () => {
      const isOpen = bandcampSlot.hidden;
      bandcampSlot.hidden = !isOpen;
      bandcampToggle.setAttribute('aria-expanded', String(isOpen));
      bandcampToggle.textContent = isOpen ? 'BANDCAMP [-]' : 'BANDCAMP [+]';
    });
  }

  /* =========================================================
     TRANSIENT VOID CUES & LIVE 1-BIT WAVEFORM
     ========================================================= */
  function showCue(msg, durationMs = 2600) {
    if (finaleTextLocked) return;
    if (cueTimeout) clearTimeout(cueTimeout);
    cueText.textContent = msg;
    cueText.classList.add('is-visible');
    cueTimeout = setTimeout(() => {
      cueText.classList.remove('is-visible');
    }, durationMs);
  }

  function startWaveformLoop() {
    const buf = new Uint8Array(512);

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const rect = waveformCanvas.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width * dpr));
      const h = Math.max(1, Math.floor(rect.height * dpr));

      if (waveformCanvas.width !== w || waveformCanvas.height !== h) {
        waveformCanvas.width = w;
        waveformCanvas.height = h;
      }

      waveCtx.fillStyle = '#090909';
      waveCtx.fillRect(0, 0, w, h);

      waveCtx.strokeStyle = '#f2efe4';
      waveCtx.lineWidth = Math.max(1, Math.round(dpr));
      waveCtx.beginPath();

      const hasAudio = window.DarktimeAudio.getTimeDomainData(buf);
      const midY = Math.round(h / 2);

      if (!hasAudio || !audioAwoken) {
        waveCtx.moveTo(0, midY);
        waveCtx.lineTo(w, midY);
      } else {
        const step = w / buf.length;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          const x = Math.round(i * step);
          const y = Math.round(midY + v * (h * 0.42));
          if (i === 0) waveCtx.moveTo(x, y);
          else waveCtx.lineTo(x, y);
        }
      }

      waveCtx.stroke();
      requestAnimationFrame(draw);
    };

    requestAnimationFrame(draw);
  }

  init();
})();
