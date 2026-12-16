import { SpriteAtlas } from './assets.js';
import { SoundManager } from './audio.js';
import { GAME_VERSION, GRADE_RANK, STAGES } from './config.js';
import { FamiliarInnEngine } from './engine.js';
import { loadSave, persistSave } from './storage.js';

const el = {
  appShell: document.querySelector('.app-shell'),
  versionFoot: document.getElementById('version-foot'),
  pauseVersionFoot: document.getElementById('pause-version-foot'),
  resultVersionFoot: document.getElementById('result-version-foot'),
  hudStage: document.getElementById('hud-stage'),
  hudScoreBox: document.getElementById('hud-score-box'),
  hudScore: document.getElementById('hud-score'),
  hudBest: document.getElementById('hud-best'),
  hudProgressText: document.getElementById('hud-progress-text'),
  hudProgressFill: document.getElementById('hud-progress-fill'),
  hudCombo: document.getElementById('hud-combo'),
  hudStrikes: document.getElementById('hud-strikes'),
  btnGuide: document.getElementById('btn-guide'),
  btnMute: document.getElementById('btn-mute'),
  iconMute: document.getElementById('icon-mute'),
  btnPause: document.getElementById('btn-pause'),

  overlayTitle: document.getElementById('overlay-title'),
  titleBestScore: document.getElementById('title-best-score'),
  titleBestCombo: document.getElementById('title-best-combo'),
  stageSelector: document.getElementById('stage-selector'),
  btnStartGame: document.getElementById('btn-start-game'),
  btnTitleGuide: document.getElementById('btn-title-guide'),
  btnTitleMute: document.getElementById('btn-title-mute'),
  iconTitleMute: document.getElementById('icon-title-mute'),
  textTitleMute: document.getElementById('text-title-mute'),

  overlayGuide: document.getElementById('overlay-guide'),
  btnGuideX: document.getElementById('btn-guide-x'),
  btnGuideClose: document.getElementById('btn-guide-close'),
  btnGuideDismissAll: document.getElementById('btn-guide-dismiss-all'),

  overlayPause: document.getElementById('overlay-pause'),
  pauseReason: document.getElementById('pause-reason'),
  btnResume: document.getElementById('btn-resume'),
  btnPauseRestart: document.getElementById('btn-pause-restart'),
  btnPauseHome: document.getElementById('btn-pause-home'),

  overlayResult: document.getElementById('overlay-result'),
  resultBadge: document.getElementById('result-badge'),
  resultGradePill: document.getElementById('result-grade-pill'),
  resultGradeText: document.getElementById('result-grade-text'),
  resultRecordBadge: document.getElementById('result-record-badge'),
  resultTitle: document.getElementById('result-title'),
  resultDesc: document.getElementById('result-desc'),
  statScore: document.getElementById('stat-score'),
  statBest: document.getElementById('stat-best'),
  statPerfect: document.getElementById('stat-perfect'),
  statInn: document.getElementById('stat-inn'),
  resultBestPairing: document.getElementById('result-best-pairing'),
  pairingFamImg: document.getElementById('pairing-fam-img'),
  pairingRoleImg: document.getElementById('pairing-role-img'),
  pairingSummary: document.getElementById('pairing-summary'),
  pairingScore: document.getElementById('pairing-score'),
  resultGoalIcon: document.getElementById('result-goal-icon'),
  resultNextGoal: document.getElementById('result-next-goal'),
  btnResultPrimary: document.getElementById('btn-result-primary'),
  btnResultPrimaryText: document.getElementById('btn-result-primary-text'),
  btnResultRetry: document.getElementById('btn-result-retry'),
  btnResultHome: document.getElementById('btn-result-home'),

  canvas: document.getElementById('game-canvas'),
};

const save = loadSave();
let selectedStageIndex = 0;
let guidePausedGame = false;
let lastActionTs = 0;

function allowAction(cooldownMs = 120) {
  const now = performance.now();
  if (now - lastActionTs < cooldownMs) return false;
  lastActionTs = now;
  return true;
}

function pulseElement(node, cls) {
  if (!node) return;
  node.classList.remove(cls);
  // Trigger reflow to restart CSS keyframe cleanly
  void node.offsetWidth;
  node.classList.add(cls);
}

const atlas = new SpriteAtlas();
const audio = new SoundManager(save.muted);

