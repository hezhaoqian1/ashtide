import type { TideDef } from './types.ts';

export const TIDES: readonly TideDef[] = [
  // =========================================================================
  // 第一阶段：初潮涌动（第 1–5 潮，onboarding）
  // 小怪 1–2 枪收割，第 3 潮同屏逼近 20+ 只，第 5 潮引入熔甲重灰节奏锚点
  // =========================================================================
  {
    tideNumber: 1,
    label: '第1潮·初灰',
    phase: 'onboarding',
    isEliteTide: false,
    hpScale: 0.85,
    groups: [
      { ashlingId: 'ash-dragger', count: 16, startDelaySec: 0, intervalSec: 0.22 },
      { ashlingId: 'cinder-dart', count: 3, startDelaySec: 2.5, intervalSec: 1.4 },
    ],
  },
  {
    tideNumber: 2,
    label: '第2潮·疾尘',
    phase: 'onboarding',
    isEliteTide: false,
    hpScale: 0.89,
    groups: [
      { ashlingId: 'ash-dragger', count: 22, startDelaySec: 0, intervalSec: 0.18 },
      { ashlingId: 'cinder-dart', count: 5, startDelaySec: 2.0, intervalSec: 1.0 },
    ],
  },
  {
    tideNumber: 3,
    label: '第3潮·裂隙',
    phase: 'onboarding',
    isEliteTide: false,
    hpScale: 0.93,
    groups: [
      { ashlingId: 'ash-dragger', count: 26, startDelaySec: 0, intervalSec: 0.14 },
      { ashlingId: 'fissure-husk', count: 4, startDelaySec: 1.5, intervalSec: 1.6 },
      { ashlingId: 'cinder-dart', count: 5, startDelaySec: 2.5, intervalSec: 1.0 },
    ],
  },
  {
    tideNumber: 4,
    label: '第4潮·灰酸',
    phase: 'onboarding',
    isEliteTide: false,
    hpScale: 0.97,
    groups: [
      { ashlingId: 'ash-dragger', count: 32, startDelaySec: 0, intervalSec: 0.13 },
      { ashlingId: 'cinder-dart', count: 7, startDelaySec: 2.0, intervalSec: 0.9 },
      { ashlingId: 'ember-spitter', count: 3, startDelaySec: 3.0, intervalSec: 2.0 },
      { ashlingId: 'fissure-husk', count: 4, startDelaySec: 2.0, intervalSec: 1.8 },
    ],
  },
  {
    tideNumber: 5,
    label: '第5潮·执潮初现·铁脊',
    phase: 'onboarding',
    isEliteTide: true,
    hpScale: 1.0,
    groups: [
      { ashlingId: 'slag-carapace', count: 1, startDelaySec: 1.0, intervalSec: 6.0 },
      { ashlingId: 'ash-dragger', count: 38, startDelaySec: 0, intervalSec: 0.12 },
      { ashlingId: 'fissure-husk', count: 5, startDelaySec: 1.5, intervalSec: 1.5 },
      { ashlingId: 'cinder-dart', count: 8, startDelaySec: 2.5, intervalSec: 0.85 },
      { ashlingId: 'ember-spitter', count: 3, startDelaySec: 3.5, intervalSec: 2.0 },
    ],
  },

  // =========================================================================
  // 第二阶段：构筑分叉（第 6–12 潮，branching）
  // 潮涌持续加压，第 8–10 潮同屏破 50+ 只并产生真实防线掉血，逼迫规则卡构筑
  // =========================================================================
  {
    tideNumber: 6,
    label: '第6潮·重甲前锋',
    phase: 'branching',
    isEliteTide: false,
    hpScale: 1.04,
    groups: [
      { ashlingId: 'slag-carapace', count: 2, startDelaySec: 0.5, intervalSec: 5.5 },
      { ashlingId: 'ash-dragger', count: 46, startDelaySec: 0, intervalSec: 0.11 },
      { ashlingId: 'fissure-husk', count: 6, startDelaySec: 1.5, intervalSec: 1.35 },
      { ashlingId: 'cinder-dart', count: 9, startDelaySec: 2.5, intervalSec: 0.8 },
    ],
  },
  {
    tideNumber: 7,
    label: '第7潮·双线夹袭',
    phase: 'branching',
    isEliteTide: false,
    hpScale: 1.08,
    groups: [
      { ashlingId: 'cinder-dart', count: 15, startDelaySec: 0.5, intervalSec: 0.52 },
      { ashlingId: 'ash-dragger', count: 50, startDelaySec: 0, intervalSec: 0.105 },
      { ashlingId: 'ember-spitter', count: 4, startDelaySec: 2.5, intervalSec: 1.8 },
      { ashlingId: 'fissure-husk', count: 6, startDelaySec: 2.0, intervalSec: 1.4 },
    ],
  },
  {
    tideNumber: 8,
    label: '第8潮·焦壳压境',
    phase: 'branching',
    isEliteTide: false,
    hpScale: 1.12,
    groups: [
      { ashlingId: 'slag-carapace', count: 3, startDelaySec: 0.5, intervalSec: 4.5 },
      { ashlingId: 'ash-dragger', count: 58, startDelaySec: 0, intervalSec: 0.095 },
      { ashlingId: 'cinder-dart', count: 12, startDelaySec: 2.0, intervalSec: 0.65 },
      { ashlingId: 'ember-spitter', count: 5, startDelaySec: 2.5, intervalSec: 1.6 },
      { ashlingId: 'fissure-husk', count: 6, startDelaySec: 1.5, intervalSec: 1.35 },
    ],
  },
  {
    tideNumber: 9,
    label: '第9潮·裂潮翻涌',
    phase: 'branching',
    isEliteTide: false,
    hpScale: 1.16,
    groups: [
      { ashlingId: 'fissure-husk', count: 9, startDelaySec: 0.5, intervalSec: 0.95 },
      { ashlingId: 'ash-dragger', count: 62, startDelaySec: 0, intervalSec: 0.09 },
      { ashlingId: 'cinder-dart', count: 13, startDelaySec: 2.0, intervalSec: 0.62 },
      { ashlingId: 'ember-spitter', count: 5, startDelaySec: 3.0, intervalSec: 1.6 },
      { ashlingId: 'slag-carapace', count: 2, startDelaySec: 2.0, intervalSec: 5.5 },
    ],
  },
  {
    tideNumber: 10,
    label: '第10潮·执潮再临·断路',
    phase: 'branching',
    isEliteTide: true,
    hpScale: 1.2,
    groups: [
      { ashlingId: 'slag-carapace', count: 3, startDelaySec: 0.5, intervalSec: 4.2 },
      { ashlingId: 'ash-dragger', count: 72, startDelaySec: 0, intervalSec: 0.08 },
      { ashlingId: 'fissure-husk', count: 8, startDelaySec: 1.0, intervalSec: 1.05 },
      { ashlingId: 'cinder-dart', count: 14, startDelaySec: 2.0, intervalSec: 0.6 },
      { ashlingId: 'ember-spitter', count: 5, startDelaySec: 2.5, intervalSec: 1.55 },
    ],
  },
  {
    tideNumber: 11,
    label: '第11潮·急灰奔袭',
    phase: 'branching',
    isEliteTide: false,
    hpScale: 1.24,
    groups: [
      { ashlingId: 'cinder-dart', count: 19, startDelaySec: 0.5, intervalSec: 0.48 },
      { ashlingId: 'ash-dragger', count: 78, startDelaySec: 0, intervalSec: 0.075 },
      { ashlingId: 'fissure-husk', count: 8, startDelaySec: 1.0, intervalSec: 1.05 },
      { ashlingId: 'slag-carapace', count: 3, startDelaySec: 2.0, intervalSec: 4.5 },
      { ashlingId: 'ember-spitter', count: 5, startDelaySec: 2.5, intervalSec: 1.55 },
    ],
  },
  {
    tideNumber: 12,
    label: '第12潮·酸雨铁幕',
    phase: 'branching',
    isEliteTide: false,
    hpScale: 1.28,
    groups: [
      { ashlingId: 'slag-carapace', count: 4, startDelaySec: 0.5, intervalSec: 3.5 },
      { ashlingId: 'ash-dragger', count: 84, startDelaySec: 0, intervalSec: 0.072 },
      { ashlingId: 'cinder-dart', count: 14, startDelaySec: 2.0, intervalSec: 0.6 },
      { ashlingId: 'fissure-husk', count: 8, startDelaySec: 1.0, intervalSec: 1.05 },
      { ashlingId: 'ember-spitter', count: 6, startDelaySec: 2.5, intervalSec: 1.45 },
    ],
  },

  // =========================================================================
  // 第三阶段：终潮洪峰（第 13–20 潮，endgame）
  // 第 15–20 潮启用双路并行蠕潮，第 20 潮同屏破百，检验完整清群构筑与控热纪律
  // =========================================================================
  {
    tideNumber: 13,
    label: '第13潮·灰幕合围',
    phase: 'endgame',
    isEliteTide: false,
    hpScale: 1.32,
    groups: [
      { ashlingId: 'slag-carapace', count: 4, startDelaySec: 0.5, intervalSec: 3.5 },
      { ashlingId: 'ash-dragger', count: 92, startDelaySec: 0, intervalSec: 0.068 },
      { ashlingId: 'fissure-husk', count: 9, startDelaySec: 1.0, intervalSec: 1.0 },
      { ashlingId: 'cinder-dart', count: 15, startDelaySec: 2.0, intervalSec: 0.58 },
      { ashlingId: 'ember-spitter', count: 6, startDelaySec: 2.5, intervalSec: 1.45 },
    ],
  },
  {
    tideNumber: 14,
    label: '第14潮·裂殖狂潮',
    phase: 'endgame',
    isEliteTide: false,
    hpScale: 1.36,
    groups: [
      { ashlingId: 'fissure-husk', count: 12, startDelaySec: 0.5, intervalSec: 0.8 },
      { ashlingId: 'ash-dragger', count: 98, startDelaySec: 0, intervalSec: 0.064 },
      { ashlingId: 'cinder-dart', count: 16, startDelaySec: 1.5, intervalSec: 0.55 },
      { ashlingId: 'ember-spitter', count: 6, startDelaySec: 2.5, intervalSec: 1.45 },
      { ashlingId: 'slag-carapace', count: 3, startDelaySec: 2.0, intervalSec: 4.2 },
    ],
  },
  {
    tideNumber: 15,
    label: '第15潮·执潮三现·蚀壁',
    phase: 'endgame',
    isEliteTide: true,
    hpScale: 1.4,
    groups: [
      { ashlingId: 'slag-carapace', count: 5, startDelaySec: 0.5, intervalSec: 2.8 },
      { ashlingId: 'ash-dragger', count: 54, startDelaySec: 0, intervalSec: 0.11 },
      { ashlingId: 'ash-dragger', count: 54, startDelaySec: 0.05, intervalSec: 0.11 },
      { ashlingId: 'fissure-husk', count: 9, startDelaySec: 1.0, intervalSec: 0.9 },
      { ashlingId: 'cinder-dart', count: 16, startDelaySec: 2.0, intervalSec: 0.52 },
      { ashlingId: 'ember-spitter', count: 6, startDelaySec: 2.5, intervalSec: 1.4 },
    ],
  },
  {
    tideNumber: 16,
    label: '第16潮·残路急焚',
    phase: 'endgame',
    isEliteTide: false,
    hpScale: 1.44,
    groups: [
      { ashlingId: 'cinder-dart', count: 22, startDelaySec: 0.5, intervalSec: 0.4 },
      { ashlingId: 'ash-dragger', count: 57, startDelaySec: 0, intervalSec: 0.105 },
      { ashlingId: 'ash-dragger', count: 57, startDelaySec: 0.05, intervalSec: 0.105 },
      { ashlingId: 'fissure-husk', count: 9, startDelaySec: 1.0, intervalSec: 0.9 },
      { ashlingId: 'slag-carapace', count: 4, startDelaySec: 1.5, intervalSec: 3.4 },
      { ashlingId: 'ember-spitter', count: 6, startDelaySec: 2.5, intervalSec: 1.4 },
    ],
  },
  {
    tideNumber: 17,
    label: '第17潮·重壳碾压',
    phase: 'endgame',
    isEliteTide: false,
    hpScale: 1.48,
    groups: [
      { ashlingId: 'slag-carapace', count: 5, startDelaySec: 0.5, intervalSec: 2.8 },
      { ashlingId: 'ash-dragger', count: 60, startDelaySec: 0, intervalSec: 0.098 },
      { ashlingId: 'ash-dragger', count: 60, startDelaySec: 0.05, intervalSec: 0.098 },
      { ashlingId: 'fissure-husk', count: 9, startDelaySec: 1.0, intervalSec: 0.9 },
      { ashlingId: 'cinder-dart', count: 17, startDelaySec: 2.0, intervalSec: 0.5 },
      { ashlingId: 'ember-spitter', count: 6, startDelaySec: 2.5, intervalSec: 1.4 },
    ],
  },
  {
    tideNumber: 18,
    label: '第18潮·灰洪崩堤',
    phase: 'endgame',
    isEliteTide: false,
    hpScale: 1.52,
    groups: [
      { ashlingId: 'slag-carapace', count: 5, startDelaySec: 0.5, intervalSec: 2.8 },
      { ashlingId: 'ash-dragger', count: 68, startDelaySec: 0, intervalSec: 0.084 },
      { ashlingId: 'ash-dragger', count: 66, startDelaySec: 0.05, intervalSec: 0.084 },
      { ashlingId: 'fissure-husk', count: 9, startDelaySec: 1.0, intervalSec: 0.88 },
      { ashlingId: 'cinder-dart', count: 17, startDelaySec: 2.0, intervalSec: 0.48 },
      { ashlingId: 'ember-spitter', count: 7, startDelaySec: 2.5, intervalSec: 1.3 },
    ],
  },
  {
    tideNumber: 19,
    label: '第19潮·终烬前夜',
    phase: 'endgame',
    isEliteTide: false,
    hpScale: 1.56,
    groups: [
      { ashlingId: 'slag-carapace', count: 6, startDelaySec: 0.5, intervalSec: 2.4 },
      { ashlingId: 'ash-dragger', count: 74, startDelaySec: 0, intervalSec: 0.074 },
      { ashlingId: 'ash-dragger', count: 72, startDelaySec: 0.05, intervalSec: 0.074 },
      { ashlingId: 'fissure-husk', count: 9, startDelaySec: 1.0, intervalSec: 0.88 },
      { ashlingId: 'cinder-dart', count: 17, startDelaySec: 2.0, intervalSec: 0.48 },
      { ashlingId: 'ember-spitter', count: 7, startDelaySec: 2.5, intervalSec: 1.3 },
    ],
  },
  {
    tideNumber: 20,
    label: '第20潮·执潮终临·灰尽公路',
    phase: 'endgame',
    isEliteTide: true,
    hpScale: 1.6,
    groups: [
      { ashlingId: 'slag-carapace', count: 6, startDelaySec: 0.5, intervalSec: 2.3 },
      { ashlingId: 'ash-dragger', count: 82, startDelaySec: 0, intervalSec: 0.064 },
      { ashlingId: 'ash-dragger', count: 80, startDelaySec: 0.05, intervalSec: 0.064 },
      { ashlingId: 'fissure-husk', count: 9, startDelaySec: 1.0, intervalSec: 0.85 },
      { ashlingId: 'cinder-dart', count: 17, startDelaySec: 1.5, intervalSec: 0.46 },
      { ashlingId: 'ember-spitter', count: 7, startDelaySec: 2.5, intervalSec: 1.3 },
    ],
  },
];
