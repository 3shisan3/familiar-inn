import { SpriteAtlas } from './assets.js';
import { SoundManager } from './audio.js';
import { GAME_VERSION, STAGES } from './config.js';
import { FamiliarInnEngine } from './engine.js';
import { loadSave, persistSave } from './storage.js';

const el = {
  hudStage: document.getElementById('hud-stage'),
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
  btnGuideClose: document.getElementById('btn-guide-close'),

  overlayPause: document.getElementById('overlay-pause'),
  pauseReason: document.getElementById('pause-reason'),
  btnResume: document.getElementById('btn-resume'),
  btnPauseRestart: document.getElementById('btn-pause-restart'),
  btnPauseHome: document.getElementById('btn-pause-home'),

  overlayResult: document.getElementById('overlay-result'),
  resultBadge: document.getElementById('result-badge'),
  resultRecordBadge: document.getElementById('result-record-badge'),
  resultTitle: document.getElementById('result-title'),
  resultDesc: document.getElementById('result-desc'),
  statScore: document.getElementById('stat-score'),
  statBest: document.getElementById('stat-best'),
  statPerfect: document.getElementById('stat-perfect'),
  statInn: document.getElementById('stat-inn'),
  btnResultPrimary: document.getElementById('btn-result-primary'),
  btnResultPrimaryText: document.getElementById('btn-result-primary-text'),
  btnResultRetry: document.getElementById('btn-result-retry'),
  btnResultHome: document.getElementById('btn-result-home'),

  canvas: document.getElementById('game-canvas'),
};

const save = loadSave();
let selectedStageIndex = 0;
let guidePausedGame = false;

const atlas = new SpriteAtlas();
const audio = new SoundManager(save.muted);

function updateMuteUI() {
  const iconPath = save.muted ? 'assets/ui/icons/audioOff.png' : 'assets/ui/icons/audioOn.png';
  el.iconMute.src = iconPath;
  el.iconTitleMute.src = iconPath;
  el.textTitleMute.textContent = save.muted ? '音效关' : '音效开';
  el.btnMute.classList.toggle('muted', save.muted);
}