function updateMuteUI() {
  const iconPath = save.muted ? 'assets/ui/icons/audioOff.png' : 'assets/ui/icons/audioOn.png';
  el.iconMute.src = iconPath;
  el.iconTitleMute.src = iconPath;
  el.textTitleMute.textContent = save.muted ? '音效关' : '音效开';
  el.btnMute.classList.toggle('muted', save.muted);
}

function tileSrc(tileId) {
  return `assets/sprites/tiny-dungeon/tile_${String(tileId).padStart(4, '0')}.png`;
}

function syncVersionUI() {
  if (el.appShell) el.appShell.dataset.version = GAME_VERSION;
  if (el.versionFoot) el.versionFoot.textContent = `familiar-inn · v${GAME_VERSION} · 离线可玩`;
  if (el.pauseVersionFoot) el.pauseVersionFoot.textContent = `familiar-inn · v${GAME_VERSION}`;
  if (el.resultVersionFoot) el.resultVersionFoot.textContent = `familiar-inn · v${GAME_VERSION}`;
}

function renderStageSelector() {
  el.stageSelector.innerHTML = '';
  STAGES.forEach((stage, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `stage-card${idx === selectedStageIndex ? ' selected' : ''}`;
    btn.dataset.stage = String(idx);
    const cleared = save.highestStageCleared >= stage.id;
    const savedGrade = save.stageGrades ? save.stageGrades[String(stage.id)] : null;
    const badgeHtml = savedGrade
      ? `<span class="stage-badge-grade grade-${savedGrade}">${savedGrade} 级</span>`
      : cleared
        ? '<span class="stage-badge-clear">已通关</span>'
        : '';
    btn.innerHTML = `
      <span class="stage-head">
        <span>第 ${stage.id} 关 · ${stage.name}</span>
        ${badgeHtml}
      </span>
      <span class="stage-desc">${stage.subtitle}</span>
    `;
    btn.addEventListener('click', () => {
      audio.unlock();
      audio.play('click', { volume: 0.6 });
      selectedStageIndex = idx;
      renderStageSelector();
    });
    el.stageSelector.appendChild(btn);
  });
}

function updateRecordsUI() {
  el.titleBestScore.textContent = String(save.bestScore);
  el.titleBestCombo.textContent = String(save.bestCombo);
  el.hudBest.textContent = String(save.bestScore);
}

function updateHud(snap) {
  el.hudStage.textContent = `第 ${snap.stageId} 关 · ${snap.stageName}`;
  el.hudScore.textContent = String(snap.score);
  el.hudBest.textContent = String(Math.max(save.bestScore, snap.score));
  el.hudProgressText.textContent = `接待 ${snap.served}/${snap.targetServed}`;
  const pct = Math.min(100, Math.round((snap.served / Math.max(1, snap.targetServed)) * 100));
  el.hudProgressFill.style.width = `${pct}%`;

  el.hudCombo.textContent = `连击 x${snap.combo}`;
  el.hudCombo.classList.toggle('hot', snap.combo >= 2);

  const dots = el.hudStrikes.querySelectorAll('.strike-dot');
  dots.forEach((dot, idx) => {
    dot.classList.toggle('lost', idx < snap.departures);
  });
}

function hideAllOverlays() {
  el.overlayTitle.classList.add('hidden');
  el.overlayGuide.classList.add('hidden');
  el.overlayPause.classList.add('hidden');
  el.overlayResult.classList.add('hidden');
}

function openGuide({ fromPlaying = false } = {}) {
  if (!el.overlayGuide.classList.contains('hidden')) return;
  guidePausedGame = fromPlaying;
  if (fromPlaying && engine.state === 'playing') {
    engine.pause(false);
    el.overlayPause.classList.add('hidden');
  }
  el.overlayGuide.classList.remove('hidden');
  audio.play('guide', { volume: 0.65 });
}

function closeGuide({ dismissInGameHints = false } = {}) {
  if (el.overlayGuide.classList.contains('hidden')) return;
  el.overlayGuide.classList.add('hidden');
  save.tutorialSeen = true;
  if (dismissInGameHints) {
    save.hintsDismissed = true;
    engine.dismissHints();
  }
  persistSave(save);
  audio.play('click', { volume: 0.6 });
  if (guidePausedGame && engine.state === 'paused') {
    guidePausedGame = false;
    engine.resume();
  } else {
    guidePausedGame = false;
  }
}

