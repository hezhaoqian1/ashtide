import type { TideDef } from './types.ts';

export const TIDES: readonly TideDef[] = [
  // =========================================================================
  // 第一阶段：初潮教学（第 1–5 潮，onboarding）
  // 教会瞄准、优先级转火、分裂处理、后排点杀与破甲节奏
  // =========================================================================
  {
    tideNumber: 1,
    label: '第1潮·初灰',
    phase: 'onboarding',
    isEliteTide: false,
    hpScale: 0.9,
    groups: [
      { ashlingId: 'ash-dragger', count: 5, startDelaySec: 0, intervalSec: 3.2 },
      { ashlingId: 'cinder-dart', count: 2, startDelaySec: 10.5, intervalSec: 4.0 },
    ],
  },
  {
    tideNumber: 2,
    label: '第2潮·疾尘',
    phase: 'onboarding',
    isEliteTide: false,
    hpScale: 0.95,
    groups: [
      { ashlingId: 'ash-dragger', count: 5, startDelaySec: 0, intervalSec: 3.0 },
      { ashlingId: 'cinder-dart', count: 5, startDelaySec: 4.5, intervalSec: 3.2 },
    ],
  },
  {
    tideNumber: 3,
    label: '第3潮·裂隙',
    phase: 'onboarding',
    isEliteTide: false,
    hpScale: 1.0,
    groups: [
      { ashlingId: 'ash-dragger', count: 4, startDelaySec: 0, intervalSec: 3.4 },
      { ashlingId: 'fissure-husk', count: 3, startDelaySec: 4.0, intervalSec: 5.5 },
      { ashlingId: 'cinder-dart', count: 4, startDelaySec: 8.0, intervalSec: 3.5 },
    ],
  },
  {
    tideNumber: 4,
    label: '第4潮·灰酸',
    phase: 'onboarding',
    isEliteTide: false,
    hpScale: 1.02,
    groups: [
      { ashlingId: 'ash-dragger', count: 5, startDelaySec: 0, intervalSec: 3.3 },
      { ashlingId: 'ember-spitter', count: 2, startDelaySec: 8.0, intervalSec: 7.5 },
      { ashlingId: 'cinder-dart', count: 4, startDelaySec: 6.5, intervalSec: 3.6 },
    ],
  },
  {
    tideNumber: 5,
    label: '第5潮·执潮初现·铁脊',
    phase: 'onboarding',
    isEliteTide: true,
    hpScale: 1.1,
    groups: [
      { ashlingId: 'slag-carapace', count: 2, startDelaySec: 0, intervalSec: 11.5 },
      { ashlingId: 'ash-dragger', count: 4, startDelaySec: 2.5, intervalSec: 4.4 },
      { ashlingId: 'cinder-dart', count: 5, startDelaySec: 6.0, intervalSec: 3.6 },
      { ashlingId: 'ember-spitter', count: 2, startDelaySec: 9.5, intervalSec: 8.5 },
    ],
  },

  // =========================================================================
  // 第二阶段：构筑分叉（第 6–12 潮，branching）
  // 覆甲 + 远吐 + 裂生交叉施压，迫使强化卡取舍与打法分化
  // =========================================================================
  {
    tideNumber: 6,
    label: '第6潮·重甲前锋',
    phase: 'branching',
    isEliteTide: false,
    hpScale: 1.18,
    groups: [
      { ashlingId: 'slag-carapace', count: 2, startDelaySec: 0, intervalSec: 10.5 },
      { ashlingId: 'fissure-husk', count: 4, startDelaySec: 2.5, intervalSec: 4.8 },
      { ashlingId: 'ash-dragger', count: 5, startDelaySec: 4.0, intervalSec: 3.6 },
      { ashlingId: 'cinder-dart', count: 4, startDelaySec: 9.5, intervalSec: 3.8 },
    ],
  },
  {
    tideNumber: 7,
    label: '第7潮·双线夹袭',
    phase: 'branching',
    isEliteTide: false,
    hpScale: 1.24,
    groups: [
      { ashlingId: 'cinder-dart', count: 9, startDelaySec: 0, intervalSec: 2.6 },
      { ashlingId: 'ember-spitter', count: 4, startDelaySec: 3.5, intervalSec: 5.5 },
      { ashlingId: 'ash-dragger', count: 5, startDelaySec: 2.0, intervalSec: 4.0 },
      { ashlingId: 'fissure-husk', count: 2, startDelaySec: 10.0, intervalSec: 7.0 },
    ],
  },
  {
    tideNumber: 8,
    label: '第8潮·焦壳压境',
    phase: 'branching',
    isEliteTide: false,
    hpScale: 1.3,
    groups: [
      { ashlingId: 'slag-carapace', count: 3, startDelaySec: 0, intervalSec: 8.5 },
      { ashlingId: 'ash-dragger', count: 6, startDelaySec: 1.5, intervalSec: 3.8 },
      { ashlingId: 'ember-spitter', count: 4, startDelaySec: 4.5, intervalSec: 5.8 },
      { ashlingId: 'cinder-dart', count: 5, startDelaySec: 8.0, intervalSec: 3.8 },
    ],
  },
  {
    tideNumber: 9,
    label: '第9潮·裂潮翻涌',
    phase: 'branching',
    isEliteTide: false,
    hpScale: 1.36,
    groups: [
      { ashlingId: 'fissure-husk', count: 6, startDelaySec: 0, intervalSec: 4.0 },
      { ashlingId: 'cinder-dart', count: 6, startDelaySec: 3.0, intervalSec: 3.6 },
      { ashlingId: 'ash-dragger', count: 4, startDelaySec: 4.5, intervalSec: 4.8 },
      { ashlingId: 'ember-spitter', count: 3, startDelaySec: 7.0, intervalSec: 6.8 },
    ],
  },
  {
    tideNumber: 10,
    label: '第10潮·执潮再临·断路',
    phase: 'branching',
    isEliteTide: true,
    hpScale: 1.44,
    groups: [
      { ashlingId: 'slag-carapace', count: 3, startDelaySec: 0, intervalSec: 9.0 },
      { ashlingId: 'fissure-husk', count: 4, startDelaySec: 3.0, intervalSec: 5.5 },
      { ashlingId: 'cinder-dart', count: 7, startDelaySec: 4.5, intervalSec: 3.4 },
      { ashlingId: 'ember-spitter', count: 4, startDelaySec: 6.0, intervalSec: 6.0 },
      { ashlingId: 'ash-dragger', count: 3, startDelaySec: 12.0, intervalSec: 5.0 },
    ],
  },
  {
    tideNumber: 11,
    label: '第11潮·急灰奔袭',
    phase: 'branching',
    isEliteTide: false,
    hpScale: 1.48,
    groups: [
      { ashlingId: 'cinder-dart', count: 11, startDelaySec: 0, intervalSec: 2.3 },
      { ashlingId: 'fissure-husk', count: 4, startDelaySec: 3.0, intervalSec: 5.2 },
      { ashlingId: 'slag-carapace', count: 2, startDelaySec: 6.0, intervalSec: 11.0 },
      { ashlingId: 'ember-spitter', count: 4, startDelaySec: 5.5, intervalSec: 5.6 },
    ],
  },
  {
    tideNumber: 12,
    label: '第12潮·酸雨铁幕',
    phase: 'branching',
    isEliteTide: false,
    hpScale: 1.52,
    groups: [
      { ashlingId: 'slag-carapace', count: 4, startDelaySec: 0, intervalSec: 7.5 },
      { ashlingId: 'ember-spitter', count: 5, startDelaySec: 2.5, intervalSec: 5.2 },
      { ashlingId: 'ash-dragger', count: 5, startDelaySec: 3.5, intervalSec: 4.5 },
      { ashlingId: 'cinder-dart', count: 5, startDelaySec: 8.5, intervalSec: 3.8 },
    ],
  },

  // =========================================================================
  // 第三阶段：终潮考验（第 13–20 潮，endgame）
  // 检验完整构筑、热量纪律与目标优先级；目标新手首通率约 10%~20%
  // =========================================================================
  {
    tideNumber: 13,
    label: '第13潮·灰幕合围',
    phase: 'endgame',
    isEliteTide: false,
    hpScale: 1.56,
    groups: [
      { ashlingId: 'slag-carapace', count: 3, startDelaySec: 0, intervalSec: 9.2 },
      { ashlingId: 'fissure-husk', count: 5, startDelaySec: 2.0, intervalSec: 5.2 },
      { ashlingId: 'cinder-dart', count: 8, startDelaySec: 4.0, intervalSec: 3.4 },
      { ashlingId: 'ember-spitter', count: 4, startDelaySec: 5.5, intervalSec: 6.4 },
      { ashlingId: 'ash-dragger', count: 4, startDelaySec: 8.0, intervalSec: 5.5 },
    ],
  },
  {
    tideNumber: 14,
    label: '第14潮·裂殖狂潮',
    phase: 'endgame',
    isEliteTide: false,
    hpScale: 1.66,
    groups: [
      { ashlingId: 'fissure-husk', count: 7, startDelaySec: 0, intervalSec: 4.0 },
      { ashlingId: 'ash-dragger', count: 6, startDelaySec: 1.5, intervalSec: 4.6 },
      { ashlingId: 'cinder-dart', count: 9, startDelaySec: 4.0, intervalSec: 3.1 },
      { ashlingId: 'ember-spitter', count: 4, startDelaySec: 6.5, intervalSec: 6.2 },
    ],
  },
  {
    tideNumber: 15,
    label: '第15潮·执潮三现·蚀壁',
    phase: 'endgame',
    isEliteTide: true,
    hpScale: 1.78,
    groups: [
      { ashlingId: 'slag-carapace', count: 4, startDelaySec: 0, intervalSec: 8.2 },
      { ashlingId: 'fissure-husk', count: 5, startDelaySec: 2.5, intervalSec: 5.6 },
      { ashlingId: 'cinder-dart', count: 8, startDelaySec: 4.0, intervalSec: 3.5 },
      { ashlingId: 'ember-spitter', count: 5, startDelaySec: 5.0, intervalSec: 5.8 },
      { ashlingId: 'ash-dragger', count: 3, startDelaySec: 12.0, intervalSec: 6.0 },
    ],
  },
  {
    tideNumber: 16,
    label: '第16潮·残路急焚',
    phase: 'endgame',
    isEliteTide: false,
    hpScale: 1.88,
    groups: [
      { ashlingId: 'cinder-dart', count: 13, startDelaySec: 0, intervalSec: 2.3 },
      { ashlingId: 'fissure-husk', count: 5, startDelaySec: 2.5, intervalSec: 5.4 },
      { ashlingId: 'slag-carapace', count: 3, startDelaySec: 5.0, intervalSec: 9.5 },
      { ashlingId: 'ember-spitter', count: 5, startDelaySec: 4.5, intervalSec: 5.6 },
      { ashlingId: 'ash-dragger', count: 3, startDelaySec: 10.0, intervalSec: 6.0 },
    ],
  },
  {
    tideNumber: 17,
    label: '第17潮·重壳碾压',
    phase: 'endgame',
    isEliteTide: false,
    hpScale: 1.98,
    groups: [
      { ashlingId: 'slag-carapace', count: 5, startDelaySec: 0, intervalSec: 7.4 },
      { ashlingId: 'ash-dragger', count: 5, startDelaySec: 2.0, intervalSec: 5.6 },
      { ashlingId: 'ember-spitter', count: 5, startDelaySec: 3.5, intervalSec: 6.2 },
      { ashlingId: 'cinder-dart', count: 7, startDelaySec: 6.5, intervalSec: 4.0 },
      { ashlingId: 'fissure-husk', count: 2, startDelaySec: 14.0, intervalSec: 9.0 },
    ],
  },
  {
    tideNumber: 18,
    label: '第18潮·灰洪崩堤',
    phase: 'endgame',
    isEliteTide: false,
    hpScale: 2.1,
    groups: [
      { ashlingId: 'slag-carapace', count: 4, startDelaySec: 0, intervalSec: 8.6 },
      { ashlingId: 'fissure-husk', count: 6, startDelaySec: 2.0, intervalSec: 5.2 },
      { ashlingId: 'cinder-dart', count: 10, startDelaySec: 3.5, intervalSec: 3.2 },
      { ashlingId: 'ember-spitter', count: 5, startDelaySec: 5.0, intervalSec: 6.0 },
      { ashlingId: 'ash-dragger', count: 3, startDelaySec: 11.0, intervalSec: 6.5 },
    ],
  },
  {
    tideNumber: 19,
    label: '第19潮·终烬前夜',
    phase: 'endgame',
    isEliteTide: false,
    hpScale: 2.22,
    groups: [
      { ashlingId: 'slag-carapace', count: 5, startDelaySec: 0, intervalSec: 7.8 },
      { ashlingId: 'fissure-husk', count: 6, startDelaySec: 2.0, intervalSec: 5.5 },
      { ashlingId: 'cinder-dart', count: 9, startDelaySec: 3.5, intervalSec: 3.6 },
      { ashlingId: 'ember-spitter', count: 6, startDelaySec: 4.5, intervalSec: 5.6 },
      { ashlingId: 'ash-dragger', count: 3, startDelaySec: 12.0, intervalSec: 7.0 },
    ],
  },
  {
    tideNumber: 20,
    label: '第20潮·执潮终临·灰尽公路',
    phase: 'endgame',
    isEliteTide: true,
    hpScale: 2.4,
    groups: [
      { ashlingId: 'slag-carapace', count: 6, startDelaySec: 0, intervalSec: 7.5 },
      { ashlingId: 'fissure-husk', count: 6, startDelaySec: 3.0, intervalSec: 6.2 },
      { ashlingId: 'cinder-dart', count: 12, startDelaySec: 4.5, intervalSec: 3.4 },
      { ashlingId: 'ember-spitter', count: 6, startDelaySec: 6.0, intervalSec: 6.4 },
      { ashlingId: 'ash-dragger', count: 4, startDelaySec: 10.0, intervalSec: 7.2 },
    ],
  },
];