function renderStageSelector() {
  el.stageSelector.innerHTML = '';
  STAGES.forEach((stage, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `stage-card${idx === selectedStageIndex ? ' selected' : ''}`;
    btn.dataset.stage = String(idx);
    const cleared = save.highestStageCleared >= stage.id;
    btn.innerHTML = `
      <span class="stage-head">
        <span>第 ${stage.id} 关 · ${stage.name}</span>
        ${cleared ? '<span class="stage-badge-clear">已通关</span>' : ''}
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
  guidePausedGame = fromPlaying;
  if (fromPlaying && engine.state === 'playing') {
    engine.pause(false);
    el.overlayPause.classList.add('hidden');
  }
  el.overlayGuide.classList.remove('hidden');
  audio.play('guide', { volume: 0.65 });
}

function closeGuide() {
  el.overlayGuide.classList.add('hidden');
  save.tutorialSeen = true;
  persistSave(save);
  audio.play('click', { volume: 0.6 });
  if (guidePausedGame && engine.state === 'paused') {
    guidePausedGame = false;
    engine.resume();
  }
}

function showResult(state, snap) {
  const isWin = state === 'stage_clear' || state === 'victory';
  el.resultBadge.className = `result-badge ${isWin ? 'win' : 'lose'}`;
  el.resultBadge.textContent =
    state === 'victory' ? '全关制霸' : state === 'stage_clear' ? '关卡达成' : '营业失败';

  el.resultRecordBadge.classList.toggle('hidden', !snap.isNewRecord || snap.score === 0);

  if (state === 'victory') {
    el.resultTitle.textContent = '星辉大旅舍 · 传奇开业！';
    el.resultDesc.textContent = '四座旅舍全部达成目标，所有旅客都找到了心仪灵宠！';
    el.btnResultPrimaryText.textContent = '再开一轮挑战';
  } else if (state === 'stage_clear') {
    const nextStage = STAGES[snap.stageIndex + 1];
    el.resultTitle.textContent = `${snap.stageName} · 圆满打烊`;
    el.resultDesc.textContent = `下一站「第 ${nextStage.id} 关 · ${nextStage.name}」：${nextStage.subtitle}`;
    el.btnResultPrimaryText.textContent = `前往第 ${nextStage.id} 关`;
  } else {
    el.resultTitle.textContent = '三位旅客遗憾离店';
    el.resultDesc.textContent = '别气馁！优先照看耐心条泛红的旅客，善用「摇铃换宠」快速刷新组合。';
    el.btnResultPrimaryText.textContent = '立即重开本关';
  }

  el.statScore.textContent = String(snap.score);
  el.statBest.textContent = String(save.bestScore);
  el.statPerfect.textContent = `${snap.perfectCount} / x${snap.maxCombo}`;
  el.statInn.textContent = `Lv.${snap.innLevel} ${snap.innName}`;

  el.overlayResult.classList.remove('hidden');
}

const engine = new FamiliarInnEngine({
  canvas: el.canvas,
  atlas,
  audio,
  onHudChange: updateHud,
  onStatsCommit: ({ score, maxCombo, clearedStage }) => {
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
    persistSave(save);
    updateRecordsUI();
    return beatBest;
  },
  onStateChange: (nextState, snap, meta) => {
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

// Wire button interactions
el.btnStartGame.addEventListener('click', () => {
  audio.unlock();
  audio.play('open', { volume: 0.72 });
  engine.startNewGame(selectedStageIndex);
  if (!save.tutorialSeen) {
    openGuide({ fromPlaying: true });
  }
});

el.btnTitleGuide.addEventListener('click', () => {
  audio.unlock();
  openGuide({ fromPlaying: false });
});

el.btnTitleMute.addEventListener('click', () => {
  audio.unlock();
  toggleMute();
});

el.btnGuide.addEventListener('click', () => {
  audio.unlock();
  if (engine.state === 'playing') {
    openGuide({ fromPlaying: true });
  } else if (engine.state === 'title') {
    openGuide({ fromPlaying: false });
  }
});

el.btnGuideClose.addEventListener('click', () => {
  audio.unlock();
  closeGuide();
});

el.btnMute.addEventListener('click', () => {
  audio.unlock();
  toggleMute();
});

el.btnPause.addEventListener('click', () => {
  audio.unlock();
  if (engine.state === 'playing') {
    audio.play('close', { volume: 0.6 });
    engine.pause(false);
  } else if (engine.state === 'paused' && !guidePausedGame) {
    audio.play('open', { volume: 0.6 });
    engine.resume();
  }
});

el.btnResume.addEventListener('click', () => {
  audio.unlock();
  audio.play('open', { volume: 0.65 });
  engine.resume();
});

el.btnPauseRestart.addEventListener('click', () => {
  audio.unlock();
  audio.play('click', { volume: 0.65 });
  engine.startNewGame(engine.stageIndex);
});

el.btnPauseHome.addEventListener('click', () => {
  audio.unlock();
  audio.play('close', { volume: 0.6 });
  engine.returnToTitle();
});

el.btnResultPrimary.addEventListener('click', () => {
  audio.unlock();
  audio.play('open', { volume: 0.7 });
  if (engine.state === 'stage_clear') {
    engine.startNextStage();
  } else if (engine.state === 'victory') {
    engine.startNewGame(0);
  } else {
    engine.startNewGame(engine.stageIndex);
  }
});

el.btnResultRetry.addEventListener('click', () => {
  audio.unlock();
  audio.play('click', { volume: 0.65 });
  engine.startNewGame(engine.stageIndex);
});

el.btnResultHome.addEventListener('click', () => {
  audio.unlock();
  audio.play('close', { volume: 0.6 });
  engine.returnToTitle();
});

// Keyboard shortcuts
window.addEventListener('keydown', (ev) => {
  if (ev.repeat) return;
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
  }
});

// Auto-pause when tab becomes hidden or window loses focus
document.addEventListener('visibilitychange', () => {
  if (document.hidden && engine.state === 'playing') {
    engine.pause(true);
  }
});

window.addEventListener('blur', () => {
  if (engine.state === 'playing') {
    engine.pause(true);
  }
});

window.addEventListener('resize', () => {
  engine.resize();
});

// Read-only diagnostics handle for automated verification
window.__FAMILIAR_INN__ = {
  version: GAME_VERSION,
  getSnapshot: () => engine.getSnapshot(),
  getSave: () => ({ ...save }),
  getAudioState: () => ({
    muted: audio.muted,
    loaded: audio.loaded,
    decodedCount: audio.buffers.size,
  }),
};

async function boot() {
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
