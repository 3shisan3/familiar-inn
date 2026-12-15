import {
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
  constructor({ canvas, atlas, audio, onHudChange, onStateChange, onStatsCommit }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.atlas = atlas;
    this.audio = audio;
    this.onHudChange = onHudChange;
    this.onStateChange = onStateChange;
    this.onStatsCommit = onStatsCommit;

    this.width = 390;
    this.height = 680;
    this.dpr = 1;

    this.state = 'title'; // 'title' | 'playing' | 'paused' | 'stage_clear' | 'game_over' | 'victory'
    this.stageIndex = 0;

    // Run metrics
    this.score = 0;
    this.stageScore = 0;
    this.served = 0;
    this.totalServed = 0;
    this.perfectCount = 0;
    this.departures = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.innExp = 0;
    this.innLevel = 1;
    this.isNewRecord = false;
    this.runTime = 0;

    // Entities
    this.travelers = []; // array length = stage.seats, elements null or Traveler
    this.familiars = []; // array length = stage.dockSize
    this.particles = [];
    this.popups = [];
    this.banners = [];

    // Timers & feedback
    this.time = 0;
    this.spawnTimer = 0;
    this.bellCooldown = 0;
    this.shakeTime = 0;
    this.shakeAmp = 0;
    this.doorGlow = 0;
    this.nextUid = 1;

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
      wallH: 54,
      hallTop: 54,
      hallBottom: 460,
      dockTop: 460,
      seatRects: [],
      dockRects: [],
      bellRect: { x: 0, y: 0, w: 0, h: 0 },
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
    this.width = Math.max(300, Math.floor(rect.width));
    this.height = Math.max(420, Math.floor(rect.height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this._computeLayout();
  }

  _computeLayout() {
    const w = this.width;
    const h = this.height;
    const compact = w < 440;
    const wallH = compact ? 48 : 56;
    const dockH = clamp(Math.round(h * 0.29), 156, 206);
    const dockTop = h - dockH;
    const hallTop = wallH;
    const hallH = Math.max(200, dockTop - hallTop);

    const stage = this.getStage();
    const seats = stage.seats;
    const padX = compact ? 10 : Math.min(28, Math.round(w * 0.04));
    const padY = compact ? 10 : 14;
    const gapX = compact ? 8 : 14;
    const gapY = compact ? 10 : 14;
    const maxHallW = Math.min(w - padX * 2, 760);
    const hallLeft = Math.round((w - maxHallW) / 2);

    const seatRects = [];
    if (seats === 2) {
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
      // 4 seats: 2x2 grid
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
    const headerH = 34;
    const dockPadX = compact ? 8 : Math.min(24, Math.round(w * 0.04));
    const maxDockW = Math.min(w - dockPadX * 2, 760);
    const dockLeft = Math.round((w - maxDockW) / 2);
    const bellW = compact ? 92 : 112;
    const bellH = 26;
    const bellRect = {
      x: dockLeft + maxDockW - bellW,
      y: dockTop + 5,
      w: bellW,
      h: bellH,
    };

    const dockCount = stage.dockSize;
    const cardGap = compact ? 6 : 10;
    const famW = Math.floor((maxDockW - cardGap * (dockCount - 1)) / dockCount);
    const famTop = dockTop + headerH + 6;
    const famH = Math.max(106, h - famTop - 10);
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
      wallH,
      hallTop,
      hallBottom: dockTop,
      dockTop,
      dockLeft,
      maxDockW,
      seatRects,
      dockRects,
      bellRect,
    };
  }

  startNewGame(stageIndex = 0) {
    this.stageIndex = clamp(stageIndex, 0, STAGES.length - 1);
    this.score = 0;
    this.stageScore = 0;
    this.totalServed = 0;
    this.perfectCount = 0;
    this.departures = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.innExp = 0;
    this.innLevel = 1;
    this.isNewRecord = false;
    this.runTime = 0;
    this._setupStage(this.stageIndex);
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

  _setupStage(idx) {
    const stage = STAGES[idx];
    this.served = 0;
    this.bellCooldown = 0;
    this.spawnTimer = 0.25;
    this.shakeTime = 0;
    this.doorGlow = 0;
    this.particles = [];
    this.popups = [];
    this.banners = [];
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
    this._emitHud(true);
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
    this.popups = [];
    this.banners = [];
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
      guest.shakeTimer = 0.45;
      guest.patience = Math.max(0.5, guest.patience - guest.maxPatience * 0.12);
      this.shakeTime = 0.2;
      this.shakeAmp = 4;
      this.audio.play('mismatch', { volume: 0.7 });
      this._addPopup(cx, cy, '挑剔贵族需双项全中!', '#f87171');
      this._spawnBurst(cx, cy, '#f87171', 8);
      this._emitHud(true);
      return;
    }

    if (matchCount === 0) {
      guest.shakeTimer = 0.45;
      guest.patience = Math.max(0.4, guest.patience - guest.maxPatience * 0.18);
      this.combo = 0;
      this.shakeTime = 0.24;
      this.shakeAmp = 5;
      this.audio.play('mismatch', { volume: 0.72 });
      this._addPopup(cx, cy, '行程与喜好不符!', '#f87171');
      this._spawnBurst(cx, cy, '#ef4444', 10);
      this._emitHud(true);
      return;
    }

    const tier = this.getInnTier();
    const traitBonus = guest.trait === 'picky' ? 1.6 : guest.trait === 'hasty' ? 1.5 : 1.0;

    if (matchCount === 2) {
      // Perfect Match!
      this.combo += 1;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      this.perfectCount += 1;
      const comboMult = 1 + Math.min(this.combo - 1, 8) * 0.2;
      const gained = Math.round(150 * comboMult * tier.scoreMult * traitBonus);
      this.score += gained;
      this.stageScore += gained;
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
      this._spawnBurst(cx, cy, '#facc15', 20);
      this._spawnBurst(cx, cy, '#fef08a', 10);
    } else {
      // Partial Match (1 of 2)
      const keepCombo = this.innLevel >= 4;
      if (!keepCombo) this.combo = 0;
      const gained = Math.round(65 * tier.scoreMult * traitBonus);
      this.score += gained;
      this.stageScore += gained;
      this._gainInnExp(1);
      this.audio.play('partial', { volume: 0.72 });
      const matchedLabel = matchItin ? `行程·${fam.itinerary.name}` : `喜好·${fam.preference.name}`;
      this._addPopup(cx, cy - 6, `+${gained} 命中${matchedLabel}`, '#6ee7b7');
      this._spawnBurst(cx, cy, '#34d399', 12);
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
        this.audio.play('levelup', { volume: 0.85 });
        this.audio.play('latch', { volume: 0.6 });
        this._addBanner(`旅舍升级！Lv.${next.level} ${next.name}`, next.perkText, '#fde047');
        this._spawnBurst(this.width * 0.25, this.layout.wallH, '#f5b942', 16);
        this._spawnBurst(this.width * 0.75, this.layout.wallH, '#f5b942', 16);
      } else {
        break;
      }
    }
  }

  _completeStage() {
    const stage = this.getStage();
    const clearBonus = 200 * stage.id;
    this.score += clearBonus;
    this.stageScore += clearBonus;
    this._clearInteraction();

    if (this.onStatsCommit) {
      const beat = this.onStatsCommit({
        score: this.score,
        maxCombo: this.maxCombo,
        clearedStage: stage.id,
      });
      if (beat) this.isNewRecord = true;
    }

    this.audio.play('coinsBig', { volume: 0.85 });
    this.audio.play('open', { volume: 0.75 });
    this._spawnBurst(this.width * 0.5, this.height * 0.35, '#fde047', 32);

    if (this.stageIndex + 1 >= STAGES.length) {
      this._setState('victory');
    } else {
      this._setState('stage_clear');
    }
  }

  _handleDeparture(seatIndex) {
    const rect = this.layout.seatRects[seatIndex];
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h * 0.45;

    this.travelers[seatIndex] = null;
    this.departures += 1;
    this.combo = 0;
    this.shakeTime = 0.35;
    this.shakeAmp = 7;

    this.audio.play('leave', { volume: 0.78 });
    this.audio.play('warn', { volume: 0.65 });
    this._addPopup(cx, cy, `耐心耗尽离店 (${this.departures}/${MAX_DEPARTURES})`, '#f87171');
    this._spawnBurst(cx, cy, '#ef4444', 16);

    if (this.departures >= MAX_DEPARTURES) {
      this._clearInteraction();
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

  _addBanner(title, sub, color) {
    this.banners.push({ title, sub, color, life: 2.3, maxLife: 2.3 });
  }

  _spawnBurst(x, y, color, count = 12) {
    for (let i = 0; i < count; i++) {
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
    const dt = Math.min((ts - this._lastTs) / 1000, 0.05);
    this._lastTs = ts;
    this.time += dt;

    this._update(dt);
    this._render();

    this._rafId = requestAnimationFrame(this._boundLoop);
  }

  _update(dt) {
    // Update visual effects even on non-playing overlays so transitions stay lively
    if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - dt);
    if (this.doorGlow > 0) this.doorGlow = Math.max(0, this.doorGlow - dt * 1.4);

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

  _bindInput() {
    this.canvas.addEventListener('pointerdown', (ev) => {
      if (this.state !== 'playing') return;
      ev.preventDefault();
      this.audio.unlock();
      const pt = this._getCanvasPoint(ev);

      // Check refresh bell
      if (this._hitTestRect(pt, this.layout.bellRect, 6)) {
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
        const dropPt = { x: pt.x, y: pt.y - (this.pointer.isTouch ? 24 : 0) };
        const s = this._findSeat(dropPt);
        this.pointer.hoverSeat = s !== -1 && this.travelers[s] ? s : -1;
      }
    });

    const endDrag = (ev) => {
      if (!this.pointer.active || ev.pointerId !== this.pointer.id) return;
      const famIdx = this.pointer.familiarIndex;
      const wasDragging = this.pointer.dragging;
      const pt = this._getCanvasPoint(ev);
      const dropPt = { x: pt.x, y: pt.y - (this.pointer.isTouch ? 24 : 0) };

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
  }

  _findFirstRunHintPair() {
    if (this.state !== 'playing' || this.stageIndex !== 0 || this.served >= 2) return null;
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

  _drawTavernScene(ctx) {
    const w = this.width;
    const h = this.height;
    const { wallH, dockTop } = this.layout;
    const tier = this.getInnTier();
    const stage = this.getStage();

    // Base cozy mahogany background
    ctx.fillStyle = '#1a120f';
    ctx.fillRect(0, 0, w, h);

    // Tiled wooden dining hall floor
    const tileDraw = 32;
    for (let y = wallH; y < dockTop; y += tileDraw) {
      for (let x = 0; x < w; x += tileDraw) {
        const hash = ((x / tileDraw) * 13 + (y / tileDraw) * 7) % 11;
        const tid = hash === 0 ? TILES.FLOOR_SPECKLED : hash === 4 ? TILES.FLOOR_WARM : TILES.FLOOR_PLAIN;
        this.atlas.drawTile(ctx, tid, x, y, tileDraw, tileDraw);
      }
    }

    // Warm tavern vignette & stage ambient glow over floor
    const floorGrad = ctx.createRadialGradient(w * 0.5, wallH + (dockTop - wallH) * 0.45, 30, w * 0.5, wallH + (dockTop - wallH) * 0.5, Math.max(w, h) * 0.72);
    floorGrad.addColorStop(0, 'rgba(38, 24, 16, 0.35)');
    floorGrad.addColorStop(1, 'rgba(18, 11, 9, 0.78)');
    ctx.fillStyle = floorGrad;
    ctx.fillRect(0, wallH, w, dockTop - wallH);

    // Inn tier floor shimmer
    ctx.fillStyle = tier.floorTint;
    ctx.fillRect(0, wallH, w, dockTop - wallH);

    // Top stone tavern wall
    ctx.fillStyle = tier.wallTint;
    ctx.fillRect(0, 0, w, wallH);
    const cols = Math.ceil(w / tileDraw);
    const midCol = Math.floor(cols / 2);
    for (let c = 0; c < cols; c++) {
      const tx = c * tileDraw;
      const ty = wallH - tileDraw;
      let tid = c % 2 === 0 ? TILES.WALL_BRICK : TILES.WALL_BRICK_ALT;
      if (c === midCol - 1) tid = TILES.DOOR_LEFT;
      else if (c === midCol) tid = TILES.DOOR_RIGHT;
      else if (this.innLevel >= 2 && (c === 1 || c === cols - 2)) tid = TILES.WALL_BANNER;
      else if (this.innLevel >= 3 && (c === midCol - 3 || c === midCol + 2)) tid = TILES.WALL_BANNER;
      else if (c === 2 || c === cols - 3) tid = TILES.WALL_WINDOW;
      this.atlas.drawTile(ctx, tid, tx, ty, tileDraw, tileDraw);
    }

    // Warm upper timber beam
    ctx.fillStyle = '#241712';
    ctx.fillRect(0, 0, w, Math.max(0, wallH - tileDraw));
    ctx.fillStyle = 'rgba(245, 185, 66, 0.25)';
    ctx.fillRect(0, wallH - 2, w, 2);

    // Door arrival golden glow
    if (this.doorGlow > 0) {
      const dx = midCol * tileDraw;
      const g = ctx.createRadialGradient(dx, wallH - 12, 4, dx, wallH - 12, 54);
      g.addColorStop(0, `rgba(253, 224, 71, ${0.55 * this.doorGlow})`);
      g.addColorStop(1, 'rgba(253, 224, 71, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(dx - 54, 0, 108, wallH + 30);
    }

    // Inn props flanking the tavern doorway (never overlap traveler cards!)
    const doorLeftX = (midCol - 1) * tileDraw;
    const doorRightX = (midCol + 1) * tileDraw;
    const propSize = 22;
    const propY = wallH - propSize - 2;
    if (doorLeftX >= propSize + 8) {
      this.atlas.drawTile(ctx, TILES.BARREL, doorLeftX - propSize - 6, propY, propSize, propSize);
    }
    if (w - doorRightX >= propSize + 8) {
      this.atlas.drawTile(
        ctx,
        this.innLevel >= 3 ? TILES.CHEST_OPEN : TILES.CHEST_CLOSED,
        doorRightX + 6,
        propY,
        propSize,
        propSize,
      );
    }
    if (this.innLevel >= 2 && w >= 520) {
      this.atlas.drawTile(ctx, TILES.SHELF, 18, propY, propSize, propSize);
      this.atlas.drawTile(ctx, TILES.BARREL, w - 18 - propSize, propY, propSize, propSize);
    }

    // Subtle lantern glow orbs along top wall
    const lanternCount = this.innLevel >= 3 ? 4 : 2;
    const pulse = 0.85 + Math.sin(this.time * 3.2) * 0.15;
    for (let i = 0; i < lanternCount; i++) {
      const lx = ((i + 0.5) / lanternCount) * w;
      const ly = wallH - 8;
      const lg = ctx.createRadialGradient(lx, ly, 2, lx, ly, 42 * pulse);
      lg.addColorStop(0, `${stage.ambientAccent}44`);
      lg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(lx, ly, 42 * pulse, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  _drawTravelerBooths(ctx) {
    const rects = this.layout.seatRects;
    const compact = this.width < 440;

    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      const guest = this.travelers[i];
      const isHover = this.pointer.dragging && this.pointer.hoverSeat === i;

      ctx.save();
      // Subtle shake on wrong drop
      if (guest && guest.shakeTimer > 0) {
        const s = Math.sin(guest.shakeTimer * 48) * 5;
        ctx.translate(s, 0);
      }

      // Booth outer shadow
      roundRectPath(ctx, r.x, r.y + 3, r.w, r.h, 12);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
      ctx.fill();

      // Booth main panel
      roundRectPath(ctx, r.x, r.y, r.w, r.h, 12);
      ctx.fillStyle = guest ? 'rgba(42, 29, 24, 0.92)' : 'rgba(28, 19, 16, 0.62)';
      ctx.fill();

      // Booth border
      let borderCol = 'rgba(168, 128, 86, 0.35)';
      let lineW = 1.5;
      if (isHover) {
        borderCol = '#fde047';
        lineW = 3;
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

      if (isHover) {
        roundRectPath(ctx, r.x + 2, r.y + 2, r.w - 4, r.h - 4, 10);
        ctx.fillStyle = 'rgba(253, 224, 71, 0.12)';
        ctx.fill();
      }

      if (!guest) {
        // Empty seat illustration: wooden table + waiting label
        const tSize = 30;
        this.atlas.drawTile(ctx, TILES.TABLE, r.x + r.w / 2 - tSize / 2, r.y + r.h / 2 - tSize / 2 - 8, tSize, tSize);
        ctx.fillStyle = 'rgba(214, 189, 156, 0.55)';
        ctx.font = '600 12px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('空席候客…', r.x + r.w / 2, r.y + r.h / 2 + 22);
        ctx.restore();
        continue;
      }

      // Entrance slide-in scale/offset
      const enterY = guest.enterAnim * -14;
      ctx.translate(0, enterY);

      const pRatio = clamp(guest.patience / guest.maxPatience, 0, 1);
      const pad = compact ? 8 : 11;
      const spriteSize = compact ? (r.h < 165 ? 36 : 42) : 46;

      // Top row: Traveler sprite + Name & Trait badge
      const bob = Math.sin(this.time * 4.2 + guest.bobSeed) * 2.2;
      const sx = r.x + pad;
      const sy = r.y + pad + bob;

      // Warm seat medallion behind sprite
      ctx.fillStyle = 'rgba(245, 185, 66, 0.12)';
      ctx.beginPath();
      ctx.arc(sx + spriteSize / 2, r.y + pad + spriteSize / 2 + 2, spriteSize * 0.52, 0, Math.PI * 2);
      ctx.fill();

      this.atlas.drawTile(ctx, guest.role.tile, sx, sy, spriteSize, spriteSize);

      const textX = sx + spriteSize + 8;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#fef3c7';
      ctx.font = `700 ${compact ? 13 : 14}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.fillText(guest.role.name, textX, r.y + pad + 2);

      // Trait tag or subtitle
      const tagY = r.y + pad + (compact ? 21 : 23);
      if (guest.trait === 'picky') {
        this._drawTag(ctx, textX, tagY, '挑剔·需全中', '#e9d5ff', 'rgba(147, 51, 234, 0.42)');
      } else if (guest.trait === 'hasty') {
        this._drawTag(ctx, textX, tagY, '急躁·高赏', '#fed7aa', 'rgba(234, 88, 12, 0.42)');
      } else {
        ctx.fillStyle = 'rgba(214, 189, 156, 0.72)';
        ctx.font = '500 11px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText('期待匹配灵宠', textX, tagY + 2);
      }

      // Request Speech Bubble (Itinerary + Preference pills)
      const bubbleY = r.y + pad + spriteSize + (compact ? 6 : 10);
      const barAreaH = 22;
      const bubbleH = Math.max(44, r.y + r.h - barAreaH - 6 - bubbleY);
      const bubbleX = r.x + pad;
      const bubbleW = r.w - pad * 2;

      roundRectPath(ctx, bubbleX, bubbleY, bubbleW, bubbleH, 8);
      ctx.fillStyle = 'rgba(24, 16, 13, 0.78)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(245, 224, 185, 0.16)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Two side-by-side requirement pills inside bubble
      const innerPad = 5;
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
      const barY = r.y + r.h - 16;
      const barW = r.w - pad * 2;
      const barH = 9;

      roundRectPath(ctx, barX, barY, barW, barH, 4.5);
      ctx.fillStyle = 'rgba(15, 10, 8, 0.9)';
      ctx.fill();

      const fillColor =
        pRatio > 0.55 ? '#4ade80' : pRatio > 0.28 ? '#f5b942' : '#f87171';
      if (pRatio > 0.01) {
        roundRectPath(ctx, barX, barY, Math.max(8, barW * pRatio), barH, 4.5);
        ctx.fillStyle = fillColor;
        ctx.fill();
      }

      // Seconds indicator at top-right of booth
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillStyle = pRatio <= 0.28 ? '#fca5a5' : 'rgba(245, 224, 185, 0.72)';
      ctx.font = '700 11px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(`${Math.ceil(guest.patience)}s`, r.x + r.w - pad, r.y + pad + 2);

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
    const { dockTop, dockLeft, maxDockW, dockRects, bellRect } = this.layout;
    const w = this.width;
    const h = this.height;
    const compact = w < 440;

    // Dock timber deck backdrop
    const dockGrad = ctx.createLinearGradient(0, dockTop, 0, h);
    dockGrad.addColorStop(0, '#2a1c16');
    dockGrad.addColorStop(1, '#18100d');
    ctx.fillStyle = dockGrad;
    ctx.fillRect(0, dockTop, w, h - dockTop);

    // Top golden divider line
    ctx.fillStyle = 'rgba(245, 185, 66, 0.45)';
    ctx.fillRect(0, dockTop, w, 2);

    // Dock header: Inn Upgrade bar on left + Refresh Bell on right
    const tier = this.getInnTier();
    const nextTier = this.getNextInnTier();
    const labelX = dockLeft;
    const labelY = dockTop + 18;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fde68a';
    ctx.font = `700 ${compact ? 11 : 12}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    const innTitle = `灵宠窝 · Lv.${tier.level} ${tier.name}`;
    ctx.fillText(innTitle, labelX, labelY);

    // Mini Inn Upgrade progress bar right next to title
    const barX = labelX + ctx.measureText(innTitle).width + 8;
    const barMaxW = bellRect.x - barX - 10;
    if (barMaxW >= 42) {
      const barW = Math.min(110, barMaxW);
      const barY = dockTop + 14;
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
    roundRectPath(ctx, bellRect.x, bellRect.y, bellRect.w, bellRect.h, 7);
    ctx.fillStyle = bellReady ? 'rgba(245, 185, 66, 0.22)' : 'rgba(68, 52, 44, 0.55)';
    ctx.fill();
    ctx.strokeStyle = bellReady ? 'rgba(245, 185, 66, 0.8)' : 'rgba(148, 130, 118, 0.35)';
    ctx.lineWidth = 1.2;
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
      roundRectPath(ctx, r.x, r.y, r.w, r.h, 10);
      ctx.fillStyle = isSelected ? 'rgba(72, 50, 32, 0.96)' : 'rgba(46, 33, 27, 0.92)';
      ctx.fill();

      ctx.strokeStyle = isSelected
        ? '#fde047'
        : `${fam.species.accent}66`;
      ctx.lineWidth = isSelected ? 2.5 : 1.5;
      ctx.stroke();

      // Familiar sprite + species label + compact trait badges (vertically balanced)
      const spriteSize = r.w < 74 ? 34 : 42;
      const showName = r.h >= 122 && r.w >= 72;
      const badgeW = r.w - 8;
      const badgeH = 23;
      const innerH = spriteSize + (showName ? 18 : 6) + badgeH * 2 + 5;
      const startY = r.y + Math.max(6, Math.round((r.h - innerH) / 2));
      const bob = Math.sin(this.time * 4.5 + fam.bobSeed) * 2;

      this.atlas.drawTile(
        ctx,
        fam.species.tile,
        r.x + r.w / 2 - spriteSize / 2,
        startY + bob,
        spriteSize,
        spriteSize,
      );

      let curY = startY + spriteSize + 4;
      if (showName) {
        ctx.fillStyle = 'rgba(245, 224, 185, 0.78)';
        ctx.font = '600 10px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(fam.species.name, r.x + r.w / 2, curY);
        curY += 14;
      }

      this._drawFamiliarMiniBadge(ctx, r.x + 4, curY, badgeW, badgeH, fam.itinerary);
      this._drawFamiliarMiniBadge(ctx, r.x + 4, curY + badgeH + 5, badgeW, badgeH, fam.preference);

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
    if (this.pointer.dragging) return;
    const pair = this._findFirstRunHintPair();
    if (!pair) return;

    const famR = this.layout.dockRects[pair.fam];
    const seatR = this.layout.seatRects[pair.seat];
    if (!famR || !seatR) return;

    const sx = famR.x + famR.w / 2;
    const sy = famR.y + 12;
    const ex = seatR.x + seatR.w / 2;
    const ey = seatR.y + seatR.h - 22;

    const pulse = 0.55 + Math.sin(this.time * 5.2) * 0.45;
    ctx.save();

    // Pulsing highlight rings on source familiar and target guest
    roundRectPath(ctx, famR.x - 2, famR.y - 2, famR.w + 4, famR.h + 4, 12);
    ctx.strokeStyle = `rgba(253, 224, 71, ${pulse})`;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Curved dashed arrow
    ctx.beginPath();
    const ctrlX = (sx + ex) / 2 + (sx < ex ? -28 : 28);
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
    roundRectPath(ctx, mx - 54, my - 13, 108, 26, 13);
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
    const fy = this.pointer.y - (this.pointer.isTouch ? 24 : 0);

    ctx.save();
    // Magic golden tether arc from home slot
    ctx.beginPath();
    ctx.moveTo(home.x + home.w / 2, home.y + home.h / 2);
    ctx.quadraticCurveTo(
      (home.x + home.w / 2 + fx) / 2,
      Math.min(home.y, fy) - 24,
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
    const cardH = 88;
    const rx = fx - cardW / 2;
    const ry = fy - cardH / 2;

    roundRectPath(ctx, rx, ry + 8, cardW, cardH, 12);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.fill();

    roundRectPath(ctx, rx, ry, cardW, cardH, 12);
    ctx.fillStyle = 'rgba(56, 39, 30, 0.96)';
    ctx.fill();
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    this.atlas.drawTile(ctx, fam.species.tile, fx - 22, ry + 6, 44, 44);
    this._drawFamiliarMiniBadge(ctx, rx + 5, ry + 54, 51, 26, fam.itinerary);
    this._drawFamiliarMiniBadge(ctx, rx + 60, ry + 54, 51, 26, fam.preference);

    ctx.restore();
  }

  _drawEffects(ctx) {
    // Particles
    for (const p of this.particles) {
      const alpha = clamp(p.life / p.maxLife, 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.fillRect(Math.round(p.x - p.size / 2), Math.round(p.y - p.size / 2), Math.round(p.size), Math.round(p.size));
      ctx.restore();
    }

    // Floating score / status popups
    for (const pop of this.popups) {
      const alpha = clamp(pop.life / pop.maxLife, 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = '800 14px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(18, 10, 8, 0.92)';
      ctx.strokeText(pop.text, pop.x, pop.y);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
      ctx.restore();
    }

    // Inn Upgrade Banners
    for (const b of this.banners) {
      const alpha = clamp(Math.min(b.life * 2, (b.maxLife - b.life) * 5 + 0.2), 0, 1);
      const bw = Math.min(this.width - 28, 320);
      const bh = 54;
      const bx = (this.width - bw) / 2;
      const by = this.layout.wallH + 14;
      ctx.save();
      ctx.globalAlpha = alpha;
      roundRectPath(ctx, bx, by, bw, bh, 12);
      ctx.fillStyle = 'rgba(28, 18, 13, 0.95)';
      ctx.fill();
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = b.color;
      ctx.font = '800 15px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(b.title, this.width / 2, by + 20);
      ctx.fillStyle = '#fef3c7';
      ctx.font = '600 11px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(b.sub, this.width / 2, by + 39);
      ctx.restore();
    }
  }
}
