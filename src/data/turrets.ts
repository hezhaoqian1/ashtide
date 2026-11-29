import type { TurretDef, TurretId } from './types.ts';

const RIDGEBREAKER: TurretDef = {
  id: 'ridgebreaker',
  name: '断脊',
  subtitle: '重轨炮',
  personality:
    '慢、沉、绝对零散射的直线重轨弹；每一发都追求把一整纵列的灰者串穿并砸退，高热惩罚逼你数清节奏再扣扳机。',
  delivery: 'pierce_slug',
  stats: {
    damage: 104,
    fireRate: 1.2,
    projectileCount: 1,
    projectileSpeed: 1350,
    pierce: 4,
    spreadDeg: 0,
    heatSpreadDeg: 0,
    heatPerShot: 22,
    coolPerSec: 17,
    overheatLockSec: 2.5,
    knockback: 50,
    armorShred: 0.68,
    critChance: 0.17,
    critMultiplier: 1.85,
    range: 980,
    fuseSec: 0,
    blastRadius: 0,
    burnDps: 0,
    burnDurationSec: 0,
  },
  hull: {
    maxHp: 105,
    tideClearRepair: 14,
  },
  feel: {
    hitstopMs: 56,
    recoilTier: 'heavy',
  },
  strengths: [
    '零散射超远射程（980），能直接点杀后排烬喉远吐与列队目标',
    '4 层直线贯穿与 68% 破甲穿透，正面压制熔甲重灰与纵列蠕行潮',
    '50 单位重击退可将前排推回安全线，为散热争取窗口',
  ],
  weaknesses: [
    '低射速（1.2/s）导致对掠灰疾足与裂灰幼体严重溢出伤害且转火吃力',
    '单发产热高（22/发），无脑连射极易在错位时触发 2.5 秒过热锁死',
    '缺乏横向范围覆盖，面对分散多线快冲时容错极低',
  ],
};

const ASHRAIN: TurretDef = {
  id: 'ashrain',
  name: '骤雨',
  subtitle: '转管机炮',
  personality:
    '高频倾泻的炽热弹幕；冷管时精准扫射、升温后弹道大幅绽放，奖励在过热红线边缘点控呼吸并用射速碾碎疾冲群。',
  delivery: 'rapid_stream',
  stats: {
    damage: 19.5,
    fireRate: 9.2,
    projectileCount: 1,
    projectileSpeed: 1050,
    pierce: 1,
    spreadDeg: 1.4,
    heatSpreadDeg: 8.2,
    heatPerShot: 2.7,
    coolPerSec: 19,
    overheatLockSec: 2.0,
    knockback: 6,
    armorShred: 0.22,
    critChance: 0.12,
    critMultiplier: 1.6,
    range: 860,
    fuseSec: 0,
    blastRadius: 0,
    burnDps: 0,
    burnDurationSec: 0,
  },
  hull: {
    maxHp: 100,
    tideClearRepair: 14,
  },
  feel: {
    hitstopMs: 32,
    recoilTier: 'light',
  },
  strengths: [
    '9.2/s 极速火力几乎零伤害溢出，瞬间转火收割掠灰疾足与裂灰幼体',
    '高频命中天然放大弹道触发卡收益（跳弹、击杀散热节奏顺滑）',
    '较高被动散热（19/s）与较短过热锁死（2.0s），控热容错更灵活',
  ],
  weaknesses: [
    '低破甲（22%）且单发无贯穿，面对熔甲重灰护甲减伤时输出锐减',
    '高热扩散剧烈（满热额外 +8.2°），过热边缘难以精准点杀远排烬喉远吐',
    '单发击退微弱（6），对高抗击退重型灰者几乎无法阻挡推进',
  ],
};

const CINDERLOB: TurretDef = {
  id: 'cinderlob',
  name: '余烬',
  subtitle: '燃雷迫炮',
  personality:
    '抛射定时引信燃雷，炸开大范围冲击并铺下持续灼烧焦区；奖励提前量预判与封锁要道，被高速突脸时会暴露引信空窗。',
  delivery: 'delayed_mortar',
  stats: {
    damage: 60,
    fireRate: 0.96,
    projectileCount: 1,
    projectileSpeed: 640,
    pierce: 1,
    spreadDeg: 1.6,
    heatSpreadDeg: 3.8,
    heatPerShot: 24,
    coolPerSec: 16,
    overheatLockSec: 2.6,
    knockback: 24,
    armorShred: 0.35,
    critChance: 0.1,
    critMultiplier: 1.5,
    range: 920,
    fuseSec: 0.42,
    blastRadius: 94,
    burnDps: 19,
    burnDurationSec: 3.1,
  },
  hull: {
    maxHp: 98,
    tideClearRepair: 14,
  },
  feel: {
    hitstopMs: 48,
    recoilTier: 'medium',
  },
  strengths: [
    '94 单位爆破半径与 3.1 秒留地焦区，天然克制裂腔母灰及其分裂幼体',
    '群体总伤随敌潮密度成倍放大，擅长在公路咽喉提前铺火消耗蠕行群',
    '920 射程可越过前排直接覆盖后排站桩的烬喉远吐',
  ],
  weaknesses: [
    '0.42 秒固定引信延迟易被掠灰疾足跑出爆心，容错依赖提前量预判',
    '射速最慢（0.96/s）且过热锁死最长（2.6s），空窗期被贴脸极为致命',
    '炮体耐久偏低（98 HP），一旦漏怪进入火区盲区极易大失血',
  ],
};

export const TURRETS: readonly TurretDef[] = [
  RIDGEBREAKER,
  ASHRAIN,
  CINDERLOB,
];

export const TURRET_BY_ID: Readonly<Record<TurretId, TurretDef>> = {
  ridgebreaker: RIDGEBREAKER,
  ashrain: ASHRAIN,
  cinderlob: CINDERLOB,
};