function showResult(state, snap) {
  const isWin = state === 'stage_clear' || state === 'victory';
  const settlement = snap.settlement || null;
  el.resultBadge.className = `result-badge ${isWin ? 'win' : 'lose'}`;
  el.resultBadge.textContent =
    state === 'victory' ? '全关制霸' : state === 'stage_clear' ? '关卡达成' : '营业失败';

  if (isWin && settlement && settlement.grade) {
    el.resultGradePill.className = `result-grade-pill grade-${settlement.grade}`;
    el.resultGradeText.textContent = `${settlement.grade} 级 · ${settlement.gradeTitle}`;
  } else {
    el.resultGradePill.className = 'result-grade-pill hidden';
  }

  el.resultRecordBadge.classList.toggle('hidden', !snap.isNewRecord || snap.score === 0);

  if (state === 'victory') {
    el.resultTitle.textContent = '星辉大旅舍 · 传奇开业！';
    el.resultDesc.textContent =
      (settlement && settlement.commentary) ||
      '四座旅舍全部达成目标，所有旅客都找到了心仪灵宠！';
    el.btnResultPrimaryText.textContent = '再开一轮挑战';
  } else if (state === 'stage_clear') {
    const nextStage = STAGES[snap.stageIndex + 1];
    el.resultTitle.textContent = `${snap.stageName} · 圆满打烊`;
    el.resultDesc.textContent =
      (settlement && settlement.commentary) ||
      `下一站「第 ${nextStage.id} 关 · ${nextStage.name}」：${nextStage.subtitle}`;
    el.btnResultPrimaryText.textContent = `前往第 ${nextStage.id} 关`;
  } else {
    el.resultTitle.textContent = '三位旅客遗憾离店';
    el.resultDesc.textContent =
      (settlement && settlement.commentary) ||
      '别气馁！优先照看耐心条泛红的旅客，善用「摇铃换宠」快速刷新组合。';
    el.btnResultPrimaryText.textContent = '立即重开本关';
  }

  el.statScore.textContent = String(snap.score);
  el.statBest.textContent = String(save.bestScore);
  el.statPerfect.textContent = `${snap.perfectCount} / x${snap.maxCombo}`;
  el.statInn.textContent = `Lv.${snap.innLevel} ${snap.innName}`;

  const bestPairing = (settlement && settlement.bestPairing) || snap.bestPairing;
  if (bestPairing) {
    el.pairingFamImg.src = tileSrc(bestPairing.speciesTile);
    el.pairingFamImg.alt = bestPairing.speciesName;
    el.pairingRoleImg.src = tileSrc(bestPairing.roleTile);
    el.pairingRoleImg.alt = bestPairing.roleName;
    const tag = bestPairing.perfect ? '完美' : '单项';
    const comboText = bestPairing.combo >= 2 ? ` · x${bestPairing.combo}` : '';
    el.pairingSummary.textContent = `${bestPairing.speciesName} × ${bestPairing.roleName}（${bestPairing.itineraryName}+${bestPairing.preferenceName}·${tag}${comboText}）`;
    el.pairingScore.textContent = `+${bestPairing.gained}`;
    el.pairingScore.classList.remove('hidden');
  } else {
    el.pairingFamImg.src = tileSrc(108);
    el.pairingFamImg.alt = '苔藓史莱姆';
    el.pairingRoleImg.src = tileSrc(84);
    el.pairingRoleImg.alt = '星袍法师';
    el.pairingSummary.textContent = '本局尚未完成配对，点选或拖动灵宠即可开始接待！';
    el.pairingScore.classList.add('hidden');
  }

  el.resultGoalIcon.src = isWin ? 'assets/ui/icons/star.png' : 'assets/ui/icons/warning.png';
  el.resultNextGoal.textContent =
    (settlement && settlement.nextGoal) || '进阶目标：冲击 0 离店与更高完美连击！';

  el.overlayResult.classList.remove('hidden');
}

