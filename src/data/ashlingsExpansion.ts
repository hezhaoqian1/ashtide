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
  'kiln-ram',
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
  speed: 118,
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
  debutCue: '临线1.35×冲刺60%抗推·自爆14伤+10热',
  debutAccentHex: 0xfbbf24,
  debutSteadyAccentHex: 0xd99226,
};

const CINDER_BROOD: ExpansionAshlingDef = {
  id: 'cinder-brood',
  name: '灰巢重母',
  archetype: 'splitter',
  hp: 68,
  shield: 60,
  shieldDamageReduction: 0.42,
  speed: 54,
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

const KILN_RAM: ExpansionAshlingDef = {
  id: 'kiln-ram',
  name: '焦炉撞角',
  archetype: 'crawler',
  hp: 220,
  shield: 0,
  shieldDamageReduction: 0,
  speed: 32,
  contactDamage: 24,
  attackRange: 0,
  attackCooldownSec: 2.1,
  enrage: {
    hpThresholdRatio: 0.5,
    speedMultiplier: 2.2,
  },
  armorHardness: 0.8,
  knockbackResist: 0.92,
  threatWeight: 3.1,
  visualRadius: 18,
  debutTide: 13,
  debutTitle: '新灰者登场 · 焦炉撞角',
  debutCue: '高抗击退重锤 · 半血狂暴2.2×冲线，集火收尾勿留残',
  debutAccentHex: 0xfba83c,
  debutSteadyAccentHex: 0xe5a432,
};

export const EXPANSION_ASHLINGS: readonly ExpansionAshlingDef[] = [
  SLAG_AEGIS,
  SCORCH_HEXER,
  ASH_WARDER,
  FLARE_SKITTER,
  CINDER_BROOD,
  KILN_RAM,
];

export const EXPANSION_ASHLING_BY_ID: Readonly<Record<string, ExpansionAshlingDef>> = {
  [SLAG_AEGIS.id]: SLAG_AEGIS,
  [SCORCH_HEXER.id]: SCORCH_HEXER,
  [ASH_WARDER.id]: ASH_WARDER,
  [FLARE_SKITTER.id]: FLARE_SKITTER,
  [CINDER_BROOD.id]: CINDER_BROOD,
  [KILN_RAM.id]: KILN_RAM,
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
  [KILN_RAM.debutTide]: {
    ashlingId: KILN_RAM.id,
    name: KILN_RAM.name,
    debutTide: KILN_RAM.debutTide,
    title: KILN_RAM.debutTitle,
    cue: KILN_RAM.debutCue,
    accentHex: KILN_RAM.debutAccentHex,
    steadyAccentHex: KILN_RAM.debutSteadyAccentHex,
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
    introducedIds: ['ash-warder', 'slag-aegis', 'scorch-hexer'],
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
  9: {
    tideNumber: 9,
    introducedIds: ['slag-aegis', 'ash-warder', 'scorch-hexer'],
    reduceCounts: {
      'slag-carapace': 2,
      'ember-spitter': 3,
      'ash-dragger': 8,
    },
    addGroups: [
      {
        ashlingId: 'slag-aegis',
        count: 2,
        startDelaySec: 0.6,
        intervalSec: 4.4,
      },
      {
        ashlingId: 'ash-warder',
        count: 2,
        startDelaySec: 1.4,
        intervalSec: 4.6,
      },
      {
        ashlingId: 'scorch-hexer',
        count: 3,
        startDelaySec: 1.6,
        intervalSec: 2.0,
      },
    ],
  },
  10: {
    tideNumber: 10,
    introducedIds: ['scorch-hexer'],
    reduceCounts: {
      'ember-spitter': 2,
    },
    addGroups: [
      {
        ashlingId: 'scorch-hexer',
        count: 2,
        startDelaySec: 1.4,
        intervalSec: 2.2,
      },
    ],
  },
  11: {
    tideNumber: 11,
    introducedIds: ['flare-skitter', 'slag-aegis', 'ash-warder', 'scorch-hexer'],
    reduceCounts: {
      'cinder-dart': 8,
      'ash-dragger': 9,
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
      {
        ashlingId: 'ash-mite',
        count: 1,
        startDelaySec: 3.6,
        intervalSec: 1.0,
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
        startDelaySec: 0.5,
        intervalSec: 3.0,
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
  13: {
    tideNumber: 13,
    introducedIds: [
      'kiln-ram',
      'slag-aegis',
      'ash-warder',
      'cinder-brood',
      'flare-skitter',
      'scorch-hexer',
    ],
    reduceCounts: {
      'slag-carapace': 2,
      'ash-dragger': 20,
      'cinder-dart': 4,
      'fissure-husk': 3,
      'ember-spitter': 2,
    },
    addGroups: [
      {
        ashlingId: 'kiln-ram',
        count: 3,
        startDelaySec: 0.6,
        intervalSec: 4.0,
      },
      {
        ashlingId: 'slag-aegis',
        count: 2,
        startDelaySec: 0.5,
        intervalSec: 4.5,
      },
      {
        ashlingId: 'ash-warder',
        count: 2,
        startDelaySec: 1.2,
        intervalSec: 4.8,
      },
      {
        ashlingId: 'cinder-brood',
        count: 3,
        startDelaySec: 0.7,
        intervalSec: 3.4,
      },
      {
        ashlingId: 'flare-skitter',
        count: 4,
        startDelaySec: 1.6,
        intervalSec: 1.8,
      },
      {
        ashlingId: 'scorch-hexer',
        count: 2,
        startDelaySec: 1.4,
        intervalSec: 2.1,
      },
    ],
  },
  14: {
    tideNumber: 14,
    introducedIds: [
      'cinder-brood',
      'kiln-ram',
      'slag-aegis',
      'ash-warder',
      'flare-skitter',
      'scorch-hexer',
    ],
    reduceCounts: {
      'slag-carapace': 1,
      'ash-dragger': 23,
      'cinder-dart': 4,
      'fissure-husk': 5,
      'ember-spitter': 3,
    },
    addGroups: [
      {
        ashlingId: 'cinder-brood',
        count: 4,
        startDelaySec: 0.5,
        intervalSec: 2.7,
      },
      {
        ashlingId: 'kiln-ram',
        count: 3,
        startDelaySec: 0.8,
        intervalSec: 3.8,
      },
      {
        ashlingId: 'slag-aegis',
        count: 2,
        startDelaySec: 0.5,
        intervalSec: 4.6,
      },
      {
        ashlingId: 'ash-warder',
        count: 2,
        startDelaySec: 1.3,
        intervalSec: 4.8,
      },
      {
        ashlingId: 'flare-skitter',
        count: 4,
        startDelaySec: 1.5,
        intervalSec: 1.8,
      },
      {
        ashlingId: 'scorch-hexer',
        count: 3,
        startDelaySec: 1.4,
        intervalSec: 1.9,
      },
      {
        ashlingId: 'ash-mite',
        count: 1,
        startDelaySec: 5.52,
        intervalSec: 1.0,
      },
    ],
  },
  15: {
    tideNumber: 15,
    introducedIds: [
      'kiln-ram',
      'slag-aegis',
      'ash-warder',
      'cinder-brood',
      'flare-skitter',
      'scorch-hexer',
    ],
    reduceCounts: {
      'slag-carapace': 1,
      'ash-dragger': 14,
      'cinder-dart': 3,
      'fissure-husk': 2,
      'ember-spitter': 2,
    },
    addGroups: [
      {
        ashlingId: 'kiln-ram',
        count: 1,
        startDelaySec: 2.2,
        intervalSec: 5.2,
      },
      {
        ashlingId: 'slag-aegis',
        count: 1,
        startDelaySec: 1.2,
        intervalSec: 4.8,
      },
      {
        ashlingId: 'ash-warder',
        count: 1,
        startDelaySec: 1.8,
        intervalSec: 5.0,
      },
      {
        ashlingId: 'cinder-brood',
        count: 1,
        startDelaySec: 1.8,
        intervalSec: 4.6,
      },
      {
        ashlingId: 'flare-skitter',
        count: 3,
        startDelaySec: 1.6,
        intervalSec: 2.1,
      },
      {
        ashlingId: 'scorch-hexer',
        count: 2,
        startDelaySec: 1.4,
        intervalSec: 2.4,
      },
    ],
  },
  16: {
    tideNumber: 16,
    introducedIds: [
      'flare-skitter',
      'kiln-ram',
      'slag-aegis',
      'ash-warder',
      'cinder-brood',
      'scorch-hexer',
    ],
    reduceCounts: {
      'slag-carapace': 2,
      'ash-dragger': 21,
      'cinder-dart': 8,
      'fissure-husk': 3,
      'ember-spitter': 3,
    },
    addGroups: [
      {
        ashlingId: 'flare-skitter',
        count: 6,
        startDelaySec: 0.9,
        intervalSec: 1.45,
      },
      {
        ashlingId: 'kiln-ram',
        count: 3,
        startDelaySec: 1.0,
        intervalSec: 4.2,
      },
      {
        ashlingId: 'slag-aegis',
        count: 2,
        startDelaySec: 0.5,
        intervalSec: 4.4,
      },
      {
        ashlingId: 'ash-warder',
        count: 2,
        startDelaySec: 1.3,
        intervalSec: 4.6,
      },
      {
        ashlingId: 'cinder-brood',
        count: 3,
        startDelaySec: 1.1,
        intervalSec: 3.8,
      },
      {
        ashlingId: 'scorch-hexer',
        count: 3,
        startDelaySec: 1.3,
        intervalSec: 2.0,
      },
      {
        ashlingId: 'ash-mite',
        count: 1,
        startDelaySec: 1.27,
        intervalSec: 1.0,
      },
    ],
  },
  17: {
    tideNumber: 17,
    introducedIds: [
      'slag-aegis',
      'kiln-ram',
      'ash-warder',
      'cinder-brood',
      'flare-skitter',
      'scorch-hexer',
    ],
    reduceCounts: {
      'slag-carapace': 2,
      'ash-dragger': 23,
      'cinder-dart': 5,
      'fissure-husk': 3,
      'ember-spitter': 3,
    },
    addGroups: [
      {
        ashlingId: 'slag-aegis',
        count: 3,
        startDelaySec: 0.4,
        intervalSec: 3.8,
      },
      {
        ashlingId: 'kiln-ram',
        count: 3,
        startDelaySec: 0.8,
        intervalSec: 4.0,
      },
      {
        ashlingId: 'ash-warder',
        count: 3,
        startDelaySec: 1.2,
        intervalSec: 4.2,
      },
      {
        ashlingId: 'cinder-brood',
        count: 3,
        startDelaySec: 1.0,
        intervalSec: 3.8,
      },
      {
        ashlingId: 'flare-skitter',
        count: 4,
        startDelaySec: 1.5,
        intervalSec: 1.85,
      },
      {
        ashlingId: 'scorch-hexer',
        count: 3,
        startDelaySec: 1.4,
        intervalSec: 2.0,
      },
      {
        ashlingId: 'ash-mite',
        count: 1,
        startDelaySec: 7.25,
        intervalSec: 1.0,
      },
    ],
  },
  18: {
    tideNumber: 18,
    introducedIds: [
      'kiln-ram',
      'slag-aegis',
      'ash-warder',
      'cinder-brood',
      'flare-skitter',
      'scorch-hexer',
    ],
    reduceCounts: {
      'slag-carapace': 2,
      'ash-dragger': 26,
      'cinder-dart': 5,
      'fissure-husk': 3,
      'ember-spitter': 3,
    },
    addGroups: [
      {
        ashlingId: 'kiln-ram',
        count: 3,
        startDelaySec: 0.8,
        intervalSec: 3.9,
      },
      {
        ashlingId: 'slag-aegis',
        count: 3,
        startDelaySec: 0.5,
        intervalSec: 3.7,
      },
      {
        ashlingId: 'ash-warder',
        count: 3,
        startDelaySec: 1.1,
        intervalSec: 4.1,
      },
      {
        ashlingId: 'cinder-brood',
        count: 3,
        startDelaySec: 1.0,
        intervalSec: 3.6,
      },
      {
        ashlingId: 'flare-skitter',
        count: 5,
        startDelaySec: 1.4,
        intervalSec: 1.7,
      },
      {
        ashlingId: 'scorch-hexer',
        count: 3,
        startDelaySec: 1.3,
        intervalSec: 1.95,
      },
    ],
  },
  19: {
    tideNumber: 19,
    introducedIds: [
      'kiln-ram',
      'slag-aegis',
      'ash-warder',
      'cinder-brood',
      'flare-skitter',
      'scorch-hexer',
    ],
    reduceCounts: {
      'slag-carapace': 3,
      'ash-dragger': 30,
      'cinder-dart': 5,
      'fissure-husk': 4,
      'ember-spitter': 3,
    },
    addGroups: [
      {
        ashlingId: 'kiln-ram',
        count: 4,
        startDelaySec: 0.8,
        intervalSec: 3.5,
      },
      {
        ashlingId: 'slag-aegis',
        count: 3,
        startDelaySec: 0.4,
        intervalSec: 3.6,
      },
      {
        ashlingId: 'ash-warder',
        count: 3,
        startDelaySec: 1.0,
        intervalSec: 4.0,
      },
      {
        ashlingId: 'cinder-brood',
        count: 4,
        startDelaySec: 0.9,
        intervalSec: 3.3,
      },
      {
        ashlingId: 'flare-skitter',
        count: 5,
        startDelaySec: 1.3,
        intervalSec: 1.65,
      },
      {
        ashlingId: 'scorch-hexer',
        count: 3,
        startDelaySec: 1.3,
        intervalSec: 1.9,
      },
    ],
  },
  20: {
    tideNumber: 20,
    introducedIds: [
      'kiln-ram',
      'slag-aegis',
      'ash-warder',
      'cinder-brood',
      'flare-skitter',
      'scorch-hexer',
    ],
    reduceCounts: {
      'slag-carapace': 3,
      'ash-dragger': 36,
      'cinder-dart': 6,
      'fissure-husk': 5,
      'ember-spitter': 3,
    },
    addGroups: [
      {
        ashlingId: 'kiln-ram',
        count: 3,
        startDelaySec: 3.4,
        intervalSec: 4.2,
      },
      {
        ashlingId: 'slag-aegis',
        count: 3,
        startDelaySec: 2.2,
        intervalSec: 4.4,
      },
      {
        ashlingId: 'ash-warder',
        count: 3,
        startDelaySec: 4.6,
        intervalSec: 4.4,
      },
      {
        ashlingId: 'cinder-brood',
        count: 3,
        startDelaySec: 3.0,
        intervalSec: 4.0,
      },
      {
        ashlingId: 'flare-skitter',
        count: 6,
        startDelaySec: 2.0,
        intervalSec: 2.0,
      },
      {
        ashlingId: 'scorch-hexer',
        count: 3,
        startDelaySec: 2.4,
        intervalSec: 2.6,
      },
    ],
  },
};

// ---------------------------------------------------------------------------
// Shared T10+ Elite Affix Foundation (Commit E0)
// ---------------------------------------------------------------------------

export const ASHLING_ELITE_DEBUT_TIDE = 10;
export const ASHLING_ELITE_HARDNESS_CAP = 0.85;

export const ASHLING_ELITE_AFFIX_IDS = [
  'surge',
  'bastion',
  'fission',
  'scorch-wake',
] as const;
export type AshlingEliteAffixId = (typeof ASHLING_ELITE_AFFIX_IDS)[number];

export interface AshlingEliteAffixDef {
  readonly id: AshlingEliteAffixId;
  readonly name: string;
  readonly cue: string;
  readonly minTide: number;
  readonly hpMultiplier: number;
  readonly hpFloorAtBaseScale?: number;
  readonly speedMultiplier?: number;
  readonly kbResistFloor?: number;
  readonly hardnessBonus?: number;
  readonly shieldMultiplier?: number;
  readonly grantShieldHpRatio?: number;
  readonly grantShieldMin?: number;
  readonly shieldDamageReductionFloor?: number;
  readonly deathSpawnId?: string;
  readonly deathSpawnCount?: number;
  readonly breachHeatBonus?: number;
  readonly nearDeathHeatBonus?: number;
  readonly nearDeathMinY?: number;
  readonly rewardFloor?: number;
  readonly accentHex: number;
  readonly steadyAccentHex: number;
  readonly sigilAccentHex?: number;
  readonly sigilSteadyAccentHex?: number;
}

const AFFIX_SURGE: AshlingEliteAffixDef = {
  id: 'surge',
  name: '疾袭',
  cue: '提速22%·+35%血/+20%盾·35%抗击退',
  minTide: 11,
  hpMultiplier: 1.35,
  shieldMultiplier: 1.2,
  speedMultiplier: 1.22,
  kbResistFloor: 0.35,
  accentHex: 0xfb7185,
  steadyAccentHex: 0xe05d72,
};

const AFFIX_BASTION: AshlingEliteAffixDef = {
  id: 'bastion',
  name: '磐甲',
  cue: '护盾加固/附生磐甲盾(50%减伤)且75%抗击退 · 破甲集火',
  minTide: 11,
  hpMultiplier: 1.2,
  kbResistFloor: 0.75,
  hardnessBonus: 0.18,
  shieldMultiplier: 1.3,
  grantShieldHpRatio: 0.8,
  grantShieldMin: 52,
  shieldDamageReductionFloor: 0.5,
  accentHex: 0xf5c451,
  steadyAccentHex: 0xd9a838,
};

const AFFIX_FISSION: AshlingEliteAffixDef = {
  id: 'fission',
  name: '裂核',
  cue: '1.2×护盾/附生薄盾(30%减伤)·击杀裂1掠灰疾足',
  minTide: 11,
  hpMultiplier: 1.25,
  shieldMultiplier: 1.2,
  grantShieldHpRatio: 0.45,
  grantShieldMin: 14,
  shieldDamageReductionFloor: 0.3,
  kbResistFloor: 0.35,
  deathSpawnId: 'cinder-dart',
  deathSpawnCount: 1,
  rewardFloor: 7,
  accentHex: 0xe879f9,
  steadyAccentHex: 0xcf6be0,
};

const AFFIX_SCORCH_WAKE: AshlingEliteAffixDef = {
  id: 'scorch-wake',
  name: '灼尾',
  cue: '提速12%·近线杀+8热/触线+12热(护板挡触线)',
  minTide: ASHLING_ELITE_DEBUT_TIDE,
  hpMultiplier: 1.22,
  hpFloorAtBaseScale: 32,
  speedMultiplier: 1.12,
  kbResistFloor: 0.25,
  breachHeatBonus: 12,
  nearDeathHeatBonus: 8,
  nearDeathMinY: 560,
  accentHex: 0xfba83c,
  steadyAccentHex: 0xd99226,
  sigilAccentHex: 0xff734e,
  sigilSteadyAccentHex: 0xff623e,
};

export const ASHLING_ELITE_AFFIXES: readonly AshlingEliteAffixDef[] = [
  AFFIX_SURGE,
  AFFIX_BASTION,
  AFFIX_FISSION,
  AFFIX_SCORCH_WAKE,
];

export const ASHLING_ELITE_AFFIX_BY_ID: Readonly<
  Record<AshlingEliteAffixId, AshlingEliteAffixDef>
> = {
  surge: AFFIX_SURGE,
  bastion: AFFIX_BASTION,
  fission: AFFIX_FISSION,
  'scorch-wake': AFFIX_SCORCH_WAKE,
};

export interface AshlingEliteVariantDef {
  readonly id: string;
  readonly baseAshlingId: string;
  readonly affixId: AshlingEliteAffixId;
  readonly name: string;
  readonly debutTide: number;
  readonly cue?: string;
}

export interface AshlingEliteTideSchedule {
  readonly ashlingId: string;
  readonly affixId: AshlingEliteAffixId;
  readonly count: number;
  readonly startDelaySec: number;
  readonly intervalSec: number;
  readonly replaceBaseCount?: number;
}

const CINDER_BROOD_FISSION_VARIANT: AshlingEliteVariantDef = {
  id: 'cinder-brood-fission',
  baseAshlingId: 'cinder-brood',
  affixId: 'fission',
  name: '裂核·灰巢重母',
  debutTide: 12,
  cue: '1.2×厚盾裂核 · 击杀爆3只掠灰疾足，远距早清',
};

const SLAG_AEGIS_BASTION: AshlingEliteVariantDef = {
  id: 'slag-aegis-bastion',
  baseAshlingId: 'slag-aegis',
  affixId: 'bastion',
  name: '磐甲·炉盾前卫',
  debutTide: 11,
  cue: '1.3×阻穿厚盾且75%抗击退 · 破甲碎盾即现脆核',
};

const FLARE_SKITTER_SURGE_VARIANT: AshlingEliteVariantDef = {
  id: 'flare-skitter-surge',
  baseAshlingId: 'flare-skitter',
  affixId: 'surge',
  name: '疾袭·燃爆疾虫',
  debutTide: 11,
  cue: '提速22%·临线1.35×冲刺60%抗推自爆+10热',
};

const ASH_WARDER_SURGE: AshlingEliteVariantDef = {
  id: 'ash-warder-surge',
  baseAshlingId: 'ash-warder',
  affixId: 'surge',
  name: '疾袭·灰幕护卫',
  debutTide: 12,
  cue: '提速22%紧跟前排撑开32%减伤灰幕 · 先狙断幕',
};

const KILN_RAM_SCORCH_WAKE_VARIANT: AshlingEliteVariantDef = {
  id: 'kiln-ram-scorch-wake',
  baseAshlingId: 'kiln-ram',
  affixId: 'scorch-wake',
  name: '灼尾·焦炉撞角',
  debutTide: 13,
  cue: '提速12%半血2.2×·近线杀+8热/触线+12炮热',
};

const SCORCH_HEXER_BASTION: AshlingEliteVariantDef = {
  id: 'scorch-hexer-bastion',
  baseAshlingId: 'scorch-hexer',
  affixId: 'bastion',
  name: '磐甲·炙喉热蚀',
  debutTide: 12,
  cue: '附生50%减伤磐甲盾护+9炮热远吐 · 破盾抢杀止热',
};

const FISSURE_HUSK_SURGE_VARIANT: AshlingEliteVariantDef = {
  id: 'fissure-husk-surge',
  baseAshlingId: 'fissure-husk',
  affixId: 'surge',
  name: '疾袭·裂腔母灰',
  debutTide: 11,
  cue: '提速22%且35%抗击退 · 上半路先拦防贴脸爆3幼体',
};

const SLAG_CARAPACE_SURGE_VARIANT: AshlingEliteVariantDef = {
  id: 'slag-carapace-surge',
  baseAshlingId: 'slag-carapace',
  affixId: 'surge',
  name: '疾袭·熔甲重灰',
  debutTide: 12,
  cue: '提速22%重甲厚盾抢线强压 · 持续破甲集火勿放近',
};

const CINDER_DART_SCORCH_WAKE_VARIANT: AshlingEliteVariantDef = {
  id: 'cinder-dart-scorch-wake',
  baseAshlingId: 'cinder-dart',
  affixId: 'scorch-wake',
  name: '灼尾·掠灰疾足',
  debutTide: 11,
  cue: '提速12%疾冲·高位抢杀止热（过线杀+8/触线+12热）',
};

const EMBER_SPITTER_FISSION_VARIANT: AshlingEliteVariantDef = {
  id: 'ember-spitter-fission',
  baseAshlingId: 'ember-spitter',
  affixId: 'fission',
  name: '裂核·烬喉远吐',
  debutTide: 11,
  cue: '附生30%减伤薄盾且35%抗击退·击杀侧裂1掠灰疾足',
};

const ASH_DRAGGER_BASTION_VARIANT: AshlingEliteVariantDef = {
  id: 'ash-dragger-bastion',
  baseAshlingId: 'ash-dragger',
  affixId: 'bastion',
  name: '磐甲·痂灰蠕者',
  debutTide: 14,
  cue: '附生52磐甲盾(50%减伤)且75%抗击退·前排破盾',
};

const ASH_MITE_FISSION_VARIANT: AshlingEliteVariantDef = {
  id: 'ash-mite-fission',
  baseAshlingId: 'ash-mite',
  affixId: 'fission',
  name: '裂核·裂灰幼体',
  debutTide: 11,
  cue: '附生30%减伤14薄盾且35%抗击退·击杀侧裂1掠灰疾足',
};

/**
 * Registered T10+ Ashling elite variants (incrementally populated 1 species per commit, E1..E12).
 * - Commit E1: #11 cinder-brood (`cinder-brood-fission`, fission T12+)
 * - Commit E2: #7 slag-aegis (`slag-aegis-bastion`, bastion T11+)
 * - Commit E3: #10 flare-skitter (`flare-skitter-surge`, surge T11+)
 * - Commit E4: #9 ash-warder (`ash-warder-surge`, surge T12+)
 * - Commit E5: #12 kiln-ram (`kiln-ram-scorch-wake`, scorch-wake T13+)
 * - Commit E6: #8 scorch-hexer (`scorch-hexer-bastion`, bastion T12+)
 * - Commit E7: #6 fissure-husk (`fissure-husk-surge`, surge T11+)
 * - Commit E8: #3 slag-carapace (`slag-carapace-surge`, surge T12+)
 * - Commit E9: #5 cinder-dart (`cinder-dart-scorch-wake`, scorch-wake T11+)
 * - Commit E10: #4 ember-spitter (`ember-spitter-fission`, fission T11+)
 * - Commit E11: #1 ash-dragger (`ash-dragger-bastion`, bastion T14+)
 * - Commit E12: #2 ash-mite (`ash-mite-fission`, fission T11+)
 */
export const EXPANSION_ELITE_VARIANTS: readonly AshlingEliteVariantDef[] = [
  CINDER_BROOD_FISSION_VARIANT,
  SLAG_AEGIS_BASTION,
  FLARE_SKITTER_SURGE_VARIANT,
  ASH_WARDER_SURGE,
  KILN_RAM_SCORCH_WAKE_VARIANT,
  SCORCH_HEXER_BASTION,
  FISSURE_HUSK_SURGE_VARIANT,
  SLAG_CARAPACE_SURGE_VARIANT,
  CINDER_DART_SCORCH_WAKE_VARIANT,
  EMBER_SPITTER_FISSION_VARIANT,
  ASH_DRAGGER_BASTION_VARIANT,
  ASH_MITE_FISSION_VARIANT,
];

export const EXPANSION_ELITE_VARIANT_BY_ID: Readonly<
  Record<string, AshlingEliteVariantDef>
> = {
  [CINDER_BROOD_FISSION_VARIANT.id]: CINDER_BROOD_FISSION_VARIANT,
  [SLAG_AEGIS_BASTION.id]: SLAG_AEGIS_BASTION,
  [FLARE_SKITTER_SURGE_VARIANT.id]: FLARE_SKITTER_SURGE_VARIANT,
  [ASH_WARDER_SURGE.id]: ASH_WARDER_SURGE,
  [KILN_RAM_SCORCH_WAKE_VARIANT.id]: KILN_RAM_SCORCH_WAKE_VARIANT,
  [SCORCH_HEXER_BASTION.id]: SCORCH_HEXER_BASTION,
  [FISSURE_HUSK_SURGE_VARIANT.id]: FISSURE_HUSK_SURGE_VARIANT,
  [SLAG_CARAPACE_SURGE_VARIANT.id]: SLAG_CARAPACE_SURGE_VARIANT,
  [CINDER_DART_SCORCH_WAKE_VARIANT.id]: CINDER_DART_SCORCH_WAKE_VARIANT,
  [EMBER_SPITTER_FISSION_VARIANT.id]: EMBER_SPITTER_FISSION_VARIANT,
  [ASH_DRAGGER_BASTION_VARIANT.id]: ASH_DRAGGER_BASTION_VARIANT,
  [ASH_MITE_FISSION_VARIANT.id]: ASH_MITE_FISSION_VARIANT,
};

/**
 * Zero-GC runtime SSOT lookup for registered expansion elite variants by (baseAshlingId, affixId).
 */
export function resolveExpansionEliteVariant(
  baseAshlingId: string,
  affixId: AshlingEliteAffixId,
): AshlingEliteVariantDef | undefined {
  for (let i = 0; i < EXPANSION_ELITE_VARIANTS.length; i += 1) {
    const variant = EXPANSION_ELITE_VARIANTS[i]!;
    if (variant.baseAshlingId === baseAshlingId && variant.affixId === affixId) {
      return variant;
    }
  }
  return undefined;
}

/**
 * Per-tide 1:1 `replaceBaseCount` elite replacement schedules (T10+ only; zero bastion on T10;
 * T1–T10, T15 & T20 Tidebringer tides strictly untouched so Natural Tide 20 golden hash `01ae6b67` stays bit-identical).
 * - Commit E1: #11 cinder-brood (`fission`) on T12/T14/T16/T19
 * - Commit E2: #7 slag-aegis (`bastion`) on T11/T14/T17/T19
 * - Commit E3: #10 flare-skitter (`surge`) on T11/T13/T16/T18
 * - Commit E4: #9 ash-warder (`surge`) on T12/T14/T17/T18
 * - Commit E5: #12 kiln-ram (`scorch-wake`) on T13/T16/T18/T19
 * - Commit E6: #8 scorch-hexer (`bastion`) on T12/T13/T17/T19
 * - Commit E7: #6 fissure-husk (`surge`) on T11/T13/T17/T18
 * - Commit E8: #3 slag-carapace (`surge`) on T12/T14/T16/T19
 * - Commit E9: #5 cinder-dart (`scorch-wake`) on T11/T12/T14/T17 (complementary to E5 on T13/T16/T18/T19)
 * - Commit E10: #4 ember-spitter (`fission`) on T11/T13/T17/T18 (complementary to E1 on T12/T14/T16/T19)
 * - Commit E11: #1 ash-dragger (`bastion`) on T14/T16/T17/T18 (fills zero-bastion T16 & T18; 0 changes on T3/T8/T12/T13/T19)
 * - Commit E12: #2 ash-mite (`fission`) on T11/T14/T16/T17 (1:1 `replaceBaseCount: 1` on dedicated `ash-mite` slot swapped from 1 `ash-dragger`, `rewardFloor: 7`, 0 drift on `01ae6b67` & T12/T13/T15/T19/T20)
 */
export const EXPANSION_ELITE_SCHEDULE: Readonly<
  Record<number, readonly AshlingEliteTideSchedule[]>
> = {
  11: [
    {
      ashlingId: 'slag-aegis',
      affixId: 'bastion',
      count: 1,
      startDelaySec: 0.5,
      intervalSec: 4.5,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'flare-skitter',
      affixId: 'surge',
      count: 1,
      startDelaySec: 2.55,
      intervalSec: 1.35,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'fissure-husk',
      affixId: 'surge',
      count: 1,
      startDelaySec: 2.7,
      intervalSec: 1.05,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'cinder-dart',
      affixId: 'scorch-wake',
      count: 1,
      startDelaySec: 1.82,
      intervalSec: 0.42,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'ember-spitter',
      affixId: 'fission',
      count: 1,
      startDelaySec: 4.6,
      intervalSec: 0.6,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'ash-mite',
      affixId: 'fission',
      count: 1,
      startDelaySec: 3.6,
      intervalSec: 1.0,
      replaceBaseCount: 1,
    },
  ],
  12: [
    {
      ashlingId: 'cinder-brood',
      affixId: 'fission',
      count: 1,
      startDelaySec: 3.5,
      intervalSec: 3.0,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'ash-warder',
      affixId: 'surge',
      count: 1,
      startDelaySec: 1.3,
      intervalSec: 4.4,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'scorch-hexer',
      affixId: 'bastion',
      count: 1,
      startDelaySec: 4.2,
      intervalSec: 1.5,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'slag-carapace',
      affixId: 'surge',
      count: 1,
      startDelaySec: 0.17,
      intervalSec: 3.5,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'cinder-dart',
      affixId: 'scorch-wake',
      count: 2,
      startDelaySec: 1.95,
      intervalSec: 3.4,
      replaceBaseCount: 2,
    },
  ],
  13: [
    {
      ashlingId: 'flare-skitter',
      affixId: 'surge',
      count: 1,
      startDelaySec: 3.2,
      intervalSec: 1.8,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'kiln-ram',
      affixId: 'scorch-wake',
      count: 1,
      startDelaySec: 4.6,
      intervalSec: 4.0,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'scorch-hexer',
      affixId: 'bastion',
      count: 1,
      startDelaySec: 3.5,
      intervalSec: 2.1,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'fissure-husk',
      affixId: 'surge',
      count: 1,
      startDelaySec: 2.0,
      intervalSec: 1.0,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'ember-spitter',
      affixId: 'fission',
      count: 1,
      startDelaySec: 2.42,
      intervalSec: 1.2,
      replaceBaseCount: 1,
    },
  ],
  14: [
    {
      ashlingId: 'cinder-brood',
      affixId: 'fission',
      count: 1,
      startDelaySec: 3.2,
      intervalSec: 2.7,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'slag-aegis',
      affixId: 'bastion',
      count: 1,
      startDelaySec: 0.5,
      intervalSec: 4.6,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'ash-warder',
      affixId: 'surge',
      count: 1,
      startDelaySec: 1.5,
      intervalSec: 4.8,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'slag-carapace',
      affixId: 'surge',
      count: 1,
      startDelaySec: 0.2,
      intervalSec: 4.2,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'cinder-dart',
      affixId: 'scorch-wake',
      count: 2,
      startDelaySec: 2.05,
      intervalSec: 1.65,
      replaceBaseCount: 2,
    },
    {
      ashlingId: 'ash-dragger',
      affixId: 'bastion',
      count: 1,
      startDelaySec: 2.67,
      intervalSec: 0.064,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'ash-mite',
      affixId: 'fission',
      count: 1,
      startDelaySec: 5.52,
      intervalSec: 1.0,
      replaceBaseCount: 1,
    },
  ],
  16: [
    {
      ashlingId: 'cinder-brood',
      affixId: 'fission',
      count: 1,
      startDelaySec: 4.6,
      intervalSec: 3.8,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'flare-skitter',
      affixId: 'surge',
      count: 2,
      startDelaySec: 2.35,
      intervalSec: 2.9,
      replaceBaseCount: 2,
    },
    {
      ashlingId: 'kiln-ram',
      affixId: 'scorch-wake',
      count: 1,
      startDelaySec: 5.5,
      intervalSec: 4.2,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'slag-carapace',
      affixId: 'surge',
      count: 1,
      startDelaySec: 0.2,
      intervalSec: 3.4,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'ash-dragger',
      affixId: 'bastion',
      count: 1,
      startDelaySec: 3.45,
      intervalSec: 0.105,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'ash-mite',
      affixId: 'fission',
      count: 1,
      startDelaySec: 1.27,
      intervalSec: 1.0,
      replaceBaseCount: 1,
    },
  ],
  17: [
    {
      ashlingId: 'slag-aegis',
      affixId: 'bastion',
      count: 1,
      startDelaySec: 0.25,
      intervalSec: 3.8,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'ash-warder',
      affixId: 'surge',
      count: 1,
      startDelaySec: 1.4,
      intervalSec: 4.2,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'scorch-hexer',
      affixId: 'bastion',
      count: 1,
      startDelaySec: 5.4,
      intervalSec: 2.0,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'fissure-husk',
      affixId: 'surge',
      count: 1,
      startDelaySec: 1.9,
      intervalSec: 0.9,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'cinder-dart',
      affixId: 'scorch-wake',
      count: 2,
      startDelaySec: 2.5,
      intervalSec: 1.0,
      replaceBaseCount: 2,
    },
    {
      ashlingId: 'ember-spitter',
      affixId: 'fission',
      count: 1,
      startDelaySec: 6.25,
      intervalSec: 0.75,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'ash-dragger',
      affixId: 'bastion',
      count: 1,
      startDelaySec: 4.45,
      intervalSec: 0.098,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'ash-mite',
      affixId: 'fission',
      count: 1,
      startDelaySec: 7.25,
      intervalSec: 1.0,
      replaceBaseCount: 1,
    },
  ],
  18: [
    {
      ashlingId: 'flare-skitter',
      affixId: 'surge',
      count: 2,
      startDelaySec: 3.0,
      intervalSec: 3.4,
      replaceBaseCount: 2,
    },
    {
      ashlingId: 'ash-warder',
      affixId: 'surge',
      count: 1,
      startDelaySec: 1.3,
      intervalSec: 4.1,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'kiln-ram',
      affixId: 'scorch-wake',
      count: 1,
      startDelaySec: 4.85,
      intervalSec: 3.9,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'fissure-husk',
      affixId: 'surge',
      count: 2,
      startDelaySec: 1.88,
      intervalSec: 0.88,
      replaceBaseCount: 2,
    },
    {
      ashlingId: 'ember-spitter',
      affixId: 'fission',
      count: 1,
      startDelaySec: 5.5,
      intervalSec: 0.75,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'ash-dragger',
      affixId: 'bastion',
      count: 1,
      startDelaySec: 0,
      intervalSec: 0.084,
      replaceBaseCount: 1,
    },
  ],
  19: [
    {
      ashlingId: 'cinder-brood',
      affixId: 'fission',
      count: 2,
      startDelaySec: 4.2,
      intervalSec: 3.3,
      replaceBaseCount: 2,
    },
    {
      ashlingId: 'slag-aegis',
      affixId: 'bastion',
      count: 1,
      startDelaySec: 0.4,
      intervalSec: 3.6,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'kiln-ram',
      affixId: 'scorch-wake',
      count: 1,
      startDelaySec: 4.5,
      intervalSec: 3.5,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'scorch-hexer',
      affixId: 'bastion',
      count: 1,
      startDelaySec: 5.1,
      intervalSec: 1.9,
      replaceBaseCount: 1,
    },
    {
      ashlingId: 'slag-carapace',
      affixId: 'surge',
      count: 1,
      startDelaySec: 0.17,
      intervalSec: 2.4,
      replaceBaseCount: 1,
    },
  ],
};
