import {
  evaluateInnPerformance,
  FAMILIAR_SPECIES,
  INN_LEVELS,
  ITINERARIES,
  MAX_DEPARTURES,
  PREFERENCES,
  STAGES,
  TILES,
  TRAVELER_ROLES,
} from './config.js';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function randChoice(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export class FamiliarInnEngine {
  constructor({
    canvas,
    atlas,
    audio,
    onHudChange,
    onStateChange,
    onStatsCommit,
    onFeedback,
    onDismissHints,
    hintsDismissed = false,
  }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.atlas = atlas;
    this.audio = audio;
    this.onHudChange = onHudChange;
    this.onStateChange = onStateChange;
    this.onStatsCommit = onStatsCommit;
    this.onFeedback = onFeedback;
    this.onDismissHints = onDismissHints;

    this.width = 390;
    this.height = 680;
    this.dpr = 1;

    this.state = 'title'; // 'title' | 'playing' | 'paused' | 'stage_clear' | 'game_over' | 'victory'
    this.stageIndex = 0;
    this.hintsDismissed = Boolean(hintsDismissed);
    this._seenTraits = new Set();

    // Run metrics
    this.score = 0;
    this.stageScore = 0;
    this.served = 0;
    this.totalServed = 0;
    this.perfectCount = 0;
    this.stagePerfectCount = 0;
    this.departures = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.stageMaxCombo = 0;
    this.stageMistakes = 0;
    this.stageBellUses = 0;
    this.stageElapsed = 0;
    this.bestPairing = null;
    this.runBestPairing = null;
    this.lastSettlement = null;
    this.innExp = 0;
    this.innLevel = 1;
    this.isNewRecord = false;
    this.runTime = 0;

    // Entities
    this.travelers = []; // array length = stage.seats, elements null or Traveler
    this.familiars = []; // array length = stage.dockSize
    this.particles = [];
    this.rings = [];
    this.checkoutGhosts = [];
    this.popups = [];
    this.banners = [];

    // Timers & feedback
    this.time = 0;
    this.spawnTimer = 0;
    this.bellCooldown = 0;
    this.shakeTime = 0;
    this.shakeAmp = 0;
    this.doorGlow = 0;
    this.damageFlash = 0;
    this.celebrateFlash = 0;
    this.transitionAlpha = 0;
    this.nextUid = 1;

    // Offscreen static tavern cache (P2 performance budget)
    this._bgCanvas = document.createElement('canvas');
    this._bgCtx = this._bgCanvas.getContext('2d');
    this._bgKey = '';

    // Lightweight frame-time telemetry
    this._perfFrames = new Float32Array(120);
    this._perfIdx = 0;
    this._perfCount = 0;
    this._perfLongFrames = 0;
    this._perfMaxMs = 0;

    // Interaction state
    this.pointer = {
      active: false,
      id: null,
      x: 0,
      y: 0,
      startX: 0,
      startY: 0,
      isTouch: false,
      dragging: false,
      familiarIndex: -1,
      hoverSeat: -1,
    };
    this.selectedFamiliarIndex = -1;

    // Cached layout boxes
    this.layout = {
      isLandscape: false,
      wallH: 54,
      hallTop: 54,
      hallBottom: 460,
      dockTop: 460,
      seatRects: [],
      dockRects: [],
      bellRect: { x: 0, y: 0, w: 0, h: 0 },
      hintCloseRect: null,
    };

    this._rafId = 0;
    this._lastTs = 0;
    this._hudAccum = 0;
    this._boundLoop = this._loop.bind(this);
    this._bindInput();
  }

  startLoop() {
    this.resize();
    this._lastTs = performance.now();
    this._rafId = requestAnimationFrame(this._boundLoop);
  }

  stopLoop() {
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
  }

  getStage() {
    return STAGES[this.stageIndex] || STAGES[0];
  }

  getInnTier() {
    return INN_LEVELS[this.innLevel - 1] || INN_LEVELS[0];
  }

  getNextInnTier() {
    return INN_LEVELS[this.innLevel] || null;
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const nextW = Math.max(300, Math.floor(rect.width));
    const nextH = Math.max(240, Math.floor(rect.height));
    const majorShift = Math.abs(nextW - this.width) > 40 || Math.abs(nextH - this.height) > 40;
    this.width = nextW;
    this.height = nextH;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    if (majorShift && this.pointer.active) {
      this._clearInteraction();
    }
    this._bgKey = '';
    this._computeLayout();
  }

  _computeLayout() {
    const w = this.width;
    const h = this.height;
    const isLandscape = w >= 560 && h <= 460;
    const compact = w < 440;
    const wallH = isLandscape ? 26 : compact ? 48 : 56;
    const dockH = isLandscape
      ? clamp(Math.round(h * 0.37), 116, 132)
      : clamp(Math.round(h * 0.29), 156, 206);
    const dockTop = h - dockH;
    const hallTop = wallH;
    const hallH = Math.max(120, dockTop - hallTop);

    const stage = this.getStage();
    const seats = stage.seats;
    const padX = isLandscape ? 12 : compact ? 10 : Math.min(28, Math.round(w * 0.04));
    const padY = isLandscape ? 8 : compact ? 10 : 14;
    const gapX = isLandscape ? 10 : compact ? 8 : 14;
    const gapY = isLandscape ? 8 : compact ? 10 : 14;
    const maxHallW = Math.min(w - padX * 2, isLandscape ? 820 : 760);
    const hallLeft = Math.round((w - maxHallW) / 2);

    const seatRects = [];
    if (isLandscape) {
      // Single horizontal row for 2, 3, or 4 booths in landscape (e.g. 844x390)
      const cardW = Math.floor((maxHallW - gapX * (seats - 1)) / seats);
      const cardH = Math.min(188, Math.max(112, hallH - padY * 2));
      const cy = hallTop + Math.round((hallH - cardH) / 2);
      for (let i = 0; i < seats; i++) {
        seatRects.push({
          x: hallLeft + i * (cardW + gapX),
          y: cy,
          w: cardW,
          h: cardH,
        });
      }
    } else if (seats === 2) {
      const cardW = Math.floor((maxHallW - gapX) / 2);
      const cardH = Math.min(220, Math.max(150, hallH - padY * 2));
      const cy = hallTop + Math.round((hallH - cardH) / 2);
      for (let i = 0; i < 2; i++) {
        seatRects.push({
          x: hallLeft + i * (cardW + gapX),
          y: cy,
          w: cardW,
          h: cardH,
        });
      }
    } else if (seats === 3) {
      if (w >= 620) {
        const cardW = Math.floor((maxHallW - gapX * 2) / 3);
        const cardH = Math.min(216, Math.max(150, hallH - padY * 2));
        const cy = hallTop + Math.round((hallH - cardH) / 2);
        for (let i = 0; i < 3; i++) {
          seatRects.push({ x: hallLeft + i * (cardW + gapX), y: cy, w: cardW, h: cardH });
        }
      } else {
        // 2 on top, 1 centered on bottom for crisp 390px readability
        const cardW = Math.floor((maxHallW - gapX) / 2);
        const cardH = Math.floor((hallH - padY * 2 - gapY) / 2);
        const topY = hallTop + padY;
        const botY = topY + cardH + gapY;
        seatRects.push({ x: hallLeft, y: topY, w: cardW, h: cardH });
        seatRects.push({ x: hallLeft + cardW + gapX, y: topY, w: cardW, h: cardH });
        seatRects.push({
          x: hallLeft + Math.round((maxHallW - Math.min(maxHallW, cardW + 32)) / 2),
          y: botY,
          w: Math.min(maxHallW, cardW + 32),
          h: cardH,
        });
      }
    } else {
      // 4 seats: 2x2 grid in portrait/desktop
      const cardW = Math.floor((maxHallW - gapX) / 2);
      const cardH = Math.floor((hallH - padY * 2 - gapY) / 2);
      const topY = hallTop + padY;
      for (let i = 0; i < 4; i++) {
        const col = i % 2;
        const row = Math.floor(i / 2);
        seatRects.push({
          x: hallLeft + col * (cardW + gapX),
          y: topY + row * (cardH + gapY),
          w: cardW,
          h: cardH,
        });
      }
    }

    // Dock header + familiar cards
    const headerH = isLandscape ? 26 : 34;
    const dockPadX = isLandscape ? 12 : compact ? 8 : Math.min(24, Math.round(w * 0.04));
    const maxDockW = Math.min(w - dockPadX * 2, isLandscape ? 820 : 760);
    const dockLeft = Math.round((w - maxDockW) / 2);
    const bellW = isLandscape ? 104 : compact ? 92 : 112;
    const bellH = isLandscape ? 22 : 26;
    const bellRect = {
      x: dockLeft + maxDockW - bellW,
      y: dockTop + (isLandscape ? 3 : 5),
      w: bellW,
      h: bellH,
    };

    const dockCount = stage.dockSize;
    const cardGap = isLandscape ? 8 : compact ? 6 : 10;
    const famW = Math.floor((maxDockW - cardGap * (dockCount - 1)) / dockCount);
    const famTop = dockTop + headerH + (isLandscape ? 3 : 6);
    const famH = Math.max(76, h - famTop - (isLandscape ? 7 : 10));
    const dockRects = [];
    for (let i = 0; i < dockCount; i++) {
      dockRects.push({
        x: dockLeft + i * (famW + cardGap),
        y: famTop,
        w: famW,
        h: famH,
      });
    }

    this.layout = {
      isLandscape,
      wallH,
      hallTop,
      hallBottom: dockTop,
      dockTop,
      dockLeft,
      maxDockW,
      seatRects,
      dockRects,
      bellRect,
      hintCloseRect: null,
    };
  }

  startNewGame(stageIndex = 0, { isRestart = false } = {}) {
    this.stageIndex = clamp(stageIndex, 0, STAGES.length - 1);
    this.score = 0;
    this.stageScore = 0;
    this.totalServed = 0;
    this.perfectCount = 0;
    this.stagePerfectCount = 0;
    this.departures = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.stageMaxCombo = 0;
    this.stageMistakes = 0;
    this.stageBellUses = 0;
    this.stageElapsed = 0;
    this.bestPairing = null;
    this.runBestPairing = null;
    this.lastSettlement = null;
    this.innExp = 0;
    this.innLevel = 1;
    this.isNewRecord = false;
    this.runTime = 0;
    this._setupStage(this.stageIndex, { isRestart });
    this._setState('playing');
  }

  startNextStage() {
    if (this.stageIndex + 1 >= STAGES.length) {
      this.startNewGame(0);
      return;
    }
    this.stageIndex += 1;
    this.stageScore = 0;
    // Keep accumulated score, innLevel, and maxCombo across stages; refresh departures to 0 per new inn!
    this.departures = 0;
    this._setupStage(this.stageIndex);
    this._setState('playing');
  }

  _setupStage(idx, { isRestart = false } = {}) {
    const stage = STAGES[idx];
    this.served = 0;
    this.stagePerfectCount = 0;
    this.stageMaxCombo = 0;
    this.stageMistakes = 0;
    this.stageBellUses = 0;
    this.stageElapsed = 0;
    this.bestPairing = null;
    this.lastSettlement = null;
    this.bellCooldown = 0;
    this.spawnTimer = 0.25;
    this.shakeTime = 0;
    this.doorGlow = 0;
    this.damageFlash = 0;
    this.celebrateFlash = 0;
    this.transitionAlpha = 0.85;
    this.particles = [];
    this.rings = [];
    this.checkoutGhosts = [];
    this.popups = [];
    this.banners = [];
    this._bgKey = '';
    this._clearInteraction();

    this.travelers = new Array(stage.seats).fill(null);
    this.familiars = new Array(stage.dockSize).fill(null);
    this._computeLayout();

    // Immediately seat initial guests so gameplay starts with zero waiting
    const initialGuests = Math.min(stage.seats, idx === 0 ? 2 : 3);
    for (let i = 0; i < initialGuests; i++) {
      this._spawnTravelerInSeat(i, true);
    }

    // Fill familiar dock with fair guaranteed matches
    for (let i = 0; i < stage.dockSize; i++) {
      this.familiars[i] = this._createFamiliar(i === 0);
    }
    this._ensureFairMatch();
    if (isRestart) {
      this._addBanner(
        `重新开张 · 第 ${stage.id} 关 ${stage.name}`,
        '状态已归零，全新客流就位！',
        '#fde047',
        1.55,
      );
      this._spawnRing(this.width * 0.5, this.layout.wallH + 34, '#fde047', 76);
    } else {
      this._addBanner(`第 ${stage.id} 关 · ${stage.name}`, stage.subtitle, stage.ambientAccent, 1.45);
    }
    this._emitHud(true);
  }

  dismissHints() {
    if (this.hintsDismissed) return;
    this.hintsDismissed = true;
    this.layout.hintCloseRect = null;
    this.audio.play('click', { volume: 0.55 });
    if (this.onDismissHints) {
      this.onDismissHints();
    }
  }

  selectFamiliarByKey(index) {
    if (this.state !== 'playing') return false;
    if (index < 0 || index >= this.familiars.length || !this.familiars[index]) return false;
    if (this.pointer.active) this._clearInteraction();
    this.selectedFamiliarIndex = this.selectedFamiliarIndex === index ? -1 : index;
    this.audio.play('pickup', { volume: 0.55 });
    return true;
  }

  confirmSelectedToBestSeat() {
    if (this.state !== 'playing' || this.selectedFamiliarIndex < 0) return false;
    const fam = this.familiars[this.selectedFamiliarIndex];
    if (!fam) return false;
    let bestSeat = -1;
    let bestScore = -1;
    for (let s = 0; s < this.travelers.length; s++) {
      const g = this.travelers[s];
      if (!g) continue;
      const m = this._evaluateMatch(fam, g);
      if (m.valid) {
        const urgency = 1 - g.patience / g.maxPatience;
        const rank = m.matchCount * 10 + urgency;
        if (rank > bestScore) {
          bestScore = rank;
          bestSeat = s;
        }
      }
    }
    if (bestSeat === -1) return false;
    const famIdx = this.selectedFamiliarIndex;
    this.selectedFamiliarIndex = -1;
    this.audio.play('drop', { volume: 0.5 });
    this._attemptMatch(famIdx, bestSeat);
    return true;
  }

  _evaluateMatch(fam, guest) {
    if (!fam || !guest) return { matchCount: 0, valid: false, pickyReject: false };
    const matchItin = fam.itinerary.id === guest.itinerary.id;
    const matchPref = fam.preference.id === guest.preference.id;
    const matchCount = (matchItin ? 1 : 0) + (matchPref ? 1 : 0);
    const pickyReject = guest.trait === 'picky' && matchCount === 1;
    const valid = matchCount === 2 || (matchCount === 1 && !pickyReject);
    return { matchItin, matchPref, matchCount, valid, pickyReject };
  }

  pause(auto = false) {
    if (this.state !== 'playing') return;
    this._clearInteraction();
    this._setState('paused', { auto });
  }

  resume() {
    if (this.state !== 'paused') return;
    this._lastTs = performance.now();
    this._setState('playing');
  }

  returnToTitle() {
    this._clearInteraction();
    this.particles = [];
    this.rings = [];
    this.checkoutGhosts = [];
    this.popups = [];
    this.banners = [];
    this.damageFlash = 0;
    this.celebrateFlash = 0;
    this.transitionAlpha = 0;
    this._setState('title');
  }

  ringRefreshBell() {
    if (this.state !== 'playing') return false;
    if (this.bellCooldown > 0) {
      this.audio.play('click', { volume: 0.45, rate: 0.75 });
      return false;
    }
    const stage = this.getStage();
    this.bellCooldown = stage.bellCooldown;
    this.stageBellUses += 1;
    this.selectedFamiliarIndex = -1;
    for (let i = 0; i < this.familiars.length; i++) {
      this.familiars[i] = this._createFamiliar(false);
    }
    this._ensureFairMatch();
    this.audio.play('bell', { volume: 0.8 });
    this._addPopup(
      this.layout.bellRect.x + this.layout.bellRect.w / 2,
      this.layout.bellRect.y - 6,
      '灵宠已轮换!',
      '#f5b942',
    );
    return true;
  }

  _setState(next, meta = {}) {
    this.state = next;
    this._emitHud(true);
    if (this.onStateChange) {
      this.onStateChange(next, this.getSnapshot(), meta);
    }
  }

  _clearInteraction() {
    this.pointer.active = false;
    this.pointer.id = null;
    this.pointer.dragging = false;
    this.pointer.familiarIndex = -1;
    this.pointer.hoverSeat = -1;
    this.selectedFamiliarIndex = -1;
  }

  _getActiveItineraries() {
    return ITINERARIES.slice(0, this.getStage().itineraryCount);
  }

  _getActivePreferences() {
    return PREFERENCES.slice(0, this.getStage().preferenceCount);
  }

  _spawnTravelerInSeat(seatIndex, initial = false) {
    const stage = this.getStage();
    const role = randChoice(TRAVELER_ROLES);
    const itin = randChoice(this._getActiveItineraries());
    const pref = randChoice(this._getActivePreferences());

    let trait = 'normal';
    if (!initial) {
      const roll = Math.random();
      if (roll < stage.pickyChance) {
        trait = 'picky';
      } else if (roll < stage.pickyChance + stage.hastyChance) {
        trait = 'hasty';
      }
    }

    const baseP = stage.basePatience + (initial ? 3.5 : 0);
    const maxPatience = trait === 'hasty' ? baseP * 0.8 : baseP;

    this.travelers[seatIndex] = {
      uid: this.nextUid++,
      role,
      itinerary: itin,
      preference: pref,
      trait,
      patience: maxPatience,
      maxPatience,
      enterAnim: 1.0,
      shakeTimer: 0,
      warnedLow: false,
      bobSeed: Math.random() * Math.PI * 2,
    };

    if (!initial) {
      this.doorGlow = 1.0;
      this.audio.play('arrive', { volume: 0.52 });
      if (trait !== 'normal' && !this._seenTraits.has(trait)) {
        this._seenTraits.add(trait);
        if (trait === 'hasty') {
          this._addBanner('急躁旅人光临！', '耐心掉得更快，优先接待可得 1.5× 赏金', '#fb923c');
        } else if (trait === 'picky') {
          this._addBanner('挑剔贵族驾到！', '仅接受行程+喜好双项全中，达成获 1.6× 赏金', '#c084fc');
        }
      }
    }
  }

  _createFamiliar(forceMatchUrgent = false) {
    const species = randChoice(FAMILIAR_SPECIES);
    let itinerary = randChoice(this._getActiveItineraries());
    let preference = randChoice(this._getActivePreferences());

    if (forceMatchUrgent) {
      const urgent = this._getMostUrgentTraveler();
      if (urgent) {
        itinerary = urgent.itinerary;
        preference = urgent.preference;
      }
    }

    return {
      uid: this.nextUid++,
      species,
      itinerary,
      preference,
      popAnim: 1.0,
      bobSeed: Math.random() * Math.PI * 2,
    };
  }

  _getMostUrgentTraveler() {
    let best = null;
    let lowestRatio = Infinity;
    for (const t of this.travelers) {
      if (!t) continue;
      const ratio = t.patience / t.maxPatience;
      if (ratio < lowestRatio) {
        lowestRatio = ratio;
        best = t;
      }
    }
    return best;
  }

  _ensureFairMatch() {
    const activeTravelers = this.travelers.filter(Boolean);
    if (activeTravelers.length === 0 || this.familiars.length === 0) return;

    const hasExact = activeTravelers.some((t) =>
      this.familiars.some(
        (f) => f && f.itinerary.id === t.itinerary.id && f.preference.id === t.preference.id,
      ),
    );
    if (hasExact) return;

    const urgent = this._getMostUrgentTraveler();
    if (!urgent) return;
    const slot = Math.floor(Math.random() * this.familiars.length);
    this.familiars[slot] = {
      ...this._createFamiliar(false),
      itinerary: urgent.itinerary,
      preference: urgent.preference,
    };
  }

  _attemptMatch(familiarIndex, seatIndex) {
    const fam = this.familiars[familiarIndex];
    const guest = this.travelers[seatIndex];
    if (!fam || !guest) return;

    const rect = this.layout.seatRects[seatIndex];
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h * 0.42;

    const matchItin = fam.itinerary.id === guest.itinerary.id;
    const matchPref = fam.preference.id === guest.preference.id;
    const matchCount = (matchItin ? 1 : 0) + (matchPref ? 1 : 0);

    // Picky noble only accepts perfect dual match
    if (guest.trait === 'picky' && matchCount === 1) {
      this.stageMistakes += 1;
      guest.shakeTimer = 0.45;
      guest.patience = Math.max(0.5, guest.patience - guest.maxPatience * 0.12);
      this.shakeTime = 0.22;
      this.shakeAmp = 4.5;
      this.damageFlash = Math.max(this.damageFlash, 0.42);
      this.audio.play('mismatch', { volume: 0.7 });
      this._addPopup(cx, cy, '挑剔贵族需双项全中!', '#f87171');
      this._spawnBurst(cx, cy, '#f87171', 8);
      this._spawnRing(cx, cy, '#f87171', 46);
      if (this.onFeedback) this.onFeedback({ type: 'hit' });
      this._emitHud(true);
      return;
    }

    if (matchCount === 0) {
      this.stageMistakes += 1;
      guest.shakeTimer = 0.45;
      guest.patience = Math.max(0.4, guest.patience - guest.maxPatience * 0.18);
      this.combo = 0;
      this.shakeTime = 0.25;
      this.shakeAmp = 5.5;
      this.damageFlash = Math.max(this.damageFlash, 0.48);
      this.audio.play('mismatch', { volume: 0.72 });
      this._addPopup(cx, cy, '行程与喜好不符!', '#f87171');
      this._spawnBurst(cx, cy, '#ef4444', 10);
      this._spawnRing(cx, cy, '#ef4444', 52);
      if (this.onFeedback) this.onFeedback({ type: 'hit' });
      this._emitHud(true);
      return;
    }

    const tier = this.getInnTier();
    const traitBonus = guest.trait === 'picky' ? 1.6 : guest.trait === 'hasty' ? 1.5 : 1.0;
    let gained = 0;

    if (matchCount === 2) {
      // Perfect Match!
      this.combo += 1;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      if (this.combo > this.stageMaxCombo) this.stageMaxCombo = this.combo;
      this.perfectCount += 1;
      this.stagePerfectCount += 1;
      const comboMult = 1 + Math.min(this.combo - 1, 8) * 0.2;
      gained = Math.round(150 * comboMult * tier.scoreMult * traitBonus);
      this.score += gained;
      this.stageScore += gained;
      this.celebrateFlash = Math.max(this.celebrateFlash, 0.42);
      this._gainInnExp(2);

      // Lv.3+ Inn Perk: soothe other waiting guests slightly on perfect match
      if (this.innLevel >= 3) {
        for (let i = 0; i < this.travelers.length; i++) {
          if (i !== seatIndex && this.travelers[i]) {
            this.travelers[i].patience = Math.min(
              this.travelers[i].maxPatience,
              this.travelers[i].patience + 2.8,
            );
          }
        }
      }

      const pitch = 1 + Math.min(this.combo - 1, 6) * 0.06;
      this.audio.play('perfect', { volume: 0.8, rate: pitch });
      this.audio.play('coins', { volume: 0.55, rate: pitch });
      this._addPopup(
        cx,
        cy - 8,
        `+${gained} 完美配对${this.combo >= 2 ? ` x${this.combo}` : ''}!`,
        '#fde047',
      );
      this._spawnBurst(cx, cy, '#facc15', 18);
      this._spawnBurst(cx, cy, '#fef08a', 8);
      this._spawnRing(cx, cy, '#fde047', 68);
      this._spawnCheckoutGhost(cx, cy, guest.role.tile, fam.species.tile, true);
      if (this.onFeedback) this.onFeedback({ type: 'perfect', combo: this.combo, gained });
    } else {
      // Partial Match (1 of 2)
      const keepCombo = this.innLevel >= 4;
      if (!keepCombo) this.combo = 0;
      gained = Math.round(65 * tier.scoreMult * traitBonus);
      this.score += gained;
      this.stageScore += gained;
      this._gainInnExp(1);
      this.audio.play('partial', { volume: 0.72 });
      const matchedLabel = matchItin ? `行程·${fam.itinerary.name}` : `喜好·${fam.preference.name}`;
      this._addPopup(cx, cy - 6, `+${gained} 命中${matchedLabel}`, '#6ee7b7');
      this._spawnBurst(cx, cy, '#34d399', 12);
      this._spawnRing(cx, cy, '#4ade80', 54);
      this._spawnCheckoutGhost(cx, cy, guest.role.tile, fam.species.tile, false);
      if (this.onFeedback) this.onFeedback({ type: 'score', combo: this.combo, gained });
    }

    const pairing = {
      speciesName: fam.species.name,
      speciesTile: fam.species.tile,
      roleName: guest.role.name,
      roleTile: guest.role.tile,
      itineraryName: fam.itinerary.name,
      itineraryTile: fam.itinerary.tile,
      preferenceName: fam.preference.name,
      preferenceTile: fam.preference.tile,
      gained,
      combo: this.combo,
      perfect: matchCount === 2,
      trait: guest.trait,
    };
    const isBetterPairing = (curr, cand) =>
      !curr ||
      cand.gained > curr.gained ||
      (cand.gained === curr.gained && cand.perfect && !curr.perfect);
    if (isBetterPairing(this.bestPairing, pairing)) {
      this.bestPairing = pairing;
    }
    if (isBetterPairing(this.runBestPairing, pairing)) {
      this.runBestPairing = pairing;
    }

    // Complete guest checkout & replace familiar
    this.served += 1;
    this.totalServed += 1;
    this.travelers[seatIndex] = null;
    this.familiars[familiarIndex] = this._createFamiliar(false);

    if (this.onStatsCommit) {
      const beat = this.onStatsCommit({
        score: this.score,
        maxCombo: this.maxCombo,
        clearedStage: 0,
      });
      if (beat) this.isNewRecord = true;
    }

    // Check stage completion!
    const stage = this.getStage();
    if (this.served >= stage.targetServed) {
      this._completeStage();
      return;
    }

    // Ensure next traveler spawns promptly if hall is empty
    if (this.travelers.every((t) => t === null)) {
      this.spawnTimer = 0.2;
    } else {
      this.spawnTimer = Math.min(this.spawnTimer, 1.1);
    }
    this._ensureFairMatch();
    this._emitHud(true);
  }

  _gainInnExp(amount) {
    this.innExp += amount;
    while (this.innLevel < INN_LEVELS.length) {
      const next = INN_LEVELS[this.innLevel];
      if (this.innExp >= next.needExp) {
        this.innLevel = next.level;
        this._bgKey = '';
        this.celebrateFlash = Math.max(this.celebrateFlash, 0.65);
        this.audio.play('levelup', { volume: 0.85 });
        this.audio.play('latch', { volume: 0.6 });
        this._addBanner(`旅舍升级！Lv.${next.level} ${next.name}`, next.perkText, '#fde047');
        this._spawnBurst(this.width * 0.25, this.layout.wallH, '#f5b942', 14);
        this._spawnBurst(this.width * 0.75, this.layout.wallH, '#f5b942', 14);
        this._spawnRing(this.width * 0.5, this.layout.wallH + 30, '#fde047', 96);
        if (this.onFeedback) this.onFeedback({ type: 'levelup', level: next.level });
      } else {
        break;
      }
    }
  }

  _buildSettlement(endState) {
    const stage = this.getStage();
    const evalRes = evaluateInnPerformance({
      state: endState,
      stageId: stage.id,
      served: this.served,
      targetServed: stage.targetServed,
      stagePerfectCount: this.stagePerfectCount,
      departures: this.departures,
      stageMistakes: this.stageMistakes,
      stageBellUses: this.stageBellUses,
      maxCombo: this.stageMaxCombo || this.maxCombo,
      innLevel: this.innLevel,
      score: this.score,
    });
    const highlightPairing =
      endState === 'victory' ? this.runBestPairing || this.bestPairing : this.bestPairing;
    return {
      ...evalRes,
      stagePerfectCount: this.stagePerfectCount,
      stageMistakes: this.stageMistakes,
      stageElapsed: Math.round(this.stageElapsed),
      bestPairing: highlightPairing ? { ...highlightPairing } : null,
    };
  }

  _completeStage() {
    const stage = this.getStage();
    const clearBonus = 200 * stage.id;
    this.score += clearBonus;
    this.stageScore += clearBonus;
    this._clearInteraction();

    const endState = this.stageIndex + 1 >= STAGES.length ? 'victory' : 'stage_clear';
    this.lastSettlement = this._buildSettlement(endState);

    if (this.onStatsCommit) {
      const beat = this.onStatsCommit({
        score: this.score,
        maxCombo: this.maxCombo,
        clearedStage: stage.id,
        stageId: stage.id,
        stageGrade: this.lastSettlement.grade,
      });
      if (beat) this.isNewRecord = true;
    }

    this.audio.play('coinsBig', { volume: 0.85 });
    this.audio.play('open', { volume: 0.75 });
    this._spawnBurst(this.width * 0.5, this.height * 0.35, '#fde047', 32);

    this._setState(endState);
  }

  _handleDeparture(seatIndex) {
    const rect = this.layout.seatRects[seatIndex];
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h * 0.45;

    this.travelers[seatIndex] = null;
    this.departures += 1;
    this.combo = 0;
    this.shakeTime = 0.36;
    this.shakeAmp = 7.5;
    this.damageFlash = Math.max(this.damageFlash, 0.72);

    this.audio.play('leave', { volume: 0.78 });
    this.audio.play('warn', { volume: 0.65 });
    this._addPopup(cx, cy, `耐心耗尽离店 (${this.departures}/${MAX_DEPARTURES})`, '#f87171');
    this._spawnBurst(cx, cy, '#ef4444', 16);
    this._spawnRing(cx, cy, '#ef4444', 64);
    if (this.onFeedback) this.onFeedback({ type: 'departure', departures: this.departures });

    if (this.departures >= MAX_DEPARTURES) {
      this._clearInteraction();
      this.lastSettlement = this._buildSettlement('game_over');
      if (this.onStatsCommit) {
        const beat = this.onStatsCommit({
          score: this.score,
          maxCombo: this.maxCombo,
          clearedStage: 0,
        });
        if (beat) this.isNewRecord = true;
      }
      this.audio.play('gameover', { volume: 0.85 });
      this._setState('game_over');
      return;
    }

    this.spawnTimer = Math.min(this.spawnTimer, 1.0);
    this._ensureFairMatch();
    this._emitHud(true);
  }

  _addPopup(x, y, text, color) {
    this.popups.push({ x, y, text, color, life: 1.15, maxLife: 1.15 });
  }

  _addBanner(title, sub, color, duration = 2.0) {
    this.banners.push({ title, sub, color, life: duration, maxLife: duration });
  }

  _spawnRing(x, y, color, maxRadius = 60) {
    if (this.rings.length >= 16) this.rings.shift();
    this.rings.push({ x, y, color, radius: 10, maxRadius, life: 0.42, maxLife: 0.42 });
  }

  _spawnCheckoutGhost(x, y, roleTile, famTile, perfect) {
    if (this.checkoutGhosts.length >= 8) this.checkoutGhosts.shift();
    this.checkoutGhosts.push({ x, y, roleTile, famTile, perfect, life: 0.52, maxLife: 0.52 });
  }

  _spawnBurst(x, y, color, count = 12) {
    const maxParticles = 140;
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= maxParticles) this.particles.shift();
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
      const spd = 48 + Math.random() * 115;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 26,
        size: 3 + Math.random() * 4,
        color,
        life: 0.55 + Math.random() * 0.35,
        maxLife: 0.9,
      });
    }
  }

  _loop(ts) {
    const rawMs = ts - this._lastTs;
    const dt = clamp(rawMs / 1000, 0, 0.05);
    this._lastTs = ts;
    this.time += dt;

    if (this.state === 'playing' && rawMs > 0 && rawMs < 500) {
      this._perfFrames[this._perfIdx] = rawMs;
      this._perfIdx = (this._perfIdx + 1) % this._perfFrames.length;
      if (this._perfCount < this._perfFrames.length) this._perfCount += 1;
      if (rawMs > this._perfMaxMs) this._perfMaxMs = rawMs;
      if (rawMs > 50) this._perfLongFrames += 1;
    }

    this._update(dt);
    this._render();

    this._rafId = requestAnimationFrame(this._boundLoop);
  }

  getPerfMetrics() {
    if (this._perfCount === 0) {
      return { sampleCount: 0, avgFps: 0, p95FrameMs: 0, maxFrameMs: 0, longFrames: 0 };
    }
    const vals = [];
    let sum = 0;
    for (let i = 0; i < this._perfCount; i++) {
      const v = this._perfFrames[i];
      vals.push(v);
      sum += v;
    }
    vals.sort((a, b) => a - b);
    const avgMs = sum / vals.length;
    const p95 = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.95))];
    return {
      sampleCount: vals.length,
      avgFps: Math.round((1000 / Math.max(1, avgMs)) * 10) / 10,
      p95FrameMs: Math.round(p95 * 10) / 10,
      maxFrameMs: Math.round(this._perfMaxMs * 10) / 10,
      longFrames: this._perfLongFrames,
    };
  }

  _update(dt) {
    // Update visual effects even on non-playing overlays so transitions stay lively
    if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - dt);
    if (this.doorGlow > 0) this.doorGlow = Math.max(0, this.doorGlow - dt * 1.4);
    if (this.damageFlash > 0) this.damageFlash = Math.max(0, this.damageFlash - dt * 1.9);
    if (this.celebrateFlash > 0) this.celebrateFlash = Math.max(0, this.celebrateFlash - dt * 1.8);
    if (this.transitionAlpha > 0) this.transitionAlpha = Math.max(0, this.transitionAlpha - dt * 2.6);

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      if (r.life <= 0) {
        this.rings.splice(i, 1);
      } else {
        const t = 1 - r.life / r.maxLife;
        r.radius = 10 + (r.maxRadius - 10) * (1 - Math.pow(1 - t, 3));
      }
    }

    for (let i = this.checkoutGhosts.length - 1; i >= 0; i--) {
      const g = this.checkoutGhosts[i];
      g.life -= dt;
      g.y -= 42 * dt;
      if (g.life <= 0) this.checkoutGhosts.splice(i, 1);
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 170 * dt;
    }

    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pop = this.popups[i];
      pop.life -= dt;
      pop.y -= 28 * dt;
      if (pop.life <= 0) this.popups.splice(i, 1);
    }

    for (let i = this.banners.length - 1; i >= 0; i--) {
      const b = this.banners[i];
      b.life -= dt;
      if (b.life <= 0) this.banners.splice(i, 1);
    }

    if (this.state !== 'playing') return;

    this.runTime += dt;
    this.stageElapsed += dt;
    if (this.bellCooldown > 0) {
      this.bellCooldown = Math.max(0, this.bellCooldown - dt);
    }

    const stage = this.getStage();
    const tier = this.getInnTier();

    // Update familiar entrance animations
    for (const f of this.familiars) {
      if (f && f.popAnim > 0) f.popAnim = Math.max(0, f.popAnim - dt * 4);
    }

    // Update travelers & patience decay
    const emptySeats = [];
    for (let i = 0; i < this.travelers.length; i++) {
      const t = this.travelers[i];
      if (!t) {
        emptySeats.push(i);
        continue;
      }
      if (t.enterAnim > 0) t.enterAnim = Math.max(0, t.enterAnim - dt * 3.2);
      if (t.shakeTimer > 0) t.shakeTimer = Math.max(0, t.shakeTimer - dt);

      const decayMult = (t.trait === 'hasty' ? 1.28 : 1.0) * tier.patienceSlow;
      t.patience -= dt * decayMult;

      if (!t.warnedLow && t.patience / t.maxPatience <= 0.25) {
        t.warnedLow = true;
        this.audio.play('warn', { volume: 0.32, rate: 1.2 });
      }

      if (t.patience <= 0) {
        this._handleDeparture(i);
        if (this.state !== 'playing') return;
      }
    }

    // Spawn new travelers into empty seats
    const remainingToServe = stage.targetServed - this.served;
    const activeCount = this.travelers.filter(Boolean).length;
    if (emptySeats.length > 0 && activeCount < remainingToServe) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0 || activeCount === 0) {
        const seatIdx = randChoice(emptySeats);
        this._spawnTravelerInSeat(seatIdx, false);
        this._ensureFairMatch();
        this.spawnTimer = stage.spawnInterval;
      }
    }

    this._hudAccum += dt;
    if (this._hudAccum >= 0.12) {
      this._hudAccum = 0;
      this._emitHud(false);
    }
  }

  _emitHud(force) {
    if (!this.onHudChange) return;
    if (!force && this.state !== 'playing') return;
    this.onHudChange(this.getSnapshot());
  }

  getSnapshot() {
    const stage = this.getStage();
    const tier = this.getInnTier();
    const nextTier = this.getNextInnTier();
    return {
      state: this.state,
      stageIndex: this.stageIndex,
      stageId: stage.id,
      stageName: stage.name,
      score: this.score,
      stageScore: this.stageScore,
      served: this.served,
      targetServed: stage.targetServed,
      totalServed: this.totalServed,
      perfectCount: this.perfectCount,
      departures: this.departures,
      maxDepartures: MAX_DEPARTURES,
      combo: this.combo,
      maxCombo: this.maxCombo,
      innLevel: this.innLevel,
      innName: tier.name,
      innExp: this.innExp,
      innPrevExp: tier.needExp,
      innNextExp: nextTier ? nextTier.needExp : tier.needExp,
      isNewRecord: this.isNewRecord,
      runTime: this.runTime,
      stagePerfectCount: this.stagePerfectCount,
      stageMistakes: this.stageMistakes,
      bestPairing: this.bestPairing ? { ...this.bestPairing } : null,
      settlement: this.lastSettlement ? { ...this.lastSettlement } : null,
      activeTravelers: this.travelers.map((t, seat) =>
        t
          ? {
              seat,
              itinerary: t.itinerary.id,
              preference: t.preference.id,
              trait: t.trait,
              patience: t.patience,
              maxPatience: t.maxPatience,
              rect: this.layout.seatRects[seat],
            }
          : null,
      ),
      familiars: this.familiars.map((f, slot) =>
        f
          ? {
              slot,
              itinerary: f.itinerary.id,
              preference: f.preference.id,
              rect: this.layout.dockRects[slot],
            }
          : null,
      ),
      bellRect: this.layout.bellRect,
      hintCloseRect: this.layout.hintCloseRect,
      hintsDismissed: this.hintsDismissed,
      isLandscape: this.layout.isLandscape,
      selectedFamiliarIndex: this.selectedFamiliarIndex,
      pointerActive: this.pointer.active,
      canvasSize: { w: this.width, h: this.height },
    };
  }

  _getCanvasPoint(ev) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: ev.clientX - rect.left,
      y: ev.clientY - rect.top,
    };
  }

  _hitTestRect(pt, r, pad = 0) {
    return (
      pt.x >= r.x - pad &&
      pt.x <= r.x + r.w + pad &&
      pt.y >= r.y - pad &&
      pt.y <= r.y + r.h + pad
    );
  }

  _findDockSlot(pt) {
    for (let i = 0; i < this.layout.dockRects.length; i++) {
      if (this._hitTestRect(pt, this.layout.dockRects[i], 3)) return i;
    }
    return -1;
  }

  _findSeat(pt) {
    for (let i = 0; i < this.layout.seatRects.length; i++) {
      if (this._hitTestRect(pt, this.layout.seatRects[i], 8)) return i;
    }
    return -1;
  }

  _getTouchLift() {
    return this.pointer.isTouch ? (this.layout.isLandscape ? 14 : 24) : 0;
  }

  _bindInput() {
    this.canvas.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
    });

    this.canvas.addEventListener('pointerdown', (ev) => {
      if (this.state !== 'playing') return;
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      // Ignore secondary pointer while a drag gesture is already active
      if (this.pointer.active && ev.pointerId !== this.pointer.id) return;
      ev.preventDefault();
      this.audio.unlock();
      const pt = this._getCanvasPoint(ev);

      // Check in-game hint dismiss button
      if (this.layout.hintCloseRect && this._hitTestRect(pt, this.layout.hintCloseRect, 8)) {
        this.dismissHints();
        return;
      }

      // Check refresh bell
      if (this._hitTestRect(pt, this.layout.bellRect, 8)) {
        this.ringRefreshBell();
        return;
      }

      // Check familiar dock
      const dockIdx = this._findDockSlot(pt);
      if (dockIdx !== -1 && this.familiars[dockIdx]) {
        this.pointer.active = true;
        this.pointer.id = ev.pointerId;
        this.pointer.x = pt.x;
        this.pointer.y = pt.y;
        this.pointer.startX = pt.x;
        this.pointer.startY = pt.y;
        this.pointer.isTouch = ev.pointerType === 'touch';
        this.pointer.dragging = false;
        this.pointer.familiarIndex = dockIdx;
        this.pointer.hoverSeat = -1;
        this.audio.play('pickup', { volume: 0.65 });
        try {
          this.canvas.setPointerCapture(ev.pointerId);
        } catch {
          // Ignore synthetic pointer capture errors.
        }
        return;
      }

      // Tap-to-match fallback: if a familiar is selected and user taps a traveler seat
      const seatIdx = this._findSeat(pt);
      if (seatIdx !== -1 && this.selectedFamiliarIndex !== -1 && this.travelers[seatIdx]) {
        const famIdx = this.selectedFamiliarIndex;
        this.selectedFamiliarIndex = -1;
        this.audio.play('drop', { volume: 0.5 });
        this._attemptMatch(famIdx, seatIdx);
        return;
      }

      this.selectedFamiliarIndex = -1;
    });

    this.canvas.addEventListener('pointermove', (ev) => {
      if (!this.pointer.active || ev.pointerId !== this.pointer.id) return;
      ev.preventDefault();
      const pt = this._getCanvasPoint(ev);
      this.pointer.x = pt.x;
      this.pointer.y = pt.y;
      const dist = Math.hypot(pt.x - this.pointer.startX, pt.y - this.pointer.startY);
      if (dist > 6) {
        this.pointer.dragging = true;
      }
      if (this.pointer.dragging) {
        const dropPt = { x: pt.x, y: pt.y - this._getTouchLift() };
        const s = this._findSeat(dropPt);
        this.pointer.hoverSeat = s !== -1 && this.travelers[s] ? s : -1;
      }
    });

    const endDrag = (ev) => {
      if (!this.pointer.active || ev.pointerId !== this.pointer.id) return;
      const famIdx = this.pointer.familiarIndex;
      const wasDragging = this.pointer.dragging;
      const pt = this._getCanvasPoint(ev);
      const dropPt = { x: pt.x, y: pt.y - this._getTouchLift() };

      try {
        this.canvas.releasePointerCapture(ev.pointerId);
      } catch {
        // Ignore.
      }

      this.pointer.active = false;
      this.pointer.id = null;
      this.pointer.dragging = false;
      this.pointer.familiarIndex = -1;
      this.pointer.hoverSeat = -1;

      if (this.state !== 'playing') return;

      if (ev.type === 'pointercancel' || ev.type === 'lostpointercapture') {
        return;
      }

      if (wasDragging) {
        const seatIdx = this._findSeat(dropPt);
        if (seatIdx !== -1 && this.travelers[seatIdx]) {
          this.selectedFamiliarIndex = -1;
          this.audio.play('drop', { volume: 0.5 });
          this._attemptMatch(famIdx, seatIdx);
        } else {
          this.audio.play('cloth', { volume: 0.45 });
        }
      } else {
        // Toggle tap selection
        this.selectedFamiliarIndex = this.selectedFamiliarIndex === famIdx ? -1 : famIdx;
      }
    };

    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
    this.canvas.addEventListener('lostpointercapture', endDrag);
  }

  _findFirstRunHintPair() {
    if (this.hintsDismissed || this.state !== 'playing' || this.stageIndex !== 0 || this.served >= 2) {
      return null;
    }
    for (let s = 0; s < this.travelers.length; s++) {
      const t = this.travelers[s];
      if (!t) continue;
      for (let f = 0; f < this.familiars.length; f++) {
        const fam = this.familiars[f];
        if (fam && fam.itinerary.id === t.itinerary.id && fam.preference.id === t.preference.id) {
          return { seat: s, fam: f };
        }
      }
    }
    return null;
  }

  // ==================== RENDERING ====================

  _render() {
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;

    // Camera shake on mismatch/departure
    if (this.shakeTime > 0) {
      const mag = this.shakeAmp * (this.shakeTime / 0.35);
      ctx.translate((Math.random() - 0.5) * mag * 2, (Math.random() - 0.5) * mag * 2);
    }

    this._drawTavernScene(ctx);
    this._drawTravelerBooths(ctx);
    this._drawFamiliarDock(ctx);
    this._drawFirstRunHint(ctx);
    this._drawDraggedFamiliar(ctx);
    this._drawEffects(ctx);

    ctx.restore();
  }

  _ensureBgCache() {
    const w = this.width;
    const h = this.height;
    const { wallH, dockTop, isLandscape } = this.layout;
    const key = `${w}x${h}@${this.dpr}|L${this.innLevel}|S${this.stageIndex}|W${wallH}|D${dockTop}|R${this.atlas.ready ? 1 : 0}`;
    if (this._bgKey === key) return;
    this._bgKey = key;

    this._bgCanvas.width = Math.max(1, Math.floor(w * this.dpr));
    this._bgCanvas.height = Math.max(1, Math.floor(h * this.dpr));
    const bctx = this._bgCtx;
    bctx.save();
    bctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    bctx.imageSmoothingEnabled = false;

    const tier = this.getInnTier();

    // Base cozy mahogany background
    bctx.fillStyle = '#1a120f';
    bctx.fillRect(0, 0, w, h);

    // Tiled wooden dining hall floor
    const tileDraw = 32;
    for (let y = wallH; y < dockTop; y += tileDraw) {
      for (let x = 0; x < w; x += tileDraw) {
        const hash = ((x / tileDraw) * 13 + (y / tileDraw) * 7) % 11;
        const tid = hash === 0 ? TILES.FLOOR_SPECKLED : hash === 4 ? TILES.FLOOR_WARM : TILES.FLOOR_PLAIN;
        this.atlas.drawTile(bctx, tid, x, y, tileDraw, tileDraw);
      }
    }

    // Warm tavern vignette over floor
    const floorGrad = bctx.createRadialGradient(
      w * 0.5,
      wallH + (dockTop - wallH) * 0.45,
      30,
      w * 0.5,
      wallH + (dockTop - wallH) * 0.5,
      Math.max(w, h) * 0.72,
    );
    floorGrad.addColorStop(0, 'rgba(38, 24, 16, 0.35)');
    floorGrad.addColorStop(1, 'rgba(18, 11, 9, 0.78)');
    bctx.fillStyle = floorGrad;
    bctx.fillRect(0, wallH, w, dockTop - wallH);

    // Inn tier floor shimmer
    bctx.fillStyle = tier.floorTint;
    bctx.fillRect(0, wallH, w, dockTop - wallH);

    // Top stone tavern wall
    bctx.fillStyle = tier.wallTint;
    bctx.fillRect(0, 0, w, wallH);
    const wallTile = isLandscape ? 24 : 32;
    const cols = Math.ceil(w / wallTile);
    const midCol = Math.floor(cols / 2);
    for (let c = 0; c < cols; c++) {
      const tx = c * wallTile;
      const ty = wallH - wallTile;
      let tid = c % 2 === 0 ? TILES.WALL_BRICK : TILES.WALL_BRICK_ALT;
      if (c === midCol - 1) tid = TILES.DOOR_LEFT;
      else if (c === midCol) tid = TILES.DOOR_RIGHT;
      else if (this.innLevel >= 2 && (c === 1 || c === cols - 2)) tid = TILES.WALL_BANNER;
      else if (this.innLevel >= 3 && (c === midCol - 3 || c === midCol + 2)) tid = TILES.WALL_BANNER;
      else if (c === 2 || c === cols - 3) tid = TILES.WALL_WINDOW;
      this.atlas.drawTile(bctx, tid, tx, ty, wallTile, wallTile);
    }

    // Warm upper timber beam
    bctx.fillStyle = '#241712';
    bctx.fillRect(0, 0, w, Math.max(0, wallH - wallTile));
    bctx.fillStyle = 'rgba(245, 185, 66, 0.32)';
    bctx.fillRect(0, wallH - 2, w, 2);

    // Inn props flanking doorway
    const doorLeftX = (midCol - 1) * wallTile;
    const doorRightX = (midCol + 1) * wallTile;
    const propSize = isLandscape ? 18 : 22;
    const propY = wallH - propSize - 2;
    if (doorLeftX >= propSize + 8) {
      this.atlas.drawTile(bctx, TILES.BARREL, doorLeftX - propSize - 6, propY, propSize, propSize);
    }
    if (w - doorRightX >= propSize + 8) {
      this.atlas.drawTile(
        bctx,
        this.innLevel >= 3 ? TILES.CHEST_OPEN : TILES.CHEST_CLOSED,
        doorRightX + 6,
        propY,
        propSize,
        propSize,
      );
    }
    if (this.innLevel >= 2 && w >= 520) {
      this.atlas.drawTile(bctx, TILES.SHELF, 18, propY, propSize, propSize);
      this.atlas.drawTile(bctx, TILES.BARREL, w - 18 - propSize, propY, propSize, propSize);
    }

    // Dock timber deck backdrop (cached!)
    const dockGrad = bctx.createLinearGradient(0, dockTop, 0, h);
    dockGrad.addColorStop(0, '#2a1c16');
    dockGrad.addColorStop(1, '#18100d');
    bctx.fillStyle = dockGrad;
    bctx.fillRect(0, dockTop, w, h - dockTop);
    bctx.fillStyle = 'rgba(245, 185, 66, 0.45)';
    bctx.fillRect(0, dockTop, w, 2);

    bctx.restore();
  }

  _drawTavernScene(ctx) {
    this._ensureBgCache();
    const w = this.width;
    const h = this.height;
    const { wallH, isLandscape } = this.layout;
    const stage = this.getStage();

    ctx.drawImage(this._bgCanvas, 0, 0, w, h);

    // Door arrival golden glow (dynamic)
    if (this.doorGlow > 0) {
      const wallTile = isLandscape ? 24 : 32;
      const midCol = Math.floor(Math.ceil(w / wallTile) / 2);
      const dx = midCol * wallTile;
      const g = ctx.createRadialGradient(dx, wallH - 10, 4, dx, wallH - 10, 50);
      g.addColorStop(0, `rgba(253, 224, 71, ${0.55 * this.doorGlow})`);
      g.addColorStop(1, 'rgba(253, 224, 71, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(dx - 50, 0, 100, wallH + 26);
    }

    // Subtle animated lantern glow orbs along top wall
    const lanternCount = this.innLevel >= 3 ? 4 : 2;
    const pulse = 0.88 + Math.sin(this.time * 3.2) * 0.12;
    const rad = (isLandscape ? 26 : 38) * pulse;
    ctx.save();
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = stage.ambientAccent;
    for (let i = 0; i < lanternCount; i++) {
      const lx = ((i + 0.5) / lanternCount) * w;
      const ly = wallH - 6;
      ctx.beginPath();
      ctx.arc(lx, ly, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawTravelerBooths(ctx) {
    const rects = this.layout.seatRects;
    const compact = this.width < 440 || this.layout.isLandscape;
    const activeFamIdx = this.pointer.dragging ? this.pointer.familiarIndex : this.selectedFamiliarIndex;
    const activeFam = activeFamIdx >= 0 ? this.familiars[activeFamIdx] : null;

    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      const guest = this.travelers[i];
      const isHover = this.pointer.dragging && this.pointer.hoverSeat === i;
      const preview = activeFam && guest ? this._evaluateMatch(activeFam, guest) : null;

      ctx.save();
      // Subtle shake on wrong drop
      if (guest && guest.shakeTimer > 0) {
        const s = Math.sin(guest.shakeTimer * 48) * 5;
        ctx.translate(s, 0);
      }

      // Booth outer shadow
      roundRectPath(ctx, r.x, r.y + 3, r.w, r.h, 10);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.44)';
      ctx.fill();

      // Booth main panel
      roundRectPath(ctx, r.x, r.y, r.w, r.h, 10);
      ctx.fillStyle = guest ? 'rgba(42, 29, 24, 0.94)' : 'rgba(28, 19, 16, 0.62)';
      ctx.fill();

      // Booth border (with live match preview when dragging/selecting!)
      let borderCol = 'rgba(168, 128, 86, 0.35)';
      let lineW = 1.5;
      if (isHover && preview) {
        borderCol = preview.matchCount === 2 ? '#fde047' : preview.valid ? '#4ade80' : '#f87171';
        lineW = 3;
      } else if (preview && preview.matchCount === 2) {
        const glow = 0.68 + Math.sin(this.time * 7) * 0.32;
        borderCol = `rgba(253, 224, 71, ${glow})`;
        lineW = 2.5;
      } else if (preview && preview.valid) {
        borderCol = 'rgba(74, 222, 128, 0.72)';
        lineW = 2;
      } else if (guest && guest.patience / guest.maxPatience <= 0.28) {
        const flash = 0.55 + Math.sin(this.time * 12) * 0.45;
        borderCol = `rgba(248, 113, 113, ${flash})`;
        lineW = 2.5;
      } else if (guest && guest.trait === 'picky') {
        borderCol = 'rgba(192, 132, 252, 0.72)';
        lineW = 2;
      } else if (guest && guest.trait === 'hasty') {
        borderCol = 'rgba(251, 146, 60, 0.72)';
        lineW = 2;
      }
      ctx.strokeStyle = borderCol;
      ctx.lineWidth = lineW;
      ctx.stroke();

      if (isHover && preview) {
        roundRectPath(ctx, r.x + 2, r.y + 2, r.w - 4, r.h - 4, 8);
        ctx.fillStyle =
          preview.matchCount === 2
            ? 'rgba(253, 224, 71, 0.14)'
            : preview.valid
              ? 'rgba(74, 222, 128, 0.12)'
              : 'rgba(248, 113, 113, 0.14)';
        ctx.fill();
      }

      if (!guest) {
        // Empty seat illustration: wooden table + waiting label
        const tSize = this.layout.isLandscape ? 24 : 30;
        this.atlas.drawTile(ctx, TILES.TABLE, r.x + r.w / 2 - tSize / 2, r.y + r.h / 2 - tSize / 2 - 8, tSize, tSize);
        ctx.fillStyle = 'rgba(214, 189, 156, 0.55)';
        ctx.font = '600 12px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('空席候客…', r.x + r.w / 2, r.y + r.h / 2 + 20);
        ctx.restore();
        continue;
      }

      // Entrance slide-in scale/offset
      const enterY = guest.enterAnim * -12;
      ctx.translate(0, enterY);

      const pRatio = clamp(guest.patience / guest.maxPatience, 0, 1);
      const pad = this.layout.isLandscape ? 7 : compact ? 8 : 11;
      const spriteSize = this.layout.isLandscape
        ? (r.h < 145 ? 30 : 34)
        : compact
          ? (r.h < 165 ? 36 : 42)
          : 46;

      // Top row: Traveler sprite + Name & Trait badge
      const bob = Math.sin(this.time * 4.2 + guest.bobSeed) * 2.0;
      const sx = r.x + pad;
      const sy = r.y + pad + bob;

      // Warm seat medallion behind sprite
      ctx.fillStyle = 'rgba(245, 185, 66, 0.12)';
      ctx.beginPath();
      ctx.arc(sx + spriteSize / 2, r.y + pad + spriteSize / 2 + 1, spriteSize * 0.52, 0, Math.PI * 2);
      ctx.fill();

      this.atlas.drawTile(ctx, guest.role.tile, sx, sy, spriteSize, spriteSize);

      const textX = sx + spriteSize + 7;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#fef3c7';
      ctx.font = `700 ${compact ? 12.5 : 14}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.fillText(guest.role.name, textX, r.y + pad + 1);

      // Trait tag or subtitle
      const tagY = r.y + pad + (compact ? 18 : 23);
      if (guest.trait === 'picky') {
        this._drawTag(ctx, textX, tagY, '挑剔·需全中', '#e9d5ff', 'rgba(147, 51, 234, 0.42)');
      } else if (guest.trait === 'hasty') {
        this._drawTag(ctx, textX, tagY, '急躁·高赏', '#fed7aa', 'rgba(234, 88, 12, 0.42)');
      } else {
        ctx.fillStyle = 'rgba(214, 189, 156, 0.72)';
        ctx.font = '500 10.5px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText('期待匹配灵宠', textX, tagY + 2);
      }

      // Request Speech Bubble (Itinerary + Preference pills)
      const bubbleY = r.y + pad + spriteSize + (this.layout.isLandscape ? 5 : compact ? 6 : 10);
      const barAreaH = this.layout.isLandscape ? 18 : 22;
      const bubbleH = Math.max(40, r.y + r.h - barAreaH - 5 - bubbleY);
      const bubbleX = r.x + pad;
      const bubbleW = r.w - pad * 2;

      roundRectPath(ctx, bubbleX, bubbleY, bubbleW, bubbleH, 8);
      ctx.fillStyle = 'rgba(24, 16, 13, 0.78)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(245, 224, 185, 0.16)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Two side-by-side requirement pills inside bubble
      const innerPad = 4;
      const pillGap = 5;
      const pillW = Math.floor((bubbleW - innerPad * 2 - pillGap) / 2);
      const pillH = bubbleH - innerPad * 2;

      this._drawTraitPill(
        ctx,
        bubbleX + innerPad,
        bubbleY + innerPad,
        pillW,
        pillH,
        '行程',
        guest.itinerary,
        compact,
      );
      this._drawTraitPill(
        ctx,
        bubbleX + innerPad + pillW + pillGap,
        bubbleY + innerPad,
        pillW,
        pillH,
        '喜好',
        guest.preference,
        compact,
      );

      // Patience bar at bottom of booth
      const barX = r.x + pad;
      const barY = r.y + r.h - (this.layout.isLandscape ? 13 : 16);
      const barW = r.w - pad * 2;
      const barH = this.layout.isLandscape ? 7 : 9;

      roundRectPath(ctx, barX, barY, barW, barH, 4);
      ctx.fillStyle = 'rgba(15, 10, 8, 0.9)';
      ctx.fill();

      const fillColor =
        pRatio > 0.55 ? '#4ade80' : pRatio > 0.28 ? '#f5b942' : '#f87171';
      if (pRatio > 0.01) {
        roundRectPath(ctx, barX, barY, Math.max(8, barW * pRatio), barH, 4);
        ctx.fillStyle = fillColor;
        ctx.fill();
      }

      // Seconds indicator at top-right of booth
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillStyle = pRatio <= 0.28 ? '#fca5a5' : 'rgba(245, 224, 185, 0.72)';
      ctx.font = '700 11px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(`${Math.ceil(guest.patience)}s`, r.x + r.w - pad, r.y + pad + 1);

      // Live match preview pill badge on booth when dragging or familiar selected
      if (preview && (isHover || preview.valid)) {
        let pText = '';
        let pFg = '#fef08a';
        let pBg = 'rgba(120, 80, 12, 0.92)';
        if (preview.matchCount === 2) {
          pText = '★ 完美配对';
          pFg = '#fef08a';
          pBg = 'rgba(146, 86, 10, 0.95)';
        } else if (preview.valid) {
          pText = '✓ 单项可配';
          pFg = '#bbf7d0';
          pBg = 'rgba(20, 83, 45, 0.94)';
        } else if (preview.pickyReject) {
          pText = '✕ 贵族需全中';
          pFg = '#fecaca';
          pBg = 'rgba(127, 29, 29, 0.95)';
        } else {
          pText = '✕ 不符';
          pFg = '#fecaca';
          pBg = 'rgba(127, 29, 29, 0.95)';
        }
        ctx.font = '800 10.5px "PingFang SC", "Microsoft YaHei", sans-serif';
        const bw = ctx.measureText(pText).width + 12;
        const bh = 18;
        const bx = r.x + r.w - pad - bw;
        const by = bubbleY - bh / 2;
        roundRectPath(ctx, bx, by, bw, bh, 9);
        ctx.fillStyle = pBg;
        ctx.fill();
        ctx.strokeStyle = pFg;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = pFg;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(pText, bx + bw / 2, by + bh / 2 + 0.5);
      }

      ctx.restore();
    }
  }

  _drawTag(ctx, x, y, text, color, bg) {
    ctx.font = '700 10px "PingFang SC", "Microsoft YaHei", sans-serif';
    const tw = ctx.measureText(text).width + 10;
    roundRectPath(ctx, x, y, tw, 17, 5);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 5, y + 9);
  }

  _drawTraitPill(ctx, x, y, w, h, category, item, compact) {
    roundRectPath(ctx, x, y, w, h, 7);
    ctx.fillStyle = item.bg;
    ctx.fill();
    ctx.strokeStyle = `${item.color}66`;
    ctx.lineWidth = 1;
    ctx.stroke();

    const stacked = w < 105;

    if (stacked) {
      const iconSize = h >= 82 ? 32 : h >= 62 ? 26 : 20;
      const showCat = h >= 68;
      const blockH = iconSize + (showCat ? 30 : 18);
      const topY = y + Math.round((h - blockH) / 2);
      const cx = x + w / 2;

      if (showCat) {
        ctx.fillStyle = 'rgba(245, 224, 185, 0.72)';
        ctx.font = '600 10px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(category, cx, topY);
        this.atlas.drawTile(ctx, item.tile, cx - iconSize / 2, topY + 13, iconSize, iconSize);
        ctx.fillStyle = '#fffbeb';
        ctx.font = '800 13px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textBaseline = 'top';
        ctx.fillText(item.name, cx, topY + 15 + iconSize);
      } else {
        this.atlas.drawTile(ctx, item.tile, cx - iconSize / 2, topY, iconSize, iconSize);
        ctx.fillStyle = '#fffbeb';
        ctx.font = '800 12px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(item.name, cx, topY + iconSize + 3);
      }
    } else {
      const iconSize = h >= 70 ? 34 : 26;
      const contentW = iconSize + 10 + 34;
      const ix = x + Math.max(8, Math.round((w - contentW) / 2));
      const iy = y + Math.round((h - iconSize) / 2);
      this.atlas.drawTile(ctx, item.tile, ix, iy, iconSize, iconSize);

      const tx = ix + iconSize + 10;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(245, 224, 185, 0.68)';
      ctx.font = '600 11px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(category, tx, y + h * 0.35);
      ctx.fillStyle = '#fffbeb';
      ctx.font = `800 ${compact ? 13 : 15}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.fillText(item.name, tx, y + h * 0.66);
    }
  }

  _drawFamiliarDock(ctx) {
    const { dockTop, dockLeft, dockRects, bellRect, isLandscape } = this.layout;
    const compact = this.width < 440;

    // Dock header: Inn Upgrade bar on left + Refresh Bell on right
    const tier = this.getInnTier();
    const nextTier = this.getNextInnTier();
    const labelX = dockLeft;
    const labelY = dockTop + (isLandscape ? 14 : 18);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fde68a';
    ctx.font = `700 ${compact || isLandscape ? 11 : 12}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    const innTitle = `灵宠窝 · Lv.${tier.level} ${tier.name}`;
    ctx.fillText(innTitle, labelX, labelY);

    // Mini Inn Upgrade progress bar right next to title
    const barX = labelX + ctx.measureText(innTitle).width + 8;
    const barMaxW = bellRect.x - barX - 10;
    if (barMaxW >= 42) {
      const barW = Math.min(110, barMaxW);
      const barY = labelY - 4;
      roundRectPath(ctx, barX, barY, barW, 8, 4);
      ctx.fillStyle = 'rgba(12, 8, 6, 0.8)';
      ctx.fill();
      const ratio = nextTier
        ? clamp((this.innExp - tier.needExp) / (nextTier.needExp - tier.needExp), 0, 1)
        : 1;
      if (ratio > 0) {
        roundRectPath(ctx, barX, barY, Math.max(6, barW * ratio), 8, 4);
        ctx.fillStyle = nextTier ? '#f5b942' : '#c084fc';
        ctx.fill();
      }
    }

    // Refresh Bell button
    const bellReady = this.bellCooldown <= 0;
    roundRectPath(ctx, bellRect.x, bellRect.y, bellRect.w, bellRect.h, 6);
    ctx.fillStyle = bellReady ? 'rgba(245, 185, 66, 0.24)' : 'rgba(68, 52, 44, 0.55)';
    ctx.fill();
    ctx.strokeStyle = bellReady ? 'rgba(245, 185, 66, 0.85)' : 'rgba(148, 130, 118, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = bellReady ? '#fef3c7' : '#a8a29e';
    ctx.font = '700 11px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(
      bellReady ? '摇铃换宠' : `冷却 ${Math.ceil(this.bellCooldown)}s`,
      bellRect.x + bellRect.w / 2,
      bellRect.y + bellRect.h / 2 + 0.5,
    );

    // Draw Familiar Cards
    for (let i = 0; i < dockRects.length; i++) {
      const r = dockRects[i];
      const fam = this.familiars[i];
      if (!fam) continue;

      const isDragged = this.pointer.dragging && this.pointer.familiarIndex === i;
      const isSelected = this.selectedFamiliarIndex === i;

      ctx.save();
      if (isDragged) ctx.globalAlpha = 0.32;

      const popScale = 1 - fam.popAnim * 0.12;
      if (popScale !== 1) {
        const cx = r.x + r.w / 2;
        const cy = r.y + r.h / 2;
        ctx.translate(cx, cy);
        ctx.scale(popScale, popScale);
        ctx.translate(-cx, -cy);
      }

      // Card body
      roundRectPath(ctx, r.x, r.y, r.w, r.h, 9);
      ctx.fillStyle = isSelected ? 'rgba(72, 50, 32, 0.96)' : 'rgba(46, 33, 27, 0.92)';
      ctx.fill();

      ctx.strokeStyle = isSelected ? '#fde047' : `${fam.species.accent}66`;
      ctx.lineWidth = isSelected ? 2.5 : 1.5;
      ctx.stroke();

      const bob = Math.sin(this.time * 4.5 + fam.bobSeed) * 1.8;

      if (r.h < 105 && r.w >= 115) {
        // Horizontal ergonomic card layout for landscape (e.g. 844x390)
        const spriteSize = Math.min(40, r.h - 24);
        const leftW = spriteSize + 14;
        const sx = r.x + Math.round((leftW - spriteSize) / 2) + 2;
        const sy = r.y + Math.round((r.h - spriteSize - 12) / 2) + bob;
        this.atlas.drawTile(ctx, fam.species.tile, sx, sy, spriteSize, spriteSize);

        ctx.fillStyle = 'rgba(245, 224, 185, 0.78)';
        ctx.font = '600 9px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(fam.species.name, r.x + leftW / 2 + 2, r.y + r.h - 14);

        const bx = r.x + leftW + 4;
        const bw = r.w - leftW - 9;
        const bh = Math.min(28, Math.floor((r.h - 15) / 2));
        const by1 = r.y + Math.round((r.h - (bh * 2 + 5)) / 2);
        this._drawFamiliarMiniBadge(ctx, bx, by1, bw, bh, fam.itinerary);
        this._drawFamiliarMiniBadge(ctx, bx, by1 + bh + 5, bw, bh, fam.preference);
      } else {
        // Vertical card layout for portrait & desktop
        const spriteSize = r.w < 74 ? 32 : 42;
        const showName = r.h >= 122 && r.w >= 72;
        const badgeW = r.w - 8;
        const badgeH = r.h < 100 ? 20 : 23;
        const innerH = spriteSize + (showName ? 18 : 5) + badgeH * 2 + 4;
        const startY = r.y + Math.max(4, Math.round((r.h - innerH) / 2));

        this.atlas.drawTile(
          ctx,
          fam.species.tile,
          r.x + r.w / 2 - spriteSize / 2,
          startY + bob,
          spriteSize,
          spriteSize,
        );

        let curY = startY + spriteSize + 3;
        if (showName) {
          ctx.fillStyle = 'rgba(245, 224, 185, 0.78)';
          ctx.font = '600 10px "PingFang SC", "Microsoft YaHei", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillText(fam.species.name, r.x + r.w / 2, curY);
          curY += 14;
        }

        this._drawFamiliarMiniBadge(ctx, r.x + 4, curY, badgeW, badgeH, fam.itinerary);
        this._drawFamiliarMiniBadge(ctx, r.x + 4, curY + badgeH + 4, badgeW, badgeH, fam.preference);
      }

      ctx.restore();
    }
  }

  _drawFamiliarMiniBadge(ctx, x, y, w, h, item) {
    roundRectPath(ctx, x, y, w, h, 5);
    ctx.fillStyle = item.bg;
    ctx.fill();
    ctx.strokeStyle = `${item.color}55`;
    ctx.lineWidth = 1;
    ctx.stroke();

    const iconSize = 15;
    const totalW = iconSize + 3 + 24;
    const startX = x + Math.max(4, Math.floor((w - totalW) / 2));
    this.atlas.drawTile(ctx, item.tile, startX, y + Math.floor((h - iconSize) / 2), iconSize, iconSize);

    ctx.fillStyle = '#fffbeb';
    ctx.font = '700 11px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.name, startX + iconSize + 3, y + h / 2 + 0.5);
  }

  _drawFirstRunHint(ctx) {
    const pair = this._findFirstRunHintPair();
    if (!pair) {
      this.layout.hintCloseRect = null;
      return;
    }

    // Dismissible contextual hint bar at top of hall
    const barW = Math.min(this.width - 16, this.layout.isLandscape ? 500 : 368);
    const barH = 28;
    const barX = Math.round((this.width - barW) / 2);
    const barY = this.layout.wallH + 4;
    const closeW = 54;
    const closeH = 22;
    const closeRect = {
      x: barX + barW - closeW - 4,
      y: barY + 3,
      w: closeW,
      h: closeH,
    };
    this.layout.hintCloseRect = closeRect;

    ctx.save();
    roundRectPath(ctx, barX, barY, barW, barH, 8);
    ctx.fillStyle = 'rgba(22, 14, 10, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.72)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const tipText =
      this.served === 0
        ? '新手提示：拖动高亮灵宠到旅客（或先点灵宠再点旅客）'
        : '太棒了！行程+喜好双项全中 = 完美连击加速升旅舍';
    ctx.fillStyle = '#fef08a';
    ctx.font = `700 ${this.width < 410 ? 10.5 : 11.5}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(tipText, barX + 10, barY + barH / 2 + 0.5);

    // Dismiss pill button inside hint bar
    roundRectPath(ctx, closeRect.x, closeRect.y, closeRect.w, closeRect.h, 6);
    ctx.fillStyle = 'rgba(72, 49, 36, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(245, 200, 118, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#fef3c7';
    ctx.font = '700 10.5px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('关闭 ×', closeRect.x + closeRect.w / 2, closeRect.y + closeRect.h / 2 + 0.5);

    if (this.pointer.dragging) {
      ctx.restore();
      return;
    }

    const famR = this.layout.dockRects[pair.fam];
    const seatR = this.layout.seatRects[pair.seat];
    if (!famR || !seatR) {
      ctx.restore();
      return;
    }

    const sx = famR.x + famR.w / 2;
    const sy = famR.y + 8;
    const ex = seatR.x + seatR.w / 2;
    const ey = seatR.y + seatR.h - 18;

    const pulse = 0.55 + Math.sin(this.time * 5.2) * 0.45;

    // Pulsing highlight rings on source familiar and target guest
    roundRectPath(ctx, famR.x - 2, famR.y - 2, famR.w + 4, famR.h + 4, 11);
    ctx.strokeStyle = `rgba(253, 224, 71, ${pulse})`;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Curved dashed arrow
    ctx.beginPath();
    const ctrlX = (sx + ex) / 2 + (sx < ex ? -26 : 26);
    const ctrlY = (sy + ey) / 2;
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(ctrlX, ctrlY, ex, ey);
    ctx.setLineDash([7, 6]);
    ctx.lineDashOffset = -this.time * 42;
    ctx.strokeStyle = `rgba(253, 224, 71, ${0.7 + pulse * 0.25})`;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.setLineDash([]);

    // Hint label mid-curve
    const mx = 0.25 * sx + 0.5 * ctrlX + 0.25 * ex;
    const my = 0.25 * sy + 0.5 * ctrlY + 0.25 * ey;
    roundRectPath(ctx, mx - 54, my - 12, 108, 24, 12);
    ctx.fillStyle = 'rgba(24, 16, 12, 0.92)';
    ctx.fill();
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#fef08a';
    ctx.font = '700 11px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('拖动匹配此旅客', mx, my + 0.5);

    ctx.restore();
  }

  _drawDraggedFamiliar(ctx) {
    if (!this.pointer.dragging || this.pointer.familiarIndex < 0) return;
    const fam = this.familiars[this.pointer.familiarIndex];
    const home = this.layout.dockRects[this.pointer.familiarIndex];
    if (!fam || !home) return;

    const fx = this.pointer.x;
    const fy = this.pointer.y - this._getTouchLift();

    ctx.save();
    // Magic golden tether arc from home slot
    ctx.beginPath();
    ctx.moveTo(home.x + home.w / 2, home.y + home.h / 2);
    ctx.quadraticCurveTo(
      (home.x + home.w / 2 + fx) / 2,
      Math.min(home.y, fy) - 20,
      fx,
      fy,
    );
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.72)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.setLineDash([]);

    // Floating card under pointer
    const cardW = 116;
    const cardH = 86;
    const rx = clamp(fx - cardW / 2, 4, this.width - cardW - 4);
    const ry = clamp(fy - cardH / 2, 4, this.height - cardH - 4);

    roundRectPath(ctx, rx, ry + 7, cardW, cardH, 10);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.fill();

    roundRectPath(ctx, rx, ry, cardW, cardH, 10);
    ctx.fillStyle = 'rgba(56, 39, 30, 0.96)';
    ctx.fill();
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    this.atlas.drawTile(ctx, fam.species.tile, rx + cardW / 2 - 22, ry + 5, 44, 44);
    this._drawFamiliarMiniBadge(ctx, rx + 5, ry + 53, 51, 25, fam.itinerary);
    this._drawFamiliarMiniBadge(ctx, rx + 60, ry + 53, 51, 25, fam.preference);

    ctx.restore();
  }

  _drawEffects(ctx) {
    // Expanding shockwave rings (score / hit / levelup feedback)
    if (this.rings.length > 0) {
      ctx.save();
      for (const r of this.rings) {
        const alpha = clamp(r.life / r.maxLife, 0, 1);
        ctx.globalAlpha = alpha * 0.85;
        ctx.strokeStyle = r.color;
        ctx.lineWidth = 2 + alpha * 3;
        ctx.beginPath();
        ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Happy checkout ghost sprites
    if (this.checkoutGhosts.length > 0) {
      ctx.save();
      for (const g of this.checkoutGhosts) {
        const alpha = clamp(g.life / g.maxLife, 0, 1);
        ctx.globalAlpha = alpha;
        const size = g.perfect ? 34 : 28;
        this.atlas.drawTile(ctx, g.roleTile, g.x - size - 2, g.y - size / 2, size, size);
        this.atlas.drawTile(ctx, g.famTile, g.x + 2, g.y - size / 2, size, size);
      }
      ctx.restore();
    }

    // Optimized pixel particle burst (single save/restore)
    if (this.particles.length > 0) {
      ctx.save();
      for (const p of this.particles) {
        ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1);
        ctx.fillStyle = p.color;
        const sz = Math.round(p.size);
        ctx.fillRect(Math.round(p.x - sz / 2), Math.round(p.y - sz / 2), sz, sz);
      }
      ctx.restore();
    }

    // Floating score / status popups
    if (this.popups.length > 0) {
      ctx.save();
      ctx.font = '800 14px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(18, 10, 8, 0.92)';
      for (const pop of this.popups) {
        ctx.globalAlpha = clamp(pop.life / pop.maxLife, 0, 1);
        const px = clamp(pop.x, 78, this.width - 78);
        ctx.strokeText(pop.text, px, pop.y);
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, px, pop.y);
      }
      ctx.restore();
    }

    // Inn Upgrade & Stage Intro Banners
    for (const b of this.banners) {
      const alpha = clamp(Math.min(b.life * 2, (b.maxLife - b.life) * 5 + 0.2), 0, 1);
      const bw = Math.min(this.width - 24, 320);
      const bh = this.layout.isLandscape ? 46 : 54;
      const bx = (this.width - bw) / 2;
      const by = this.layout.wallH + (this.layout.hintCloseRect ? 38 : 10);
      ctx.save();
      ctx.globalAlpha = alpha;
      roundRectPath(ctx, bx, by, bw, bh, 10);
      ctx.fillStyle = 'rgba(28, 18, 13, 0.95)';
      ctx.fill();
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = b.color;
      ctx.font = `800 ${this.layout.isLandscape ? 13.5 : 15}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.fillText(b.title, this.width / 2, by + bh * 0.36);
      ctx.fillStyle = '#fef3c7';
      ctx.font = '600 11px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(b.sub, this.width / 2, by + bh * 0.72);
      ctx.restore();
    }

    // Hit / departure red screen edge flash
    if (this.damageFlash > 0.01) {
      ctx.save();
      ctx.strokeStyle = `rgba(239, 68, 68, ${this.damageFlash * 0.65})`;
      ctx.lineWidth = 14;
      ctx.strokeRect(0, 0, this.width, this.height);
      ctx.fillStyle = `rgba(239, 68, 68, ${this.damageFlash * 0.14})`;
      ctx.fillRect(0, 0, this.width, this.height);
      ctx.restore();
    }

    // Perfect / level-up warm gold flash
    if (this.celebrateFlash > 0.01) {
      ctx.save();
      ctx.strokeStyle = `rgba(253, 224, 71, ${this.celebrateFlash * 0.55})`;
      ctx.lineWidth = 10;
      ctx.strokeRect(0, 0, this.width, this.height);
      ctx.fillStyle = `rgba(253, 224, 71, ${this.celebrateFlash * 0.08})`;
      ctx.fillRect(0, 0, this.width, this.height);
      ctx.restore();
    }

    // Smooth warm tavern stage transition curtain
    if (this.transitionAlpha > 0.01) {
      ctx.save();
      ctx.fillStyle = `rgba(20, 14, 12, ${this.transitionAlpha})`;
      ctx.fillRect(0, 0, this.width, this.height);
      ctx.restore();
    }
  }
}
