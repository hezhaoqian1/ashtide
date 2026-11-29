import type { AshlingDef } from './types.ts';

const ASH_DRAGGER: AshlingDef = {
  id: 'ash-dragger',
  name: '痂灰蠕者',
  archetype: 'crawler',
  hp: 155,
  shield: 0,
  shieldDamageReduction: 0,
  speed: 44,
  contactDamage: 12,
  attackRange: 0,
  attackCooldownSec: 1.4,
  armorHardness: 0.35,
  knockbackResist: 0.35,
  threatWeight: 1.0,
};

const CINDER_DART: AshlingDef = {
  id: 'cinder-dart',
  name: '掠灰疾足',
  archetype: 'sprinter',
  hp: 36,
  shield: 0,
  shieldDamageReduction: 0,
  speed: 148,
  contactDamage: 9,
  attackRange: 0,
  attackCooldownSec: 0.9,
  armorHardness: 0.1,
  knockbackResist: 0.05,
  threatWeight: 1.1,
};

const SLAG_CARAPACE: AshlingDef = {
  id: 'slag-carapace',
  name: '熔甲重灰',
  archetype: 'armored',
  hp: 140,
  shield: 130,
  shieldDamageReduction: 0.62,
  speed: 36,
  contactDamage: 18,
  attackRange: 0,
  attackCooldownSec: 1.8,
  armorHardness: 0.88,
  knockbackResist: 0.75,
  threatWeight: 2.2,
};

const FISSURE_HUSK: AshlingDef = {
  id: 'fissure-husk',
  name: '裂腔母灰',
  archetype: 'splitter',
  hp: 105,
  shield: 0,
  shieldDamageReduction: 0,
  speed: 62,
  contactDamage: 11,
  attackRange: 0,
  attackCooldownSec: 1.3,
  splitIntoId: 'ash-mite',
  splitCount: 2,
  armorHardness: 0.3,
  knockbackResist: 0.25,
  threatWeight: 1.7,
};

const EMBER_SPITTER: AshlingDef = {
  id: 'ember-spitter',
  name: '烬喉远吐',
  archetype: 'spitter',
  hp: 72,
  shield: 0,
  shieldDamageReduction: 0,
  speed: 68,
  contactDamage: 6,
  attackRange: 660,
  attackCooldownSec: 2.5,
  armorHardness: 0.2,
  knockbackResist: 0.2,
  threatWeight: 1.5,
};

const ASH_MITE: AshlingDef = {
  id: 'ash-mite',
  name: '裂灰幼体',
  archetype: 'sprinter',
  hp: 24,
  shield: 0,
  shieldDamageReduction: 0,
  speed: 128,
  contactDamage: 6,
  attackRange: 0,
  attackCooldownSec: 1.0,
  armorHardness: 0.08,
  knockbackResist: 0.0,
  threatWeight: 0.45,
};

export const ASHLINGS: readonly AshlingDef[] = [
  ASH_DRAGGER,
  CINDER_DART,
  SLAG_CARAPACE,
  FISSURE_HUSK,
  EMBER_SPITTER,
  ASH_MITE,
];

export const ASHLING_BY_ID: Readonly<Record<string, AshlingDef>> = {
  [ASH_DRAGGER.id]: ASH_DRAGGER,
  [CINDER_DART.id]: CINDER_DART,
  [SLAG_CARAPACE.id]: SLAG_CARAPACE,
  [FISSURE_HUSK.id]: FISSURE_HUSK,
  [EMBER_SPITTER.id]: EMBER_SPITTER,
  [ASH_MITE.id]: ASH_MITE,
};
