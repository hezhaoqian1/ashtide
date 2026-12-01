import type { AshlingDef } from './types.ts';

const ASH_DRAGGER: AshlingDef = {
  id: 'ash-dragger',
  name: '痂灰蠕者',
  archetype: 'crawler',
  hp: 30,
  shield: 0,
  shieldDamageReduction: 0,
  speed: 46,
  contactDamage: 5,
  attackRange: 0,
  attackCooldownSec: 1.35,
  armorHardness: 0.25,
  knockbackResist: 0.2,
  threatWeight: 0.55,
};

const CINDER_DART: AshlingDef = {
  id: 'cinder-dart',
  name: '掠灰疾足',
  archetype: 'sprinter',
  hp: 17,
  shield: 0,
  shieldDamageReduction: 0,
  speed: 124,
  contactDamage: 4,
  attackRange: 0,
  attackCooldownSec: 0.95,
  armorHardness: 0.08,
  knockbackResist: 0.0,
  threatWeight: 0.85,
};

const SLAG_CARAPACE: AshlingDef = {
  id: 'slag-carapace',
  name: '熔甲重灰',
  archetype: 'armored',
  hp: 165,
  shield: 155,
  shieldDamageReduction: 0.62,
  speed: 32,
  contactDamage: 18,
  attackRange: 0,
  attackCooldownSec: 1.8,
  armorHardness: 0.9,
  knockbackResist: 0.8,
  threatWeight: 3.0,
};

const FISSURE_HUSK: AshlingDef = {
  id: 'fissure-husk',
  name: '裂腔母灰',
  archetype: 'splitter',
  hp: 46,
  shield: 0,
  shieldDamageReduction: 0,
  speed: 50,
  contactDamage: 7,
  attackRange: 0,
  attackCooldownSec: 1.35,
  splitIntoId: 'ash-mite',
  splitCount: 3,
  armorHardness: 0.28,
  knockbackResist: 0.25,
  threatWeight: 1.4,
};

const EMBER_SPITTER: AshlingDef = {
  id: 'ember-spitter',
  name: '烬喉远吐',
  archetype: 'spitter',
  hp: 30,
  shield: 0,
  shieldDamageReduction: 0,
  speed: 170,
  contactDamage: 2,
  attackRange: 660,
  attackCooldownSec: 1.35,
  armorHardness: 0.15,
  knockbackResist: 0.15,
  threatWeight: 1.35,
};

const ASH_MITE: AshlingDef = {
  id: 'ash-mite',
  name: '裂灰幼体',
  archetype: 'sprinter',
  hp: 12,
  shield: 0,
  shieldDamageReduction: 0,
  speed: 92,
  contactDamage: 3,
  attackRange: 0,
  attackCooldownSec: 1.0,
  armorHardness: 0.05,
  knockbackResist: 0.0,
  threatWeight: 0.25,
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
