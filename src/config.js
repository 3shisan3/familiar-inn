export const GAME_VERSION = '1.0.0';
export const MAX_DEPARTURES = 3;

export const GRADE_RANK = { S: 4, A: 3, B: 2, C: 1 };

export function evaluateInnPerformance({
  state,
  stageId,
  served,
  targetServed,
  stagePerfectCount,
  departures,
  stageMistakes,
  stageBellUses,
  maxCombo,
  innLevel,
  score,
}) {
  const safeServed = Math.max(1, served);
  const perfectRate = served > 0 ? stagePerfectCount / safeServed : 0;

  if (state === 'game_over') {
    let commentary = '三位旅人因久候遗憾离店，先照看耐心条泛红的席位，节奏会立刻稳下来。';
    if (served === 0) {
      commentary = '柜台尚未迎来首单配对，拖动底部灵宠到匹配的旅客身上即可完成接待。';
    } else if (stageMistakes >= 3) {
      commentary = '数次错配消耗了宝贵耐心，拖拽时留意席位上方的实时匹配预览徽标！';
    } else if (stageBellUses === 0) {
      commentary = '陷入僵局时别硬等，及时摇铃换宠（R）往往能立刻刷新完美拍档。';
    }
    const nextGoal =
      stageBellUses === 0 && served > 0
        ? `进阶目标：缺匹配灵宠时摇铃换宠（R），守住第 ${stageId} 关！`
        : `进阶目标：优先照看红条与急躁旅人，冲击接待 ${targetServed} 位通关！`;
    return {
      grade: null,
      gradeTitle: '营业复盘',
      perfectRate: Math.round(perfectRate * 100),
      commentary,
      nextGoal,
    };
  }

  let grade = 'C';
  let gradeTitle = '惊险打烊掌柜';
  if (departures === 0 && perfectRate >= 0.75) {
    grade = 'S';
    gradeTitle = '金牌灵宠掌柜';
  } else if (departures <= 1 && perfectRate >= 0.5) {
    grade = 'A';
    gradeTitle = '星辉口碑旅舍';
  } else if (departures <= 2) {
    grade = 'B';
    gradeTitle = '暖灯稳健驿站';
  }

  let commentary;
  if (grade === 'S' && stageMistakes === 0 && innLevel >= 3) {
    commentary = '零失误零离店！旅人们把你的星辉旅舍口耳相传，写进了大陆游记。';
  } else if (grade === 'S') {
    commentary = '零离店且精准牵线，暖灯招牌已成为这条旅路上口碑最佳的灵宠港湾！';
  } else if (grade === 'A') {
    commentary = '接待井然有序、好评连连，再多攒几记双项完美配对即可摘下 S 级徽章！';
  } else if (grade === 'B') {
    commentary = '客流高峰下稳住柜台！善用连击倍率与旅舍升级可让后程更加游刃有余。';
  } else {
    commentary = '惊险守住打烊钟声！下局优先安抚耐心见底的旅客，稳步积累完美连击。';
  }

  let nextGoal;
  if (grade !== 'S') {
    nextGoal = '进阶目标：本关 0 离店且完美配对率 ≥ 75%，解锁 S 级金牌徽章！';
  } else if (state === 'stage_clear') {
    nextGoal = `进阶目标：携 Lv.${innLevel} 旅舍挑战第 ${stageId + 1} 关，冲击 x${Math.max(3, maxCombo + 1)} 连击！`;
  } else {
    nextGoal = `进阶目标：刷新历史高分（本局 ${score}），冲击全关零失误 S 级制霸！`;
  }

  return {
    grade,
    gradeTitle,
    perfectRate: Math.round(perfectRate * 100),
    commentary,
    nextGoal,
  };
}
export const TILE_SIZE = 16;
export const TILEMAP_COLS = 12;

export const TILES = {
  WOOD_DARK: 0,
  WALL_BRICK: 14,
  FLOOR_DEBRIS: 24,
  WALL_WINDOW: 28,
  WALL_BANNER: 29,
  STAIRS: 36,
  WALL_BRICK_ALT: 40,
  FLOOR_COBBLES: 42,
  DOOR_SINGLE: 45,
  DOOR_LEFT: 46,
  DOOR_RIGHT: 47,
  FLOOR_PLAIN: 48,
  FLOOR_SPECKLED: 49,
  FLOOR_WARM: 50,
  SHELF: 63,
  MAT: 66,
  TABLE: 72,
  STOOL: 73,
  BARREL: 82,
  CHEST_CLOSED: 89,
  CHEST_OPEN: 91,
};

export const ITINERARIES = [
  { id: 'escort', name: '护卫', tile: 106, color: '#f5b942', bg: 'rgba(245, 185, 66, 0.22)' },
  { id: 'forage', name: '采药', tile: 118, color: '#4ade80', bg: 'rgba(74, 222, 128, 0.22)' },
  { id: 'delve',  name: '探窟', tile: 129, color: '#c084fc', bg: 'rgba(192, 132, 252, 0.22)' },
  { id: 'voyage', name: '远航', tile: 130, color: '#38bdf8', bg: 'rgba(56, 189, 248, 0.22)' },
];

export const PREFERENCES = [
  { id: 'warm',   name: '暖饮', tile: 115, color: '#f87171', bg: 'rgba(248, 113, 113, 0.22)' },
  { id: 'herb',   name: '草露', tile: 114, color: '#34d399', bg: 'rgba(52, 211, 153, 0.22)' },
  { id: 'frost',  name: '冰酿', tile: 116, color: '#60a5fa', bg: 'rgba(96, 165, 250, 0.22)' },
  { id: 'mystic', name: '秘茶', tile: 113, color: '#cbd5e1', bg: 'rgba(203, 213, 225, 0.22)' },
];

