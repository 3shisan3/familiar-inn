const STORAGE_KEY = 'familiar_inn_save_v1';

const DEFAULT_SAVE = {
  bestScore: 0,
  bestCombo: 0,
  highestStageCleared: 0,
  stageGrades: {},
  muted: false,
  tutorialSeen: false,
  hintsDismissed: false,
};

const VALID_GRADES = new Set(['S', 'A', 'B', 'C']);

function sanitizeStageGrades(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const key of ['1', '2', '3', '4']) {
    const val = raw[key];
    if (typeof val === 'string' && VALID_GRADES.has(val)) {
      out[key] = val;
    }
  }
  return out;
}

export function loadSave() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SAVE, stageGrades: {} };
    const parsed = JSON.parse(raw);
    return {
      bestScore: Number.isFinite(parsed.bestScore) ? Math.max(0, Math.floor(parsed.bestScore)) : 0,
      bestCombo: Number.isFinite(parsed.bestCombo) ? Math.max(0, Math.floor(parsed.bestCombo)) : 0,
      highestStageCleared: Number.isFinite(parsed.highestStageCleared)
        ? Math.max(0, Math.min(4, Math.floor(parsed.highestStageCleared)))
        : 0,
      stageGrades: sanitizeStageGrades(parsed.stageGrades),
      muted: Boolean(parsed.muted),
      tutorialSeen: Boolean(parsed.tutorialSeen),
      hintsDismissed: Boolean(parsed.hintsDismissed),
    };
  } catch {
    return { ...DEFAULT_SAVE, stageGrades: {} };
  }
}

export function persistSave(data) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}
