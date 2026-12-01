/**
 * Expansion Ashling definitions (6 -> 12 roster) & Tide replacement rules — Ashlings Team (tide-ashlings).
 * Pure erasable TypeScript with zero runtime dependencies.
 * Kept strictly decoupled from tide-sys owned src/data/{enemies,tides,index}.ts.
 */

import type { AshlingDef, TideSpawnGroup } from './types.ts';

export interface AshlingBulwarkAuraDef {
  readonly radius: number;
  readonly damageReduction: number;
}

export interface AshlingEnrageDef {
  readonly hpThresholdRatio: number;
  readonly speedMultiplier: number;
}

export interface AshlingDebutMeta {
  readonly ashlingId: string;
  readonly name: string;
  readonly debutTide: number;
  readonly title: string;
  readonly cue: string;
  readonly accentHex: number;
  readonly steadyAccentHex: number;
}

export interface ExpansionAshlingDef extends AshlingDef {
  readonly turretHeatOnHit?: number;
  readonly selfDestructOnAttack?: boolean;
  readonly bulwarkAura?: AshlingBulwarkAuraDef;
  readonly enrage?: AshlingEnrageDef;
  readonly unshieldedHardness?: number;
  readonly shieldBlocksPierce?: boolean;
  readonly visualRadius?: number;
  readonly debutTide: number;
  readonly debutTitle: string;
  readonly debutCue: string;
  readonly debutAccentHex: number;
  readonly debutSteadyAccentHex: number;
}

export interface AshlingTideReplacementRule {
  readonly tideNumber: number;
  readonly introducedIds: readonly string[];
  readonly reduceCounts?: Readonly<Record<string, number>>;
  readonly addGroups: readonly TideSpawnGroup[];
}

export const EXPANSION_ASHLING_IDS = [
  'slag-aegis',
  'scorch-hexer',
  'ash-warder',
  'flare-skitter',
  'cinder-brood',
] as const;
export type ExpansionAshlingId = (typeof EXPANSION_ASHLING_IDS)[number];

const SLAG_AEGIS: ExpansionAshlingDef = {
  id: 'slag-aegis',
  name: '炉盾前卫',
  archetype: 'armored',
  hp: 42,
  shield: 155,
  shieldDamageReduction: 0.78,
  speed: 50,
  contactDamage: 11,
  attackRange: 0,
  attackCooldownSec: 1.5,
  armorHardness: 0.95,
  unshieldedHardness: 0.15,
  shieldBlocksPierce: true,
  knockbackResist: 0.45,
  threatWeight: 2.3,
  visualRadius: 20,
  debutTide: 6,
  debutTitle: '新灰者登场 · 炉盾前卫',
  debutCue: '阻穿厚盾78%减伤 · 破盾后42血一击即溃',
  debutAccentHex: 0x67e8f9,
  debutSteadyAccentHex: 0x5ea3cc,
};

const SCORCH_HEXER: ExpansionAshlingDef = {
  id: 'scorch-hexer',
  name: '炙喉热蚀',
  archetype: 'spitter',
  hp: 42,
  shield: 0,
  shieldDamageReduction: 0,
  speed: 115,
  contactDamage: 3,
  attackRange: 540,
  attackCooldownSec: 2.65,
  turretHeatOnHit: 9,
  armorHardness: 0.18,
  knockbackResist: 0.15,
  threatWeight: 1.75,
  visualRadius: 14,
  debutTide: 7,
  debutTitle: '新灰者登场 · 炙喉热蚀',
  debutCue: '远距蓄力喷吐热蚀弹+9炮热 · 抢杀止热',
  debutAccentHex: 0xfb923c,
  debutSteadyAccentHex: 0xd99226,
};

const ASH_WARDER: ExpansionAshlingDef = {
  id: 'ash-warder',
  name: '灰幕护卫',
  archetype: 'armored',
  hp: 72,
  shield: 48,
  shieldDamageReduction: 0.38,
  speed: 38,
  contactDamage: 6,
  attackRange: 0,
  attackCooldownSec: 1.6,
  bulwarkAura: {
    radius: 135,
    damageReduction: 0.32,
  },
  armorHardness: 0.62,
  knockbackResist: 0.4,
  threatWeight: 2.2,
  visualRadius: 20,
  debutTide: 8,
  debutTitle: '新灰者登场 · 灰幕护卫',
  debutCue: '展开群体护幕令队友减伤32% · 先点杀拆核',
  debutAccentHex: 0x2dd4bf,
  debutSteadyAccentHex: 0x38a89d,
};