const engine = new FamiliarInnEngine({
  canvas: el.canvas,
  atlas,
  audio,
  hintsDismissed: save.hintsDismissed,
  onHudChange: updateHud,
  onDismissHints: () => {
    save.hintsDismissed = true;
    persistSave(save);
  },
  onFeedback: (ev) => {
    if (ev.type === 'perfect' || ev.type === 'levelup') {
      pulseElement(el.hudScoreBox, 'hud-pop');
      pulseElement(el.hudCombo, 'hud-pop');
    } else if (ev.type === 'score') {
      pulseElement(el.hudScoreBox, 'hud-pop');
    } else if (ev.type === 'hit' || ev.type === 'departure') {
      pulseElement(el.hudStrikes, 'hud-hit-shake');
    }
  },
  onStatsCommit: ({ score, maxCombo, clearedStage, stageId, stageGrade }) => {
    let beatBest = false;
    if (score > save.bestScore) {
      save.bestScore = score;
      beatBest = true;
    }
    if (maxCombo > save.bestCombo) {
      save.bestCombo = maxCombo;
    }
    if (clearedStage > save.highestStageCleared) {
      save.highestStageCleared = clearedStage;
    }
    if (stageId && stageGrade && GRADE_RANK[stageGrade]) {
      if (!save.stageGrades || typeof save.stageGrades !== 'object') {
        save.stageGrades = {};
      }
      const key = String(stageId);
      const prevRank = GRADE_RANK[save.stageGrades[key]] || 0;
      if (GRADE_RANK[stageGrade] > prevRank) {
        save.stageGrades[key] = stageGrade;
      }
    }
    persistSave(save);
    updateRecordsUI();
    return beatBest;
  },
  onStateChange: (nextState, snap, meta) => {
    if (nextState !== 'paused') {
      guidePausedGame = false;
    }
    hideAllOverlays();
    if (nextState === 'title') {
      renderStageSelector();
      updateRecordsUI();
      el.overlayTitle.classList.remove('hidden');
    } else if (nextState === 'paused') {
      if (!guidePausedGame) {
        el.pauseReason.textContent = meta.auto
          ? '检测到切换后台，已为你自动暂停，旅客耐心不会流失。'
          : '旅客耐心已冻结，随时可恢复营业。';
        el.overlayPause.classList.remove('hidden');
      }
    } else if (nextState === 'stage_clear' || nextState === 'victory' || nextState === 'game_over') {
      showResult(nextState, snap);
    }
  },
});

function toggleMute() {
  save.muted = !save.muted;
  audio.setMuted(save.muted);
  persistSave(save);
  updateMuteUI();
  if (!save.muted) {
    audio.play('click', { volume: 0.65 });
  }
}

// Wire button interactions with rapid-click debounce on state transitions
el.btnStartGame.addEventListener('click', () => {
  if (!allowAction(140)) return;
  audio.unlock();
  audio.play('open', { volume: 0.72 });
  guidePausedGame = false;
  engine.startNewGame(selectedStageIndex);
  if (!save.tutorialSeen) {
    openGuide({ fromPlaying: true });
  }
});

el.btnTitleGuide.addEventListener('click', () => {
  if (!allowAction(100)) return;
  audio.unlock();
  openGuide({ fromPlaying: false });
});

el.btnTitleMute.addEventListener('click', () => {
  audio.unlock();
  toggleMute();
});

el.btnGuide.addEventListener('click', () => {
  if (!allowAction(100)) return;
  audio.unlock();
  if (!el.overlayGuide.classList.contains('hidden')) {
    closeGuide();
  } else if (engine.state === 'playing') {
    openGuide({ fromPlaying: true });
  } else if (engine.state === 'title') {
    openGuide({ fromPlaying: false });
  }
});

el.btnGuideX.addEventListener('click', () => {
  audio.unlock();
  closeGuide();
});

el.btnGuideClose.addEventListener('click', () => {
  audio.unlock();
  closeGuide();
});

el.btnGuideDismissAll.addEventListener('click', () => {
  audio.unlock();
  closeGuide({ dismissInGameHints: true });
});

el.overlayGuide.addEventListener('click', (ev) => {
  if (ev.target === el.overlayGuide) {
    audio.unlock();
    closeGuide();
  }
});

el.btnMute.addEventListener('click', () => {
  audio.unlock();
  toggleMute();
});

el.btnPause.addEventListener('click', () => {
  if (!allowAction(100)) return;
  audio.unlock();
  if (!el.overlayGuide.classList.contains('hidden')) {
    closeGuide();
    return;
  }
  if (engine.state === 'playing') {
    audio.play('close', { volume: 0.6 });
    engine.pause(false);
  } else if (engine.state === 'paused' && !guidePausedGame) {
    audio.play('open', { volume: 0.6 });
    engine.resume();
  }
});

