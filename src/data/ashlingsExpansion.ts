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

export const EXPANSION_ASHLING_IDS = ['slag-aegis'] as const;
export type ExpansionAshlingId = (typeof EXPANSION_ASHLING_IDS)[number];

const SLAG_AEGIS: ExpansionAshlingDef = {
  id: 'slag-aegis',
  name: '炉盾前卫',
  archetype: 'armored',
  hp: 34,
  shield: 190,
  shieldDamageReduction: 0.72,
  speed: 44,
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
  debutCue: '阻穿厚盾72%减伤 · 破盾后34血一击即溃',
  debutAccentHex: 0x67e8f9,
  debutSteadyAccentHex: 0x5ea3cc,
};

export const EXPANSION_ASHLINGS: readonly ExpansionAshlingDef[] = [SLAG_AEGIS];

export const EXPANSION_ASHLING_BY_ID: Readonly<Record<string, ExpansionAshlingDef>> = {
  [SLAG_AEGIS.id]: SLAG_AEGIS,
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
        startDelaySec: 1.2,
        intervalSec: 4.8,
      },
    ],
  },
};