const FLARE_SKITTER: ExpansionAshlingDef = {
  id: 'flare-skitter',
  name: '燃爆疾虫',
  archetype: 'sprinter',
  hp: 26,
  shield: 0,
  shieldDamageReduction: 0,
  speed: 112,
  contactDamage: 14,
  attackRange: 0,
  attackCooldownSec: 0.6,
  turretHeatOnHit: 10,
  selfDestructOnAttack: true,
  armorHardness: 0.12,
  knockbackResist: 0.1,
  threatWeight: 1.55,
  visualRadius: 11,
  debutTide: 11,
  debutTitle: '新灰者登场 · 燃爆疾虫',
  debutCue: '高速触墙自爆14伤+10炮热 · 务必半路拦截',
  debutAccentHex: 0xfbbf24,
  debutSteadyAccentHex: 0xd99226,
};

const CINDER_BROOD: ExpansionAshlingDef = {
  id: 'cinder-brood',
  name: '灰巢重母',
  archetype: 'splitter',
  hp: 76,
  shield: 55,
  shieldDamageReduction: 0.42,
  speed: 44,
  contactDamage: 12,
  attackRange: 0,
  attackCooldownSec: 1.5,
  splitIntoId: 'cinder-dart',
  splitCount: 2,
  armorHardness: 0.72,
  knockbackResist: 0.5,
  threatWeight: 2.6,
  visualRadius: 16,
  debutTide: 12,
  debutTitle: '新灰者登场 · 灰巢重母',
  debutCue: '厚盾裂巢吐出2只疾足 · 远距破盾早清',
  debutAccentHex: 0xf0abfc,
  debutSteadyAccentHex: 0xcf7ce6,
};

export const EXPANSION_ASHLINGS: readonly ExpansionAshlingDef[] = [
  SLAG_AEGIS,
  SCORCH_HEXER,
  ASH_WARDER,
  FLARE_SKITTER,
  CINDER_BROOD,
];

export const EXPANSION_ASHLING_BY_ID: Readonly<Record<string, ExpansionAshlingDef>> = {
  [SLAG_AEGIS.id]: SLAG_AEGIS,
  [SCORCH_HEXER.id]: SCORCH_HEXER,
  [ASH_WARDER.id]: ASH_WARDER,
  [FLARE_SKITTER.id]: FLARE_SKITTER,
  [CINDER_BROOD.id]: CINDER_BROOD,
};

export const ASHLING_DEBUT_BY_TIDE: Readonly<Record<number, AshlingDebutMeta>> = {
  [SLAG_AEGIS.debutTide]: {
    ashlingId: SLAG_AEGIS.id,
    name: SLAG_AEGIS.name,
    debutTide: SLAG_AEGIS.debutTide,
    title: SLAG_AEGIS.debutTitle,
    cue: SLAG_AEGIS.debutCue,
    accentHex: SLAG_AEGIS.debutAccentHex,
    steadyAccentHex: SLAG_AEGIS.debutSteadyAccentHex,
  },
  [SCORCH_HEXER.debutTide]: {
    ashlingId: SCORCH_HEXER.id,
    name: SCORCH_HEXER.name,
    debutTide: SCORCH_HEXER.debutTide,
    title: SCORCH_HEXER.debutTitle,
    cue: SCORCH_HEXER.debutCue,
    accentHex: SCORCH_HEXER.debutAccentHex,
    steadyAccentHex: SCORCH_HEXER.debutSteadyAccentHex,
  },
  [ASH_WARDER.debutTide]: {
    ashlingId: ASH_WARDER.id,
    name: ASH_WARDER.name,
    debutTide: ASH_WARDER.debutTide,
    title: ASH_WARDER.debutTitle,
    cue: ASH_WARDER.debutCue,
    accentHex: ASH_WARDER.debutAccentHex,
    steadyAccentHex: ASH_WARDER.debutSteadyAccentHex,
  },
  [FLARE_SKITTER.debutTide]: {
    ashlingId: FLARE_SKITTER.id,
    name: FLARE_SKITTER.name,
    debutTide: FLARE_SKITTER.debutTide,
    title: FLARE_SKITTER.debutTitle,
    cue: FLARE_SKITTER.debutCue,
    accentHex: FLARE_SKITTER.debutAccentHex,
    steadyAccentHex: FLARE_SKITTER.debutSteadyAccentHex,
  },
  [CINDER_BROOD.debutTide]: {
    ashlingId: CINDER_BROOD.id,
    name: CINDER_BROOD.name,
    debutTide: CINDER_BROOD.debutTide,
    title: CINDER_BROOD.debutTitle,
    cue: CINDER_BROOD.debutCue,
    accentHex: CINDER_BROOD.debutAccentHex,
    steadyAccentHex: CINDER_BROOD.debutSteadyAccentHex,
  },
};