el.btnResume.addEventListener('click', () => {
  if (!allowAction(120)) return;
  audio.unlock();
  audio.play('open', { volume: 0.65 });
  guidePausedGame = false;
  engine.resume();
});

el.btnPauseRestart.addEventListener('click', () => {
  if (!allowAction(150)) return;
  audio.unlock();
  audio.play('latch', { volume: 0.65 });
  guidePausedGame = false;
  engine.startNewGame(engine.stageIndex, { isRestart: true });
});

el.btnPauseHome.addEventListener('click', () => {
  if (!allowAction(150)) return;
  audio.unlock();
  audio.play('close', { volume: 0.6 });
  guidePausedGame = false;
  engine.returnToTitle();
});

el.btnResultPrimary.addEventListener('click', () => {
  if (!allowAction(150)) return;
  audio.unlock();
  audio.play('open', { volume: 0.7 });
  guidePausedGame = false;
  if (engine.state === 'stage_clear') {
    engine.startNextStage();
  } else if (engine.state === 'victory') {
    engine.startNewGame(0, { isRestart: true });
  } else if (engine.state === 'game_over') {
    engine.startNewGame(engine.stageIndex, { isRestart: true });
  }
});

el.btnResultRetry.addEventListener('click', () => {
  if (!allowAction(150)) return;
  audio.unlock();
  audio.play('latch', { volume: 0.65 });
  guidePausedGame = false;
  engine.startNewGame(engine.stageIndex, { isRestart: true });
});

el.btnResultHome.addEventListener('click', () => {
  if (!allowAction(150)) return;
  audio.unlock();
  audio.play('close', { volume: 0.6 });
  guidePausedGame = false;
  engine.returnToTitle();
});

// Keyboard shortcuts (hybrid keyboard + mouse + touch safe)
window.addEventListener('keydown', (ev) => {
  if (ev.repeat) return;
  if (ev.key === ' ' || ev.key === 'ArrowUp' || ev.key === 'ArrowDown' || ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
    ev.preventDefault();
  }
  if (ev.key === 'Escape' || ev.key === 'p' || ev.key === 'P') {
    if (!el.overlayGuide.classList.contains('hidden')) {
      closeGuide();
    } else if (engine.state === 'playing') {
      engine.pause(false);
    } else if (engine.state === 'paused') {
      engine.resume();
    }
  } else if (ev.key === 'm' || ev.key === 'M') {
    toggleMute();
  } else if ((ev.key === 'r' || ev.key === 'R') && engine.state === 'playing') {
    engine.ringRefreshBell();
  } else if (engine.state === 'playing' && ev.key >= '1' && ev.key <= '5') {
    engine.selectFamiliarByKey(Number(ev.key) - 1);
  } else if (engine.state === 'playing' && (ev.key === ' ' || ev.key === 'Enter')) {
    engine.confirmSelectedToBestSeat();
  }
});

// Auto-pause when tab becomes hidden or window loses focus
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    audio.suspend();
    if (engine.state === 'playing') {
      engine.pause(true);
    }
  }
});

window.addEventListener('blur', () => {
  if (engine.state === 'playing') {
    engine.pause(true);
  }
});

window.addEventListener('pagehide', () => {
  if (engine.state === 'playing') {
    engine.pause(true);
  }
});

window.addEventListener('resize', () => {
  engine.resize();
});

window.addEventListener('orientationchange', () => {
  setTimeout(() => engine.resize(), 60);
});

// Read-only diagnostics handle for automated verification
window.__FAMILIAR_INN__ = {
  version: GAME_VERSION,
  getSnapshot: () => engine.getSnapshot(),
  getSave: () => ({ ...save }),
  getPerfMetrics: () => engine.getPerfMetrics(),
  getAudioState: () => ({
    muted: audio.muted,
    loaded: audio.loaded,
    decodedCount: audio.buffers.size,
  }),
};

async function boot() {
  syncVersionUI();
  updateMuteUI();
  updateRecordsUI();
  renderStageSelector();

  try {
    await Promise.all([atlas.load(), audio.preload()]);
  } catch (err) {
    console.error('Asset preload failed:', err);
  }

  engine.startLoop();
  updateHud(engine.getSnapshot());
}

boot();