export const FAMILIAR_SPECIES = [
  { id: 'slime',  name: '苔藓史莱姆', tile: 108, accent: '#34d399' },
  { id: 'crab',   name: '赤焰小蟹',   tile: 110, accent: '#f87171' },
  { id: 'bat',    name: '夜翼小蝠',   tile: 120, accent: '#f5b942' },
  { id: 'wisp',   name: '雪雾幽灵',   tile: 121, accent: '#93c5fd' },
  { id: 'spider', name: '织丝小蛛',   tile: 122, accent: '#fb923c' },
  { id: 'mouse',  name: '棕耳灵鼠',   tile: 123, accent: '#d97706' },
  { id: 'ferret', name: '银尾雪貂',   tile: 124, accent: '#cbd5e1' },
];

export const TRAVELER_ROLES = [
  { name: '星袍法师', tile: 84 },
  { name: '见习旅人', tile: 85 },
  { name: '商队掌柜', tile: 86 },
  { name: '霜岭勇士', tile: 87 },
  { name: '荒原斥候', tile: 88 },
  { name: '铁甲骑士', tile: 96 },
  { name: '锦衣贵女', tile: 99 },
  { name: '博物长老', tile: 100 },
  { name: '秘境行者', tile: 111 },
  { name: '林间猎手', tile: 112 },
];

export const INN_LEVELS = [
  {
    level: 1,
    name: '乡间驿站',
    needExp: 0,
    scoreMult: 1.0,
    patienceSlow: 1.0,
    perkText: '基础营业 · 暖灯初亮',
    wallTint: '#2b201c',
    floorTint: 'rgba(20, 12, 8, 0.10)',
  },
  {
    level: 2,
    name: '暖灯木舍',
    needExp: 4,
    scoreMult: 1.25,
    patienceSlow: 0.94,
    perkText: '得分 ×1.25 · 客座更舒适',
    wallTint: '#33241c',
    floorTint: 'rgba(245, 185, 66, 0.06)',
  },
  {
    level: 3,
    name: '星辉客栈',
    needExp: 10,
    scoreMult: 1.5,
    patienceSlow: 0.88,
    perkText: '得分 ×1.5 · 完美配对抚慰邻座',
    wallTint: '#2c2230',
    floorTint: 'rgba(192, 132, 252, 0.06)',
  },
  {
    level: 4,
    name: '皇家灵宠庄园',
    needExp: 18,
    scoreMult: 2.0,
    patienceSlow: 0.82,
    perkText: '得分 ×2.0 · 单项匹配亦保连击',
    wallTint: '#3a2818',
    floorTint: 'rgba(251, 191, 36, 0.10)',
  },
];

export const STAGES = [
  {
    id: 1,
    name: '微光驿站',
    subtitle: '轻松入门 · 2 席位 · 2×2 组合',
    seats: 2,
    dockSize: 4,
    itineraryCount: 2,
    preferenceCount: 2,
    targetServed: 6,
    basePatience: 26,
    spawnInterval: 2.8,
    hastyChance: 0,
    pickyChance: 0,
    bellCooldown: 4.5,
    ambientAccent: '#f5b942',
  },
  {
    id: 2,
    name: '溪木客栈',
    subtitle: '客流渐盛 · 3 席位 · 急躁旅人登场',
    seats: 3,
    dockSize: 4,
    itineraryCount: 3,
    preferenceCount: 3,
    targetServed: 9,
    basePatience: 22.5,
    spawnInterval: 2.5,
    hastyChance: 0.28,
    pickyChance: 0,
    bellCooldown: 5.0,
    ambientAccent: '#4ade80',
  },
  {
    id: 3,
    name: '曜石商馆',
    subtitle: '四座齐开 · 挑剔贵族只认完美配对',
    seats: 4,
    dockSize: 5,
    itineraryCount: 4,
    preferenceCount: 3,
    targetServed: 12,
    basePatience: 19.5,
    spawnInterval: 2.2,
    hastyChance: 0.30,
    pickyChance: 0.24,
    bellCooldown: 5.5,
    ambientAccent: '#c084fc',
  },
  {
    id: 4,
    name: '星辉大旅舍',
    subtitle: '巅峰盛会 · 全 16 组合 · 高速调度',
    seats: 4,
    dockSize: 5,
    itineraryCount: 4,
    preferenceCount: 4,
    targetServed: 15,
    basePatience: 17.0,
    spawnInterval: 1.9,
    hastyChance: 0.35,
    pickyChance: 0.30,
    bellCooldown: 6.0,
    ambientAccent: '#38bdf8',
  },
];

export const AUDIO_MANIFEST = {
  pickup:   'assets/audio/pluck_001.ogg',
  drop:     'assets/audio/drop_002.ogg',
  partial:  'assets/audio/confirmation_001.ogg',
  perfect:  'assets/audio/confirmation_002.ogg',
  coins:    'assets/audio/handleCoins.ogg',
  coinsBig: 'assets/audio/handleCoins2.ogg',
  mismatch: 'assets/audio/error_002.ogg',
  gameover: 'assets/audio/error_005.ogg',
  arrive:   'assets/audio/doorOpen_1.ogg',
  leave:    'assets/audio/doorClose_1.ogg',
  warn:     'assets/audio/bong_001.ogg',
  levelup:  'assets/audio/glass_004.ogg',
  latch:    'assets/audio/metalLatch.ogg',
  bell:     'assets/audio/bookFlip1.ogg',
  guide:    'assets/audio/bookOpen.ogg',
  click:    'assets/audio/click_002.ogg',
  open:     'assets/audio/maximize_004.ogg',
  close:    'assets/audio/minimize_004.ogg',
  cloth:    'assets/audio/cloth1.ogg',
  leather:  'assets/audio/dropLeather.ogg',
};