export const EXPANSION_TIDE_REPLACEMENTS: Readonly<Record<number, AshlingTideReplacementRule>> = {
  6: {
    tideNumber: 6,
    introducedIds: ['slag-aegis'],
    reduceCounts: { 'slag-carapace': 1, 'ash-dragger': 2 },
    addGroups: [
      {
        ashlingId: 'slag-aegis',
        count: 2,
        startDelaySec: 0.4,
        intervalSec: 4.5,
      },
    ],
  },
  7: {
    tideNumber: 7,
    introducedIds: ['scorch-hexer'],
    reduceCounts: { 'ember-spitter': 3 },
    addGroups: [
      {
        ashlingId: 'scorch-hexer',
        count: 3,
        startDelaySec: 1.0,
        intervalSec: 1.15,
      },
    ],
  },
  8: {
    tideNumber: 8,
    introducedIds: ['ash-warder'],
    reduceCounts: { 'slag-carapace': 2, 'ember-spitter': 2, 'ash-dragger': 6 },
    addGroups: [
      {
        ashlingId: 'slag-aegis',
        count: 2,
        startDelaySec: 0.4,
        intervalSec: 4.2,
      },
      {
        ashlingId: 'ash-warder',
        count: 2,
        startDelaySec: 1.0,
        intervalSec: 4.4,
      },
      {
        ashlingId: 'scorch-hexer',
        count: 2,
        startDelaySec: 1.4,
        intervalSec: 1.8,
      },
    ],
  },
  11: {
    tideNumber: 11,
    introducedIds: ['flare-skitter', 'slag-aegis', 'ash-warder', 'scorch-hexer'],
    reduceCounts: {
      'cinder-dart': 8,
      'ash-dragger': 8,
      'slag-carapace': 2,
      'ember-spitter': 2,
    },
    addGroups: [
      {
        ashlingId: 'flare-skitter',
        count: 5,
        startDelaySec: 1.2,
        intervalSec: 1.35,
      },
      {
        ashlingId: 'slag-aegis',
        count: 2,
        startDelaySec: 0.4,
        intervalSec: 4.5,
      },
      {
        ashlingId: 'ash-warder',
        count: 2,
        startDelaySec: 1.0,
        intervalSec: 4.4,
      },
      {
        ashlingId: 'scorch-hexer',
        count: 2,
        startDelaySec: 1.4,
        intervalSec: 1.8,
      },
    ],
  },
  12: {
    tideNumber: 12,
    introducedIds: ['cinder-brood', 'slag-aegis', 'ash-warder', 'flare-skitter', 'scorch-hexer'],
    reduceCounts: {
      'slag-carapace': 2,
      'ash-dragger': 10,
      'cinder-dart': 3,
      'fissure-husk': 3,
      'ember-spitter': 3,
    },
    addGroups: [
      {
        ashlingId: 'cinder-brood',
        count: 3,
        startDelaySec: 0.9,
        intervalSec: 3.6,
      },
      {
        ashlingId: 'slag-aegis',
        count: 2,
        startDelaySec: 0.4,
        intervalSec: 4.4,
      },
      {
        ashlingId: 'ash-warder',
        count: 2,
        startDelaySec: 1.1,
        intervalSec: 4.4,
      },
      {
        ashlingId: 'flare-skitter',
        count: 3,
        startDelaySec: 1.5,
        intervalSec: 1.9,
      },
      {
        ashlingId: 'scorch-hexer',
        count: 3,
        startDelaySec: 1.2,
        intervalSec: 1.5,
      },
    ],
  },
};
