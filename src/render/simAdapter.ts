import {
  DEFAULT_BOSS_WARNING_LEAD_TICKS,
  TIDEBRINGER_BY_ID,
  TIDEBRINGER_BY_TIDE,
  getTidebringerWarningLeadTicks,
} from '../data/tidebringers';
import type { TidebringerDeathTier, TidebringerRuleOverride } from '../data/types';
import { computeScorchHexerChargeRatio } from '../sim/ashlings';
import { BOSS_CORRIDOR_HALF_WIDTH } from '../sim/constants';
import { isBossEntering, resolveTidebringerForTide } from '../sim/tide';
import type {
  AsherArchetype,
  BossAbilityKind,
  BossAbilityPhase,
  SimEvent,
  SimPhase,
  SimState,
} from '../sim/types';
import { isKilnRamVisualEnraged } from './ashlingVisuals';
import {
  createAshencrownLawTelegraphScratch,
  fillAshencrownLawTelegraph,
  type AshencrownLawTelegraphState,
  type MutableAshencrownLawTelegraphInput,
} from './bossPresentation';
import type {
  AshlingEliteAffixId,
  BattlePhase,
  EnemyArchetype,
  RenderEnemySnapshot,
  RenderProjectileSnapshot,
  RenderSimEvent,
  RenderThrottleTier,
  RenderWorldSnapshot,
  SimPresentationAdapter,
  WeaponKind,
} from './contracts';

export interface SimEnemyAnchor {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface SimEventAdapterContext {
  readonly turretX: number;
  readonly turretY: number;
  readonly heat: number;
  readonly maxHeat: number;
  readonly tide: number;
  readonly totalTides: number;
  readonly enemyKinds?: ReadonlyMap<number, EnemyArchetype>;
  readonly enemyAnchors?: ReadonlyMap<number, SimEnemyAnchor>;
}

export function mapWeaponKind(weaponId: string): WeaponKind {
  switch (weaponId.toLowerCase()) {
    case 'heavy_cannon':
    case 'ridgebreaker':
      return 'heavy_cannon';
    case 'scattergun':
    case 'scatter_gun':
    case 'mawbore':
      return 'scattergun';
    case 'pierce_lance':
    case 'ashlance':
      return 'pierce_lance';
    case 'boomerang_blade':
    case 'tidereel':
      return 'boomerang_blade';
    case 'incendiary_mortar':
    case 'cinderlob':
      return 'incendiary_mortar';
    case 'autocannon':
    case 'ashrain':
    default:
      return 'autocannon';
  }
}

function mapEnemyArchetype(archetype: AsherArchetype, isBoss: boolean): EnemyArchetype {
  if (isBoss || archetype === 'warden') {
    return 'boss';
  }
  switch (archetype) {
    case 'sprinter':
      return 'rusher';
    case 'armored':
      return 'armored';
    case 'splitter':
      return 'splitter';
    case 'spitter':
      return 'spitter';
    case 'crawler':
      return 'crawler';
  }
}

export function mapKillEnemyKind(
  kind: string,
  isBoss: boolean,
  isSplit: boolean,
): EnemyArchetype {
  if (isBoss) {
    return 'boss';
  }
  const normalized = kind.toLowerCase();
  if (
    normalized.includes('warden') ||
    normalized.includes('boss') ||
    normalized.includes('tidebringer')
  ) {
    return 'boss';
  }
  if (
    normalized.includes('sprinter') ||
    normalized.includes('rusher') ||
    normalized.includes('dart') ||
    normalized.includes('mite') ||
    normalized.includes('skitter')
  ) {
    return 'rusher';
  }
  if (
    normalized.includes('armored') ||
    normalized.includes('shield') ||
    normalized.includes('carapace') ||
    normalized.includes('aegis') ||
    normalized.includes('warder')
  ) {
    return 'armored';
  }
  if (
    normalized.includes('splitter') ||
    normalized.includes('fissure') ||
    normalized.includes('husk') ||
    normalized.includes('brood')
  ) {
    return 'splitter';
  }
  if (normalized.includes('spitter') || normalized.includes('hexer')) {
    return 'spitter';
  }
  if (
    normalized.includes('crawler') ||
    normalized.includes('dragger') ||
    normalized.includes('kiln-ram') ||
    normalized.includes('kiln')
  ) {
    return 'crawler';
  }
  if (isSplit) {
    return 'splitter';
  }
  return 'crawler';
}

function mapBattlePhase(phase: SimPhase): BattlePhase {
  switch (phase) {
    case 'upgrade':
    case 'boss_intro':
    case 'victory':
    case 'defeat':
      return phase;
    case 'combat':
    case 'intermission':
      return 'combat';
  }
}

interface MutableSimEnemyAnchor {
  x: number;
  y: number;
  radius: number;
}

interface MutableSimEventAdapterContext {
  turretX: number;
  turretY: number;
  heat: number;
  maxHeat: number;
  tide: number;
  totalTides: number;
  enemyKinds: ReadonlyMap<number, EnemyArchetype> | undefined;
  enemyAnchors: ReadonlyMap<number, SimEnemyAnchor> | undefined;
}

const EMPTY_RENDER_EVENTS: RenderSimEvent[] = Object.freeze([]) as unknown as RenderSimEvent[];
// Dense archetype code table: 0 = unset (zero-initialized Uint8Array sentinel), 1..6 = EnemyArchetype
const ARCHETYPE_BY_CODE: readonly (EnemyArchetype | undefined)[] = Object.freeze([
  undefined,
  'crawler',
  'rusher',
  'armored',
  'splitter',
  'spitter',
  'boss',
]);

function encodeEnemyArchetypeCode(archetype: AsherArchetype, isBoss: boolean): number {
  if (isBoss || archetype === 'warden') {
    return 6;
  }
  switch (archetype) {
    case 'crawler':
      return 1;
    case 'sprinter':
      return 2;
    case 'armored':
      return 3;
    case 'splitter':
      return 4;
    case 'spitter':
      return 5;
  }
}

const EVENT_ENEMY_KINDS_SCRATCH = new Map<number, EnemyArchetype>();
const EVENT_ENEMY_ANCHORS_SCRATCH = new Map<number, SimEnemyAnchor>();
const EVENT_ANCHOR_POOL: MutableSimEnemyAnchor[] = [];
const OVERHEAT_BLAST_TICKS_SCRATCH = new Set<number>();
const EMITTED_OVERHEAT_TICKS_SCRATCH = new Set<number>();
const EVENT_FLAT_LOOKUP_MAX_ID = 65536;
let eventFlatLookupGen = 0;
let eventFlatGenTable = new Int32Array(256);
let eventFlatKindCodeTable = new Uint8Array(256);
let eventFlatXTable = new Float64Array(256);
let eventFlatYTable = new Float64Array(256);
let eventFlatRTable = new Float64Array(256);
const EVENT_CONTEXT_SCRATCH: MutableSimEventAdapterContext = {
  turretX: 0,
  turretY: 0,
  heat: 0,
  maxHeat: 100,
  tide: 1,
  totalTides: 20,
  enemyKinds: undefined,
  enemyAnchors: undefined,
};

function ensureEventFlatLookupCapacity(id: number): void {
  if (id < eventFlatGenTable.length) {
    return;
  }
  let nextCap = eventFlatGenTable.length;
  while (nextCap <= id) {
    nextCap *= 2;
  }
  if (nextCap > EVENT_FLAT_LOOKUP_MAX_ID) {
    nextCap = EVENT_FLAT_LOOKUP_MAX_ID;
  }
  const nextGen = new Int32Array(nextCap);
  nextGen.set(eventFlatGenTable);
  eventFlatGenTable = nextGen;

  const nextKind = new Uint8Array(nextCap);
  nextKind.set(eventFlatKindCodeTable);
  eventFlatKindCodeTable = nextKind;

  const nextX = new Float64Array(nextCap);
  nextX.set(eventFlatXTable);
  eventFlatXTable = nextX;

  const nextY = new Float64Array(nextCap);
  nextY.set(eventFlatYTable);
  eventFlatYTable = nextY;

  const nextR = new Float64Array(nextCap);
  nextR.set(eventFlatRTable);
  eventFlatRTable = nextR;
}

function populateFlatEventLookup(
  ashers: SimState['ashers'],
  needsEnemyKinds: boolean,
  needsEnemyAnchors: boolean,
): boolean {
  eventFlatLookupGen = (eventFlatLookupGen + 1) | 0;
  if (eventFlatLookupGen <= 0) {
    eventFlatGenTable.fill(0);
    eventFlatLookupGen = 1;
  }
  const gen = eventFlatLookupGen;
  let overflowUsed = false;
  let anchorCursor = 0;
  for (let i = 0; i < ashers.length; i += 1) {
    const asher = ashers[i]!;
    const id = asher.id;
    if (id >= 0 && id < EVENT_FLAT_LOOKUP_MAX_ID && (id | 0) === id) {
      ensureEventFlatLookupCapacity(id);
      eventFlatGenTable[id] = gen;
      if (needsEnemyKinds) {
        eventFlatKindCodeTable[id] = encodeEnemyArchetypeCode(asher.archetype, asher.isBoss);
      }
      if (needsEnemyAnchors) {
        eventFlatXTable[id] = asher.x;
        eventFlatYTable[id] = asher.y;
        eventFlatRTable[id] = asher.radius;
      }
    } else {
      overflowUsed = true;
      if (needsEnemyKinds) {
        EVENT_ENEMY_KINDS_SCRATCH.set(id, mapEnemyArchetype(asher.archetype, asher.isBoss));
      }
      if (needsEnemyAnchors) {
        let anchorSlot = EVENT_ANCHOR_POOL[anchorCursor];
        if (anchorSlot === undefined) {
          anchorSlot = { x: 0, y: 0, radius: 0 };
          EVENT_ANCHOR_POOL.push(anchorSlot);
        }
        anchorSlot.x = asher.x;
        anchorSlot.y = asher.y;
        anchorSlot.radius = asher.radius;
        EVENT_ENEMY_ANCHORS_SCRATCH.set(id, anchorSlot);
        anchorCursor += 1;
      }
    }
  }
  return overflowUsed;
}

function resolveEventContextScratch(
  source:
    | Pick<SimState, 'turret' | 'tide' | 'totalTides' | 'ashers'>
    | Partial<SimEventAdapterContext>
    | undefined,
): Partial<SimEventAdapterContext> | undefined {
  if (!source) {
    return undefined;
  }
  if ('turret' in source) {
    EVENT_CONTEXT_SCRATCH.turretX = source.turret.x;
    EVENT_CONTEXT_SCRATCH.turretY = source.turret.y;
    EVENT_CONTEXT_SCRATCH.heat = source.turret.heat;
    EVENT_CONTEXT_SCRATCH.maxHeat = source.turret.spec.maxHeat;
    EVENT_CONTEXT_SCRATCH.tide = source.tide;
    EVENT_CONTEXT_SCRATCH.totalTides = source.totalTides;
    EVENT_CONTEXT_SCRATCH.enemyKinds = undefined;
    EVENT_CONTEXT_SCRATCH.enemyAnchors = undefined;
    return EVENT_CONTEXT_SCRATCH;
  }
  return source;
}

const ADAPTER_FLAT_LOOKUP_MAX_ID = 65536;
const ADAPTER_FLAT_INITIAL_CAP = 256;
const EMPTY_READONLY_KIND_MAP: ReadonlyMap<number, EnemyArchetype> = new Map<
  number,
  EnemyArchetype
>();
const EMPTY_READONLY_ANCHOR_MAP: ReadonlyMap<number, SimEnemyAnchor> = new Map<
  number,
  SimEnemyAnchor
>();

interface AdapterContextSlot {
  populated: boolean;
  turretX: number;
  turretY: number;
  heat: number;
  maxHeat: number;
  tide: number;
  totalTides: number;
  gen: number;
  genTable: Int32Array;
  kindCodeTable: Uint8Array;
  xTable: Float64Array;
  yTable: Float64Array;
  rTable: Float64Array;
  overflowUsed: boolean;
  readonly overflowKinds: Map<number, EnemyArchetype>;
  readonly overflowAnchors: Map<number, MutableSimEnemyAnchor>;
  readonly overflowAnchorPool: MutableSimEnemyAnchor[];
}

function createAdapterContextSlot(): AdapterContextSlot {
  return {
    populated: false,
    turretX: 0,
    turretY: 0,
    heat: 0,
    maxHeat: 100,
    tide: 1,
    totalTides: 20,
    gen: 0,
    genTable: new Int32Array(ADAPTER_FLAT_INITIAL_CAP),
    kindCodeTable: new Uint8Array(ADAPTER_FLAT_INITIAL_CAP),
    xTable: new Float64Array(ADAPTER_FLAT_INITIAL_CAP),
    yTable: new Float64Array(ADAPTER_FLAT_INITIAL_CAP),
    rTable: new Float64Array(ADAPTER_FLAT_INITIAL_CAP),
    overflowUsed: false,
    overflowKinds: new Map<number, EnemyArchetype>(),
    overflowAnchors: new Map<number, MutableSimEnemyAnchor>(),
    overflowAnchorPool: [],
  };
}

function ensureAdapterSlotCapacity(slot: AdapterContextSlot, id: number): void {
  if (id < slot.genTable.length) {
    return;
  }
  let nextCap = slot.genTable.length;
  while (nextCap <= id) {
    nextCap *= 2;
  }
  if (nextCap > ADAPTER_FLAT_LOOKUP_MAX_ID) {
    nextCap = ADAPTER_FLAT_LOOKUP_MAX_ID;
  }
  const nextGen = new Int32Array(nextCap);
  nextGen.set(slot.genTable);
  slot.genTable = nextGen;

  const nextKind = new Uint8Array(nextCap);
  nextKind.set(slot.kindCodeTable);
  slot.kindCodeTable = nextKind;

  const nextX = new Float64Array(nextCap);
  nextX.set(slot.xTable);
  slot.xTable = nextX;

  const nextY = new Float64Array(nextCap);
  nextY.set(slot.yTable);
  slot.yTable = nextY;

  const nextR = new Float64Array(nextCap);
  nextR.set(slot.rTable);
  slot.rTable = nextR;
}

function fillAdapterContextSlot(slot: AdapterContextSlot, state: SimState): void {
  slot.populated = true;
  slot.turretX = state.turret.x;
  slot.turretY = state.turret.y;
  slot.heat = state.turret.heat;
  slot.maxHeat = state.turret.spec.maxHeat;
  slot.tide = state.tide;
  slot.totalTides = state.totalTides;

  slot.gen = (slot.gen + 1) | 0;
  if (slot.gen <= 0) {
    slot.genTable.fill(0);
    slot.gen = 1;
  }
  if (slot.overflowUsed) {
    slot.overflowKinds.clear();
    slot.overflowAnchors.clear();
    slot.overflowUsed = false;
  }

  const gen = slot.gen;
  const ashers = state.ashers;
  const pool = slot.overflowAnchorPool;
  let overflowAnchorCursor = 0;

  for (let i = 0; i < ashers.length; i += 1) {
    const asher = ashers[i]!;
    const id = asher.id;
    if (id >= 0 && id < ADAPTER_FLAT_LOOKUP_MAX_ID && (id | 0) === id) {
      ensureAdapterSlotCapacity(slot, id);
      slot.genTable[id] = gen;
      slot.kindCodeTable[id] = encodeEnemyArchetypeCode(asher.archetype, asher.isBoss);
      slot.xTable[id] = asher.x;
      slot.yTable[id] = asher.y;
      slot.rTable[id] = asher.radius;
    } else {
      slot.overflowUsed = true;
      slot.overflowKinds.set(id, mapEnemyArchetype(asher.archetype, asher.isBoss));
      let anchorSlot = pool[overflowAnchorCursor];
      if (anchorSlot === undefined) {
        anchorSlot = { x: 0, y: 0, radius: 0 };
        pool.push(anchorSlot);
      }
      anchorSlot.x = asher.x;
      anchorSlot.y = asher.y;
      anchorSlot.radius = asher.radius;
      slot.overflowAnchors.set(id, anchorSlot);
      overflowAnchorCursor += 1;
    }
  }
}

function clearAdapterContextSlot(slot: AdapterContextSlot): void {
  slot.populated = false;
  slot.gen = 0;
  slot.genTable.fill(0);
  if (slot.overflowUsed) {
    slot.overflowKinds.clear();
    slot.overflowAnchors.clear();
    slot.overflowUsed = false;
  }
}

interface AdapterKillFallback {
  active: boolean;
  gen: number;
  genTable: Int32Array;
  xTable: Float64Array;
  yTable: Float64Array;
  rTable: Float64Array;
  overflowUsed: boolean;
  readonly overflowAnchors: Map<number, MutableSimEnemyAnchor>;
  readonly overflowAnchorPool: MutableSimEnemyAnchor[];
}

function createAdapterKillFallback(): AdapterKillFallback {
  return {
    active: false,
    gen: 0,
    genTable: new Int32Array(ADAPTER_FLAT_INITIAL_CAP),
    xTable: new Float64Array(ADAPTER_FLAT_INITIAL_CAP),
    yTable: new Float64Array(ADAPTER_FLAT_INITIAL_CAP),
    rTable: new Float64Array(ADAPTER_FLAT_INITIAL_CAP),
    overflowUsed: false,
    overflowAnchors: new Map<number, MutableSimEnemyAnchor>(),
    overflowAnchorPool: [],
  };
}

function ensureKillFallbackCapacity(fb: AdapterKillFallback, id: number): void {
  if (id < fb.genTable.length) {
    return;
  }
  let nextCap = fb.genTable.length;
  while (nextCap <= id) {
    nextCap *= 2;
  }
  if (nextCap > ADAPTER_FLAT_LOOKUP_MAX_ID) {
    nextCap = ADAPTER_FLAT_LOOKUP_MAX_ID;
  }
  const nextGen = new Int32Array(nextCap);
  nextGen.set(fb.genTable);
  fb.genTable = nextGen;

  const nextX = new Float64Array(nextCap);
  nextX.set(fb.xTable);
  fb.xTable = nextX;

  const nextY = new Float64Array(nextCap);
  nextY.set(fb.yTable);
  fb.yTable = nextY;

  const nextR = new Float64Array(nextCap);
  nextR.set(fb.rTable);
  fb.rTable = nextR;
}

function populateAdapterKillFallback(fb: AdapterKillFallback, simEvents: readonly SimEvent[]): void {
  fb.active = false;
  if (fb.overflowUsed) {
    fb.overflowAnchors.clear();
    fb.overflowUsed = false;
  }
  let stamped = false;
  let gen = fb.gen;
  let overflowCursor = 0;

  for (let i = 0; i < simEvents.length; i += 1) {
    const ev = simEvents[i]!;
    if (ev.type !== 'kill') {
      continue;
    }
    if (!stamped) {
      gen = (fb.gen + 1) | 0;
      if (gen <= 0) {
        fb.genTable.fill(0);
        gen = 1;
      }
      fb.gen = gen;
      fb.active = true;
      stamped = true;
    }
    const id = ev.targetId;
    if (id >= 0 && id < ADAPTER_FLAT_LOOKUP_MAX_ID && (id | 0) === id) {
      ensureKillFallbackCapacity(fb, id);
      if (fb.genTable[id] !== gen) {
        fb.genTable[id] = gen;
        fb.xTable[id] = ev.x;
        fb.yTable[id] = ev.y;
        fb.rTable[id] = ev.radius;
      }
    } else if (!fb.overflowAnchors.has(id)) {
      fb.overflowUsed = true;
      let anchorSlot = fb.overflowAnchorPool[overflowCursor];
      if (anchorSlot === undefined) {
        anchorSlot = { x: 0, y: 0, radius: 0 };
        fb.overflowAnchorPool.push(anchorSlot);
      }
      anchorSlot.x = ev.x;
      anchorSlot.y = ev.y;
      anchorSlot.radius = ev.radius;
      fb.overflowAnchors.set(id, anchorSlot);
      overflowCursor += 1;
    }
  }
}

function lookupAdapterSlotKind(
  slot: AdapterContextSlot | null,
  id: number,
): EnemyArchetype | undefined {
  if (slot === null || !slot.populated) {
    return undefined;
  }
  if (id >= 0 && id < slot.genTable.length && (id | 0) === id) {
    if (slot.genTable[id] === slot.gen) {
      return ARCHETYPE_BY_CODE[slot.kindCodeTable[id]!];
    }
    return undefined;
  }
  return slot.overflowUsed ? slot.overflowKinds.get(id) : undefined;
}

function lookupAdapterSlotAnchor(
  slot: AdapterContextSlot | null,
  id: number,
  out: MutableSimEnemyAnchor,
): SimEnemyAnchor | undefined {
  if (slot === null || !slot.populated) {
    return undefined;
  }
  if (id >= 0 && id < slot.genTable.length && (id | 0) === id) {
    if (slot.genTable[id] === slot.gen) {
      out.x = slot.xTable[id]!;
      out.y = slot.yTable[id]!;
      out.radius = slot.rTable[id]!;
      return out;
    }
    return undefined;
  }
  return slot.overflowUsed ? slot.overflowAnchors.get(id) : undefined;
}

function lookupAdapterKillFallbackAnchor(
  fb: AdapterKillFallback,
  id: number,
  out: MutableSimEnemyAnchor,
): SimEnemyAnchor | undefined {
  if (!fb.active) {
    return undefined;
  }
  if (id >= 0 && id < fb.genTable.length && (id | 0) === id) {
    if (fb.genTable[id] === fb.gen) {
      out.x = fb.xTable[id]!;
      out.y = fb.yTable[id]!;
      out.radius = fb.rTable[id]!;
      return out;
    }
    return undefined;
  }
  return fb.overflowUsed ? fb.overflowAnchors.get(id) : undefined;
}

export interface RenderAsherSnapshot extends RenderEnemySnapshot {
  readonly telegraphDamageTaken?: number;
  readonly chargeInterruptThresholdRatio?: number;
  readonly chargeInterruptStaggerTicks?: number;
  readonly activeRuleOverride?: TidebringerRuleOverride | null;
  readonly imminentLawTelegraph?: AshencrownLawTelegraphState | null;
  readonly deathTier?: TidebringerDeathTier;
}

export interface SimRenderWorldSnapshot extends RenderWorldSnapshot {
  readonly enemies: readonly RenderAsherSnapshot[];
}

interface MutableRenderAsherSnapshot {
  id: string;
  kind: EnemyArchetype;
  species: string | undefined;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  isBoss: boolean;
  hardness: number;
  formIndex: number | undefined;
  telegraphKind: 'heat_flare' | 'lunge_surge' | 'ranged_barrage' | null | undefined;
  telegraphProgress: number | undefined;
  telegraphDamageTaken: number | undefined;
  chargeInterruptThresholdRatio: number | undefined;
  chargeInterruptStaggerTicks: number | undefined;
  surgeActive: boolean | undefined;
  escortAuraRadius: number | undefined;
  bulwarkAuraRadius: number | undefined;
  enraged: boolean | undefined;
  chargeRatio: number | undefined;
  stopRange: number | undefined;
  stunTicksLeft: number | undefined;
  selfDestructOnAttack: boolean | undefined;
  shieldBlocksPierce: boolean | undefined;
  phaseTransitionActive: boolean | undefined;
  entranceActive: boolean | undefined;
  summonerBossId: string | undefined;
  shieldTetherActive: boolean | undefined;
  shieldTetherCount: number | undefined;
  activeRuleOverride: TidebringerRuleOverride | null | undefined;
  imminentLawTelegraph: AshencrownLawTelegraphState | null | undefined;
  deathTier: TidebringerDeathTier | undefined;
  eliteAffix: AshlingEliteAffixId | undefined;
}

interface MutableRenderProjectileSnapshot {
  id: string;
  weaponId: WeaponKind;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  radius: number;
  piercedCount: number;
  isCrit: boolean;
  inRedline: boolean | undefined;
}

interface MutableRenderRoadBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
  orientation: 'vertical' | 'horizontal';
}

interface MutableRenderTurretSnapshot {
  x: number;
  y: number;
  aimAngle: number;
  hp: number;
  maxHp: number;
  heat: number;
  maxHeat: number;
  overheated: boolean;
  weaponId: WeaponKind;
  throttleTier: RenderThrottleTier;
  throttleLabel: string;
  inRedlineZone: boolean;
  redlineMinRatio: number;
  redlineMaxRatio: number;
  redlineDamageBonus: number;
}

interface MutableSimRenderWorldSnapshot {
  tick: number;
  elapsedMs: number;
  width: number;
  height: number;
  defenseLineY: number;
  road: MutableRenderRoadBounds;
  phase: BattlePhase;
  tide: number;
  totalTides: number;
  tideProgress: number;
  kills: number;
  turret: MutableRenderTurretSnapshot;
  enemies: readonly RenderAsherSnapshot[];
  projectiles: readonly RenderProjectileSnapshot[];
  bossWarningActive: boolean;
  bossWarningProgress: number;
  bossWarningName: string;
  bossCorridorCenterX: number;
  bossCorridorHalfWidth: number;
}

function createEnemySnapshotSlot(): MutableRenderAsherSnapshot {
  return {
    id: '',
    kind: 'crawler',
    species: undefined,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    radius: 0,
    hp: 0,
    maxHp: 0,
    shield: 0,
    maxShield: 0,
    isBoss: false,
    hardness: 0,
    formIndex: undefined,
    telegraphKind: undefined,
    telegraphProgress: undefined,
    telegraphDamageTaken: undefined,
    chargeInterruptThresholdRatio: undefined,
    chargeInterruptStaggerTicks: undefined,
    surgeActive: undefined,
    escortAuraRadius: undefined,
    bulwarkAuraRadius: undefined,
    enraged: undefined,
    chargeRatio: undefined,
    stopRange: undefined,
    stunTicksLeft: undefined,
    selfDestructOnAttack: undefined,
    shieldBlocksPierce: undefined,
    phaseTransitionActive: undefined,
    entranceActive: undefined,
    summonerBossId: undefined,
    shieldTetherActive: undefined,
    shieldTetherCount: undefined,
    activeRuleOverride: undefined,
    imminentLawTelegraph: undefined,
    deathTier: undefined,
    eliteAffix: undefined,
  };
}

function sanitizeEliteAffix(
  affix: AshlingEliteAffixId | undefined,
): AshlingEliteAffixId | undefined {
  if (
    affix === 'surge' ||
    affix === 'bastion' ||
    affix === 'fission' ||
    affix === 'scorch-wake'
  ) {
    return affix;
  }
  return undefined;
}

function createProjectileSnapshotSlot(): MutableRenderProjectileSnapshot {
  return {
    id: '',
    weaponId: 'autocannon',
    x: 0,
    y: 0,
    prevX: 0,
    prevY: 0,
    radius: 0,
    piercedCount: 0,
    isCrit: false,
    inRedline: undefined,
  };
}

// [R63-D5][R66-D1] Fixed-size 4-way set-associative numeric ID string cache (1024 sets x 4 ways = 4096 slots;
// replaces index-keyed ENEMY_SLOT_LAST_NUMERIC_IDS / PROJECTILE_SLOT_LAST_NUMERIC_IDS and eliminates
// Stress-200 mod-1024 thrashing between live enemy IDs and projectile IDs).
const ID_STR_CACHE_SETS = 1024;
const ID_STR_CACHE_SET_MASK = ID_STR_CACHE_SETS - 1;
const ID_STR_CACHE_WAYS = 4;
const ID_STR_CACHE_KEYS = new Int32Array(ID_STR_CACHE_SETS * ID_STR_CACHE_WAYS).fill(-1);
const ID_STR_CACHE_VALS: string[] = new Array<string>(ID_STR_CACHE_SETS * ID_STR_CACHE_WAYS).fill('');
const ID_STR_CACHE_NEXT_WAY = new Uint8Array(ID_STR_CACHE_SETS);

function resolveCachedNumericIdString(id: number): string {
  if ((id | 0) === id && id >= 0) {
    const setIdx = id & ID_STR_CACHE_SET_MASK;
    const base = setIdx << 2;
    if (ID_STR_CACHE_KEYS[base] === id) return ID_STR_CACHE_VALS[base]!;
    if (ID_STR_CACHE_KEYS[base + 1] === id) return ID_STR_CACHE_VALS[base + 1]!;
    if (ID_STR_CACHE_KEYS[base + 2] === id) return ID_STR_CACHE_VALS[base + 2]!;
    if (ID_STR_CACHE_KEYS[base + 3] === id) return ID_STR_CACHE_VALS[base + 3]!;
    const way = ID_STR_CACHE_NEXT_WAY[setIdx]!;
    ID_STR_CACHE_NEXT_WAY[setIdx] = (way + 1) & 3;
    const slotIdx = base + way;
    const str = String(id);
    ID_STR_CACHE_KEYS[slotIdx] = id;
    ID_STR_CACHE_VALS[slotIdx] = str;
    return str;
  }
  return String(id);
}

const ENEMY_SNAPSHOT_POOL: MutableRenderAsherSnapshot[] = [];
const ENEMY_SNAPSHOT_VIEW: MutableRenderAsherSnapshot[] = [];
const LAW_TELEGRAPH_POOL: AshencrownLawTelegraphState[] = [];
const LAW_TELEGRAPH_INPUT_SCRATCH: MutableAshencrownLawTelegraphInput = {
  tidebringerId: undefined,
  formIndex: 1,
  hpRatio: 1,
  bossAlive: false,
  isEntering: false,
  phaseTransitionTicks: 0,
  lawCycleTicksLeft: undefined,
  lawCycleRemainingSec: undefined,
  nextLawKind: null,
};
const PROJECTILE_SNAPSHOT_POOL: MutableRenderProjectileSnapshot[] = [];
const PROJECTILE_SNAPSHOT_VIEW: MutableRenderProjectileSnapshot[] = [];

const SNAPSHOT_ROAD_SCRATCH: MutableRenderRoadBounds = {
  left: 0,
  right: 0,
  top: 0,
  bottom: 0,
  orientation: 'vertical',
};

const SNAPSHOT_TURRET_SCRATCH: MutableRenderTurretSnapshot = {
  x: 0,
  y: 0,
  aimAngle: -Math.PI / 2,
  hp: 0,
  maxHp: 0,
  heat: 0,
  maxHeat: 0,
  overheated: false,
  weaponId: 'autocannon',
  throttleTier: 1,
  throttleLabel: '',
  inRedlineZone: false,
  redlineMinRatio: 0,
  redlineMaxRatio: 0,
  redlineDamageBonus: 0,
};

const SNAPSHOT_WORLD_SCRATCH: MutableSimRenderWorldSnapshot = {
  tick: 0,
  elapsedMs: 0,
  width: 0,
  height: 0,
  defenseLineY: 820,
  road: SNAPSHOT_ROAD_SCRATCH,
  phase: 'combat',
  tide: 1,
  totalTides: 20,
  tideProgress: 0,
  kills: 0,
  turret: SNAPSHOT_TURRET_SCRATCH,
  enemies: ENEMY_SNAPSHOT_VIEW,
  projectiles: PROJECTILE_SNAPSHOT_VIEW,
  bossWarningActive: false,
  bossWarningProgress: 0,
  bossWarningName: '',
  bossCorridorCenterX: 0,
  bossCorridorHalfWidth: BOSS_CORRIDOR_HALF_WIDTH,
};

const ENDLESS_BOSS_ENTRANCE_DELAY_TICKS = 90;

function resolveBossWarningLeadTicks(state: SimState): number {
  const pendingSpawns = state.tideState.pendingSpawns;
  const tideTick = Number.isFinite(state.tideState.tideTick) ? state.tideState.tideTick : 0;

  // Priority 1: earliest strictly upcoming Boss (delta > 0, smallest delta) — aligns with findIncomingBossPendingSpawn
  let hasUpcoming = false;
  let upcomingDelta = Number.POSITIVE_INFINITY;
  let upcomingTidebringerId: string | undefined;
  let upcomingSpawnAtTick = Number.NaN;

  // Priority 2: due-now Boss (delta === 0, first in queue order)
  let hasDueNow = false;
  let dueNowTidebringerId: string | undefined;
  let dueNowSpawnAtTick = Number.NaN;

  // Priority 3: first overdue Boss (delta < 0, first in queue order) — aligns with findNextPendingBoss
  let hasOverdue = false;
  let overdueTidebringerId: string | undefined;
  let overdueSpawnAtTick = Number.NaN;

  // Last-resort pending Boss fallback when every pending Boss has non-finite spawnAtTick
  let hasFirstBoss = false;
  let firstBossTidebringerId: string | undefined;

  for (let i = 0; i < pendingSpawns.length; i += 1) {
    const entry = pendingSpawns[i];
    if (entry === undefined || entry.spec === undefined || entry.spec.isBoss !== true) {
      continue;
    }
    if (!hasFirstBoss) {
      hasFirstBoss = true;
      firstBossTidebringerId = entry.spec.tidebringerId;
    }
    const delta = entry.spawnAtTick - tideTick;
    if (!Number.isFinite(delta)) {
      continue;
    }
    if (delta > 0) {
      if (delta < upcomingDelta) {
        hasUpcoming = true;
        upcomingDelta = delta;
        upcomingTidebringerId = entry.spec.tidebringerId;
        upcomingSpawnAtTick = entry.spawnAtTick;
      }
    } else if (delta === 0) {
      if (!hasDueNow) {
        hasDueNow = true;
        dueNowTidebringerId = entry.spec.tidebringerId;
        dueNowSpawnAtTick = entry.spawnAtTick;
      }
    } else if (!hasOverdue) {
      hasOverdue = true;
      overdueTidebringerId = entry.spec.tidebringerId;
      overdueSpawnAtTick = entry.spawnAtTick;
    }
  }

  let resolvedTidebringerId: string | undefined;
  let chosenSpawnAtTick = Number.NaN;
  if (hasUpcoming) {
    resolvedTidebringerId = upcomingTidebringerId;
    chosenSpawnAtTick = upcomingSpawnAtTick;
  } else if (hasDueNow) {
    resolvedTidebringerId = dueNowTidebringerId;
    chosenSpawnAtTick = dueNowSpawnAtTick;
  } else if (hasOverdue) {
    resolvedTidebringerId = overdueTidebringerId;
    chosenSpawnAtTick = overdueSpawnAtTick;
  } else if (hasFirstBoss) {
    resolvedTidebringerId = firstBossTidebringerId;
  } else {
    const tideNum = state.tide;
    const isValidTide =
      typeof tideNum === 'number' &&
      Number.isFinite(tideNum) &&
      Math.trunc(tideNum) === tideNum &&
      tideNum >= 1;
    const isAuthoredBossTide =
      isValidTide && Object.prototype.hasOwnProperty.call(TIDEBRINGER_BY_TIDE, tideNum);
    if (isAuthoredBossTide) {
      resolvedTidebringerId = TIDEBRINGER_BY_TIDE[tideNum]?.id;
    } else if (isValidTide && tideNum > 20 && tideNum % 5 === 0) {
      const endlessDef = resolveTidebringerForTide(tideNum);
      if (endlessDef !== undefined) {
        resolvedTidebringerId = endlessDef.id;
        chosenSpawnAtTick = ENDLESS_BOSS_ENTRANCE_DELAY_TICKS;
      }
    }
  }

  const rawLeadTicks = getTidebringerWarningLeadTicks(resolvedTidebringerId);
  const safeLeadTicks =
    Number.isFinite(rawLeadTicks) && rawLeadTicks > 0
      ? rawLeadTicks
      : DEFAULT_BOSS_WARNING_LEAD_TICKS;
  if (Number.isFinite(chosenSpawnAtTick) && chosenSpawnAtTick > 0) {
    return Math.min(safeLeadTicks, Math.max(1, chosenSpawnAtTick));
  }
  return safeLeadTicks;
}

export function adaptSimStateToRenderSnapshot(state: SimState): SimRenderWorldSnapshot {
  const asherCount = state.ashers.length;
  const defenseLineY = state.world.defenseLineY;
  while (ENEMY_SNAPSHOT_POOL.length < asherCount) {
    ENEMY_SNAPSHOT_POOL.push(createEnemySnapshotSlot());
  }
  ENEMY_SNAPSHOT_VIEW.length = asherCount;
  let lawTelegraphPoolCursor = 0;

  for (let i = 0; i < asherCount; i += 1) {
    const asher = state.ashers[i]!;
    const slot = ENEMY_SNAPSHOT_POOL[i]!;
    const teleKind = asher.telegraphKind ?? null;
    const teleTotal = asher.telegraphTotalTicks ?? 0;
    const teleLeft = asher.telegraphTicksLeft ?? 0;
    const rawTele =
      teleKind !== null && Number.isFinite(teleTotal) && teleTotal > 0 && Number.isFinite(teleLeft)
        ? 1 - teleLeft / teleTotal
        : 0;
    const telegraphProgress = Number.isFinite(rawTele) ? Math.max(0, Math.min(1, rawTele)) : 0;
    const telegraphDamageTaken = asher.telegraphDamageTaken ?? 0;
    const chargeInterruptThresholdRatio = asher.chargeInterruptThresholdRatio ?? 0;
    const chargeInterruptStaggerTicks = asher.chargeInterruptStaggerTicks ?? 0;
    const surgeActive = (asher.surgeTicksLeft ?? 0) > 0;
    const escortAuraRadius = asher.escortAuraRadius ?? 0;
    const rawBulwarkAura = asher.bulwarkAura;
    const bulwarkAuraRadius =
      rawBulwarkAura !== undefined &&
      Number.isFinite(rawBulwarkAura.radius) &&
      rawBulwarkAura.radius > 0 &&
      Number.isFinite(rawBulwarkAura.damageReduction) &&
      rawBulwarkAura.damageReduction > 0
        ? rawBulwarkAura.radius
        : 0;
    const rawChargeRatio = computeScorchHexerChargeRatio(asher, defenseLineY);
    const phaseTransitionActive = (asher.phaseTransitionTicks ?? 0) > 0;
    const entranceActive = isBossEntering(asher);
    const shieldTetherCount = asher.activeTetherCount ?? 0;
    const shieldTetherActive =
      asher.isBoss &&
      !entranceActive &&
      !phaseTransitionActive &&
      (asher.shieldTetherReduction ?? 0) > 0 &&
      shieldTetherCount > 0;
    const tbDef =
      asher.isBoss &&
      typeof asher.tidebringerId === 'string' &&
      Object.prototype.hasOwnProperty.call(TIDEBRINGER_BY_ID, asher.tidebringerId)
        ? TIDEBRINGER_BY_ID[asher.tidebringerId]
        : undefined;
    const activeRuleOverride =
      tbDef !== undefined && !entranceActive && asher.hp > 0
        ? (tbDef.phases[asher.formIndex - 1]?.ruleOverride ?? null)
        : null;
    let imminentLawTelegraph: AshencrownLawTelegraphState | null = null;
    if (
      activeRuleOverride !== null &&
      asher.tidebringerId !== undefined &&
      asher.maxHp > 0
    ) {
      if (lawTelegraphPoolCursor >= LAW_TELEGRAPH_POOL.length) {
        LAW_TELEGRAPH_POOL.push(createAshencrownLawTelegraphScratch());
      }
      const teleOut = LAW_TELEGRAPH_POOL[lawTelegraphPoolCursor]!;
      LAW_TELEGRAPH_INPUT_SCRATCH.tidebringerId = asher.tidebringerId;
      LAW_TELEGRAPH_INPUT_SCRATCH.formIndex = asher.formIndex;
      LAW_TELEGRAPH_INPUT_SCRATCH.hpRatio = asher.hp / asher.maxHp;
      LAW_TELEGRAPH_INPUT_SCRATCH.bossAlive = asher.hp > 0;
      LAW_TELEGRAPH_INPUT_SCRATCH.isEntering = entranceActive;
      LAW_TELEGRAPH_INPUT_SCRATCH.phaseTransitionTicks = asher.phaseTransitionTicks ?? 0;
      LAW_TELEGRAPH_INPUT_SCRATCH.lawCycleTicksLeft = undefined;
      LAW_TELEGRAPH_INPUT_SCRATCH.lawCycleRemainingSec = undefined;
      LAW_TELEGRAPH_INPUT_SCRATCH.nextLawKind = null;
      fillAshencrownLawTelegraph(teleOut, LAW_TELEGRAPH_INPUT_SCRATCH);
      if (teleOut.active) {
        imminentLawTelegraph = teleOut;
        lawTelegraphPoolCursor += 1;
      }
    }
    const deathTier = tbDef !== undefined ? (tbDef.deathTier ?? 'standard') : undefined;

    slot.id = resolveCachedNumericIdString(asher.id);
    slot.kind = mapEnemyArchetype(asher.archetype, asher.isBoss);
    slot.species = asher.kind;
    slot.x = asher.x;
    slot.y = asher.y;
    slot.vx = asher.vx;
    slot.vy = asher.vy;
    slot.radius = asher.radius;
    slot.hp = asher.hp;
    slot.maxHp = asher.maxHp;
    slot.shield = asher.shield;
    slot.maxShield = asher.maxShield;
    slot.isBoss = asher.isBoss;
    slot.hardness = asher.hardness;
    slot.formIndex = asher.formIndex > 0 ? asher.formIndex : undefined;
    slot.telegraphKind = teleKind !== null || asher.isBoss ? teleKind : undefined;
    slot.telegraphProgress = teleKind !== null || asher.isBoss ? telegraphProgress : undefined;
    slot.telegraphDamageTaken =
      telegraphDamageTaken > 0 || asher.isBoss ? telegraphDamageTaken : undefined;
    slot.chargeInterruptThresholdRatio =
      chargeInterruptThresholdRatio > 0 || asher.isBoss
        ? chargeInterruptThresholdRatio
        : undefined;
    slot.chargeInterruptStaggerTicks =
      chargeInterruptStaggerTicks > 0 || asher.isBoss ? chargeInterruptStaggerTicks : undefined;
    slot.surgeActive = surgeActive || asher.isBoss ? surgeActive : undefined;
    slot.escortAuraRadius = escortAuraRadius > 0 || asher.isBoss ? escortAuraRadius : undefined;
    slot.bulwarkAuraRadius = bulwarkAuraRadius > 0 ? bulwarkAuraRadius : undefined;
    slot.enraged =
      asher.enraged === true
        ? true
        : asher.enraged === false
          ? false
          : asher.kind === 'kiln-ram' &&
              Number.isFinite(asher.hp) &&
              asher.hp > 0 &&
              isKilnRamVisualEnraged(asher)
            ? true
            : undefined;
    slot.chargeRatio = rawChargeRatio > 0 ? rawChargeRatio : undefined;
    slot.stopRange =
      asher.stopRange !== undefined && Number.isFinite(asher.stopRange) && asher.stopRange > 0
        ? asher.stopRange
        : undefined;
    slot.stunTicksLeft =
      asher.stunTicksLeft !== undefined &&
      Number.isFinite(asher.stunTicksLeft) &&
      asher.stunTicksLeft > 0
        ? asher.stunTicksLeft
        : undefined;
    slot.selfDestructOnAttack = asher.selfDestructOnAttack === true ? true : undefined;
    slot.shieldBlocksPierce = asher.shieldBlocksPierce === true ? true : undefined;
    slot.phaseTransitionActive =
      phaseTransitionActive || asher.isBoss ? phaseTransitionActive : undefined;
    slot.entranceActive = entranceActive || asher.isBoss ? entranceActive : undefined;
    slot.summonerBossId =
      asher.summonerBossId !== undefined
        ? resolveCachedNumericIdString(asher.summonerBossId)
        : undefined;
    slot.shieldTetherActive = shieldTetherActive || asher.isBoss ? shieldTetherActive : undefined;
    slot.shieldTetherCount = shieldTetherActive || asher.isBoss ? shieldTetherCount : undefined;
    slot.activeRuleOverride = asher.isBoss ? activeRuleOverride : undefined;
    slot.imminentLawTelegraph = asher.isBoss ? imminentLawTelegraph : undefined;
    slot.deathTier = deathTier;
    slot.eliteAffix =
      !asher.isBoss && asher.archetype !== 'warden' && Number.isFinite(asher.hp) && asher.hp > 0
        ? sanitizeEliteAffix(asher.eliteAffix)
        : undefined;

    ENEMY_SNAPSHOT_VIEW[i] = slot;
  }

  const projCount = state.projectiles.length;
  while (PROJECTILE_SNAPSHOT_POOL.length < projCount) {
    PROJECTILE_SNAPSHOT_POOL.push(createProjectileSnapshotSlot());
  }
  PROJECTILE_SNAPSHOT_VIEW.length = projCount;

  for (let i = 0; i < projCount; i += 1) {
    const proj = state.projectiles[i]!;
    const pSlot = PROJECTILE_SNAPSHOT_POOL[i]!;
    pSlot.id = resolveCachedNumericIdString(proj.id);
    pSlot.weaponId = mapWeaponKind(proj.weaponId);
    pSlot.x = proj.x;
    pSlot.y = proj.y;
    pSlot.prevX = proj.prevX;
    pSlot.prevY = proj.prevY;
    pSlot.radius = proj.radius;
    pSlot.piercedCount = proj.piercedCount;
    pSlot.isCrit = proj.isCrit;
    pSlot.inRedline = proj.inRedline ? true : undefined;
    PROJECTILE_SNAPSHOT_VIEW[i] = pSlot;
  }

  const rawBossWarningTicksLeft = state.tideState.bossWarningTicksLeft;
  const hasFiniteBossWarningTicks = Number.isFinite(rawBossWarningTicksLeft);
  const bossWarningActive =
    state.phase === 'combat' &&
    ((hasFiniteBossWarningTicks && rawBossWarningTicksLeft > 0) ||
      state.tideState.bossWarningName.length > 0);
  let bossWarningProgress = 0;
  if (bossWarningActive && hasFiniteBossWarningTicks) {
    const bossWarningLeadTicks = resolveBossWarningLeadTicks(state);
    if (Number.isFinite(bossWarningLeadTicks) && bossWarningLeadTicks > 0) {
      bossWarningProgress = Math.max(
        0,
        Math.min(1, 1 - rawBossWarningTicksLeft / bossWarningLeadTicks),
      );
    }
  }
  const bossCorridorCenterX = (state.world.roadLeft + state.world.roadRight) * 0.5;

  SNAPSHOT_ROAD_SCRATCH.left = state.world.roadLeft;
  SNAPSHOT_ROAD_SCRATCH.right = state.world.roadRight;
  SNAPSHOT_ROAD_SCRATCH.top = 0;
  SNAPSHOT_ROAD_SCRATCH.bottom = state.world.height;
  SNAPSHOT_ROAD_SCRATCH.orientation = 'vertical';

  SNAPSHOT_TURRET_SCRATCH.x = state.turret.x;
  SNAPSHOT_TURRET_SCRATCH.y = state.turret.y;
  SNAPSHOT_TURRET_SCRATCH.aimAngle = state.turret.aimAngle;
  SNAPSHOT_TURRET_SCRATCH.hp = state.hp;
  SNAPSHOT_TURRET_SCRATCH.maxHp = state.maxHp;
  SNAPSHOT_TURRET_SCRATCH.heat = state.turret.heat;
  SNAPSHOT_TURRET_SCRATCH.maxHeat = state.turret.spec.maxHeat;
  SNAPSHOT_TURRET_SCRATCH.overheated = state.turret.overheated;
  SNAPSHOT_TURRET_SCRATCH.weaponId = mapWeaponKind(state.turret.spec.id);
  SNAPSHOT_TURRET_SCRATCH.throttleTier = state.turret.throttleTier;
  SNAPSHOT_TURRET_SCRATCH.throttleLabel = state.turret.throttleLabel;
  SNAPSHOT_TURRET_SCRATCH.inRedlineZone = state.turret.inRedlineZone;
  SNAPSHOT_TURRET_SCRATCH.redlineMinRatio = state.turret.redlineMinRatio;
  SNAPSHOT_TURRET_SCRATCH.redlineMaxRatio = state.turret.redlineMaxRatio;
  SNAPSHOT_TURRET_SCRATCH.redlineDamageBonus = state.turret.redlineDamageBonus;

  SNAPSHOT_WORLD_SCRATCH.tick = state.tick;
  SNAPSHOT_WORLD_SCRATCH.elapsedMs = state.elapsedMs;
  SNAPSHOT_WORLD_SCRATCH.width = state.world.width;
  SNAPSHOT_WORLD_SCRATCH.height = state.world.height;
  SNAPSHOT_WORLD_SCRATCH.defenseLineY = defenseLineY;
  SNAPSHOT_WORLD_SCRATCH.phase = mapBattlePhase(state.phase);
  SNAPSHOT_WORLD_SCRATCH.tide = state.tide;
  SNAPSHOT_WORLD_SCRATCH.totalTides = state.totalTides;
  SNAPSHOT_WORLD_SCRATCH.tideProgress = state.tideProgress;
  SNAPSHOT_WORLD_SCRATCH.kills = state.kills;
  SNAPSHOT_WORLD_SCRATCH.bossWarningActive = bossWarningActive;
  SNAPSHOT_WORLD_SCRATCH.bossWarningProgress = bossWarningProgress;
  SNAPSHOT_WORLD_SCRATCH.bossWarningName = bossWarningActive
    ? state.tideState.bossWarningName
    : '';
  SNAPSHOT_WORLD_SCRATCH.bossCorridorCenterX = bossCorridorCenterX;
  SNAPSHOT_WORLD_SCRATCH.bossCorridorHalfWidth = BOSS_CORRIDOR_HALF_WIDTH;

  return SNAPSHOT_WORLD_SCRATCH;
}

interface MutableRenderFirePlainEvent {
  readonly type: 'fire';
  weaponId: WeaponKind;
  x: number;
  y: number;
  angle: number;
}

interface MutableRenderFireRedlineEvent {
  readonly type: 'fire';
  weaponId: WeaponKind;
  x: number;
  y: number;
  angle: number;
  readonly inRedline: true;
}

interface MutableRenderHitPlainEvent {
  readonly type: 'hit';
  targetId: string;
  x: number;
  y: number;
  damage: number;
  isCrit: boolean;
  shieldDamage: number;
  hpDamage: number;
  armorMitigated: boolean;
  hardness: number;
  piercedCount: number;
  angle: number;
}

interface MutableRenderHitAnchoredEvent {
  readonly type: 'hit';
  targetId: string;
  x: number;
  y: number;
  damage: number;
  isCrit: boolean;
  shieldDamage: number;
  hpDamage: number;
  armorMitigated: boolean;
  hardness: number;
  piercedCount: number;
  angle: number;
  entityX: number;
  entityY: number;
  entityRadius: number;
}

interface MutableRenderKillEvent {
  readonly type: 'kill';
  targetId: string;
  kind: EnemyArchetype;
  x: number;
  y: number;
  radius: number;
  angle: number;
  overkillDamage: number;
  isBoss: boolean;
  isSplit: boolean;
}

interface MutableRenderOverheatEvent {
  readonly type: 'overheat';
  x: number;
  y: number;
  heat: number;
  maxHeat: number;
}

interface MutableRenderThrottleChangeEvent {
  readonly type: 'throttle_change';
  tier: RenderThrottleTier;
  prevTier: RenderThrottleTier;
}

interface MutableRenderTurretHitEvent {
  readonly type: 'turret_hit';
  x: number;
  y: number;
  damage: number;
  angle: number;
  hpRemaining: number;
}

interface MutableRenderTideStartEvent {
  readonly type: 'tide_start';
  tide: number;
  totalTides: number;
}

interface MutableRenderTideClearEvent {
  readonly type: 'tide_clear';
  tide: number;
  totalTides: number;
}

interface MutableRenderBossWarningEvent {
  readonly type: 'boss_warning';
  tide: number;
  name: string;
  leadTicks: number;
  corridorCenterX: number;
  corridorHalfWidth: number;
}

interface MutableRenderBossSpawnEvent {
  readonly type: 'boss_spawn';
  targetId: string;
  x: number;
  y: number;
  tide: number;
}

interface MutableRenderBossPhaseChangeEvent {
  readonly type: 'boss_phase_change';
  targetId: string;
  kind: string;
  name: string;
  fromForm: number;
  toForm: number;
  phaseName: string;
  shieldGranted: number;
}

interface MutableRenderBossAbilityPlainEvent {
  readonly type: 'boss_ability';
  targetId: string;
  kind: string;
  abilityKind: BossAbilityKind;
  phase: BossAbilityPhase;
  x: number;
  y: number;
  value: number;
}

interface MutableRenderBossAbilityBackfireEvent {
  readonly type: 'boss_ability';
  targetId: string;
  kind: string;
  abilityKind: BossAbilityKind;
  phase: BossAbilityPhase;
  x: number;
  y: number;
  value: number;
  backfireShieldDamage: number;
}

interface MutableRenderBossAbilityCounterplayEvent {
  readonly type: 'boss_ability';
  targetId: string;
  kind: string;
  abilityKind: BossAbilityKind;
  phase: BossAbilityPhase;
  x: number;
  y: number;
  value: number;
  counterplayBreak: boolean;
}

interface MutableRenderBossAbilityBothEvent {
  readonly type: 'boss_ability';
  targetId: string;
  kind: string;
  abilityKind: BossAbilityKind;
  phase: BossAbilityPhase;
  x: number;
  y: number;
  value: number;
  backfireShieldDamage: number;
  counterplayBreak: boolean;
}

interface AdapterRenderEventPool {
  readonly out: RenderSimEvent[];
  readonly firePlain: MutableRenderFirePlainEvent[];
  firePlainCount: number;
  readonly fireRedline: MutableRenderFireRedlineEvent[];
  fireRedlineCount: number;
  readonly hitPlain: MutableRenderHitPlainEvent[];
  hitPlainCount: number;
  readonly hitAnchored: MutableRenderHitAnchoredEvent[];
  hitAnchoredCount: number;
  readonly kill: MutableRenderKillEvent[];
  killCount: number;
  readonly overheat: MutableRenderOverheatEvent[];
  overheatCount: number;
  readonly throttleChange: MutableRenderThrottleChangeEvent[];
  throttleChangeCount: number;
  readonly turretHit: MutableRenderTurretHitEvent[];
  turretHitCount: number;
  readonly tideStart: MutableRenderTideStartEvent[];
  tideStartCount: number;
  readonly tideClear: MutableRenderTideClearEvent[];
  tideClearCount: number;
  readonly bossWarning: MutableRenderBossWarningEvent[];
  bossWarningCount: number;
  readonly bossSpawn: MutableRenderBossSpawnEvent[];
  bossSpawnCount: number;
  readonly bossPhaseChange: MutableRenderBossPhaseChangeEvent[];
  bossPhaseChangeCount: number;
  readonly bossAbilityPlain: MutableRenderBossAbilityPlainEvent[];
  bossAbilityPlainCount: number;
  readonly bossAbilityBackfire: MutableRenderBossAbilityBackfireEvent[];
  bossAbilityBackfireCount: number;
  readonly bossAbilityCounterplay: MutableRenderBossAbilityCounterplayEvent[];
  bossAbilityCounterplayCount: number;
  readonly bossAbilityBoth: MutableRenderBossAbilityBothEvent[];
  bossAbilityBothCount: number;
}

function createAdapterRenderEventPool(): AdapterRenderEventPool {
  return {
    out: [],
    firePlain: [],
    firePlainCount: 0,
    fireRedline: [],
    fireRedlineCount: 0,
    hitPlain: [],
    hitPlainCount: 0,
    hitAnchored: [],
    hitAnchoredCount: 0,
    kill: [],
    killCount: 0,
    overheat: [],
    overheatCount: 0,
    throttleChange: [],
    throttleChangeCount: 0,
    turretHit: [],
    turretHitCount: 0,
    tideStart: [],
    tideStartCount: 0,
    tideClear: [],
    tideClearCount: 0,
    bossWarning: [],
    bossWarningCount: 0,
    bossSpawn: [],
    bossSpawnCount: 0,
    bossPhaseChange: [],
    bossPhaseChangeCount: 0,
    bossAbilityPlain: [],
    bossAbilityPlainCount: 0,
    bossAbilityBackfire: [],
    bossAbilityBackfireCount: 0,
    bossAbilityCounterplay: [],
    bossAbilityCounterplayCount: 0,
    bossAbilityBoth: [],
    bossAbilityBothCount: 0,
  };
}

const ADAPTER_EVENT_POOL_HIGH_FREQ_CAP = 32;
const ADAPTER_EVENT_POOL_LOW_FREQ_CAP = 8;

function resetAdapterRenderEventPoolCursors(pool: AdapterRenderEventPool): void {
  pool.firePlainCount = 0;
  pool.fireRedlineCount = 0;
  pool.hitPlainCount = 0;
  pool.hitAnchoredCount = 0;
  pool.killCount = 0;
  pool.overheatCount = 0;
  pool.throttleChangeCount = 0;
  pool.turretHitCount = 0;
  pool.tideStartCount = 0;
  pool.tideClearCount = 0;
  pool.bossWarningCount = 0;
  pool.bossSpawnCount = 0;
  pool.bossPhaseChangeCount = 0;
  pool.bossAbilityPlainCount = 0;
  pool.bossAbilityBackfireCount = 0;
  pool.bossAbilityCounterplayCount = 0;
  pool.bossAbilityBothCount = 0;
}

function resetAndTrimAdapterRenderEventPool(pool: AdapterRenderEventPool): void {
  resetAdapterRenderEventPoolCursors(pool);
  pool.out.length = 0;

  if (pool.firePlain.length > ADAPTER_EVENT_POOL_HIGH_FREQ_CAP) {
    pool.firePlain.length = ADAPTER_EVENT_POOL_HIGH_FREQ_CAP;
  }
  if (pool.fireRedline.length > ADAPTER_EVENT_POOL_HIGH_FREQ_CAP) {
    pool.fireRedline.length = ADAPTER_EVENT_POOL_HIGH_FREQ_CAP;
  }
  if (pool.hitPlain.length > ADAPTER_EVENT_POOL_HIGH_FREQ_CAP) {
    pool.hitPlain.length = ADAPTER_EVENT_POOL_HIGH_FREQ_CAP;
  }
  for (let i = 0; i < pool.hitPlain.length; i += 1) {
    pool.hitPlain[i]!.targetId = '';
  }
  if (pool.hitAnchored.length > ADAPTER_EVENT_POOL_HIGH_FREQ_CAP) {
    pool.hitAnchored.length = ADAPTER_EVENT_POOL_HIGH_FREQ_CAP;
  }
  for (let i = 0; i < pool.hitAnchored.length; i += 1) {
    pool.hitAnchored[i]!.targetId = '';
  }
  if (pool.kill.length > ADAPTER_EVENT_POOL_HIGH_FREQ_CAP) {
    pool.kill.length = ADAPTER_EVENT_POOL_HIGH_FREQ_CAP;
  }
  for (let i = 0; i < pool.kill.length; i += 1) {
    pool.kill[i]!.targetId = '';
  }
  if (pool.overheat.length > ADAPTER_EVENT_POOL_LOW_FREQ_CAP) {
    pool.overheat.length = ADAPTER_EVENT_POOL_LOW_FREQ_CAP;
  }
  if (pool.throttleChange.length > ADAPTER_EVENT_POOL_LOW_FREQ_CAP) {
    pool.throttleChange.length = ADAPTER_EVENT_POOL_LOW_FREQ_CAP;
  }
  if (pool.turretHit.length > ADAPTER_EVENT_POOL_LOW_FREQ_CAP) {
    pool.turretHit.length = ADAPTER_EVENT_POOL_LOW_FREQ_CAP;
  }
  if (pool.tideStart.length > ADAPTER_EVENT_POOL_LOW_FREQ_CAP) {
    pool.tideStart.length = ADAPTER_EVENT_POOL_LOW_FREQ_CAP;
  }
  if (pool.tideClear.length > ADAPTER_EVENT_POOL_LOW_FREQ_CAP) {
    pool.tideClear.length = ADAPTER_EVENT_POOL_LOW_FREQ_CAP;
  }
  if (pool.bossWarning.length > ADAPTER_EVENT_POOL_LOW_FREQ_CAP) {
    pool.bossWarning.length = ADAPTER_EVENT_POOL_LOW_FREQ_CAP;
  }
  for (let i = 0; i < pool.bossWarning.length; i += 1) {
    pool.bossWarning[i]!.name = '';
  }
  if (pool.bossSpawn.length > ADAPTER_EVENT_POOL_LOW_FREQ_CAP) {
    pool.bossSpawn.length = ADAPTER_EVENT_POOL_LOW_FREQ_CAP;
  }
  for (let i = 0; i < pool.bossSpawn.length; i += 1) {
    pool.bossSpawn[i]!.targetId = '';
  }
  if (pool.bossPhaseChange.length > ADAPTER_EVENT_POOL_LOW_FREQ_CAP) {
    pool.bossPhaseChange.length = ADAPTER_EVENT_POOL_LOW_FREQ_CAP;
  }
  for (let i = 0; i < pool.bossPhaseChange.length; i += 1) {
    const slot = pool.bossPhaseChange[i]!;
    slot.targetId = '';
    slot.kind = '';
    slot.name = '';
    slot.phaseName = '';
  }
  if (pool.bossAbilityPlain.length > ADAPTER_EVENT_POOL_LOW_FREQ_CAP) {
    pool.bossAbilityPlain.length = ADAPTER_EVENT_POOL_LOW_FREQ_CAP;
  }
  for (let i = 0; i < pool.bossAbilityPlain.length; i += 1) {
    const slot = pool.bossAbilityPlain[i]!;
    slot.targetId = '';
    slot.kind = '';
  }
  if (pool.bossAbilityBackfire.length > ADAPTER_EVENT_POOL_LOW_FREQ_CAP) {
    pool.bossAbilityBackfire.length = ADAPTER_EVENT_POOL_LOW_FREQ_CAP;
  }
  for (let i = 0; i < pool.bossAbilityBackfire.length; i += 1) {
    const slot = pool.bossAbilityBackfire[i]!;
    slot.targetId = '';
    slot.kind = '';
  }
  if (pool.bossAbilityCounterplay.length > ADAPTER_EVENT_POOL_LOW_FREQ_CAP) {
    pool.bossAbilityCounterplay.length = ADAPTER_EVENT_POOL_LOW_FREQ_CAP;
  }
  for (let i = 0; i < pool.bossAbilityCounterplay.length; i += 1) {
    const slot = pool.bossAbilityCounterplay[i]!;
    slot.targetId = '';
    slot.kind = '';
  }
  if (pool.bossAbilityBoth.length > ADAPTER_EVENT_POOL_LOW_FREQ_CAP) {
    pool.bossAbilityBoth.length = ADAPTER_EVENT_POOL_LOW_FREQ_CAP;
  }
  for (let i = 0; i < pool.bossAbilityBoth.length; i += 1) {
    const slot = pool.bossAbilityBoth[i]!;
    slot.targetId = '';
    slot.kind = '';
  }
}

function acquireFirePlainSlot(pool: AdapterRenderEventPool): MutableRenderFirePlainEvent {
  const idx = pool.firePlainCount;
  pool.firePlainCount = idx + 1;
  let slot = pool.firePlain[idx];
  if (slot === undefined) {
    slot = { type: 'fire', weaponId: 'autocannon', x: 0, y: 0, angle: 0 };
    pool.firePlain.push(slot);
  }
  return slot;
}

function acquireFireRedlineSlot(pool: AdapterRenderEventPool): MutableRenderFireRedlineEvent {
  const idx = pool.fireRedlineCount;
  pool.fireRedlineCount = idx + 1;
  let slot = pool.fireRedline[idx];
  if (slot === undefined) {
    slot = { type: 'fire', weaponId: 'autocannon', x: 0, y: 0, angle: 0, inRedline: true };
    pool.fireRedline.push(slot);
  }
  return slot;
}

function acquireHitPlainSlot(pool: AdapterRenderEventPool): MutableRenderHitPlainEvent {
  const idx = pool.hitPlainCount;
  pool.hitPlainCount = idx + 1;
  let slot = pool.hitPlain[idx];
  if (slot === undefined) {
    slot = {
      type: 'hit',
      targetId: '',
      x: 0,
      y: 0,
      damage: 0,
      isCrit: false,
      shieldDamage: 0,
      hpDamage: 0,
      armorMitigated: false,
      hardness: 0,
      piercedCount: 0,
      angle: 0,
    };
    pool.hitPlain.push(slot);
  }
  return slot;
}

function acquireHitAnchoredSlot(pool: AdapterRenderEventPool): MutableRenderHitAnchoredEvent {
  const idx = pool.hitAnchoredCount;
  pool.hitAnchoredCount = idx + 1;
  let slot = pool.hitAnchored[idx];
  if (slot === undefined) {
    slot = {
      type: 'hit',
      targetId: '',
      x: 0,
      y: 0,
      damage: 0,
      isCrit: false,
      shieldDamage: 0,
      hpDamage: 0,
      armorMitigated: false,
      hardness: 0,
      piercedCount: 0,
      angle: 0,
      entityX: 0,
      entityY: 0,
      entityRadius: 0,
    };
    pool.hitAnchored.push(slot);
  }
  return slot;
}

function acquireKillSlot(pool: AdapterRenderEventPool): MutableRenderKillEvent {
  const idx = pool.killCount;
  pool.killCount = idx + 1;
  let slot = pool.kill[idx];
  if (slot === undefined) {
    slot = {
      type: 'kill',
      targetId: '',
      kind: 'crawler',
      x: 0,
      y: 0,
      radius: 0,
      angle: 0,
      overkillDamage: 0,
      isBoss: false,
      isSplit: false,
    };
    pool.kill.push(slot);
  }
  return slot;
}

function acquireOverheatSlot(pool: AdapterRenderEventPool): MutableRenderOverheatEvent {
  const idx = pool.overheatCount;
  pool.overheatCount = idx + 1;
  let slot = pool.overheat[idx];
  if (slot === undefined) {
    slot = { type: 'overheat', x: 0, y: 0, heat: 0, maxHeat: 100 };
    pool.overheat.push(slot);
  }
  return slot;
}

function acquireThrottleChangeSlot(
  pool: AdapterRenderEventPool,
): MutableRenderThrottleChangeEvent {
  const idx = pool.throttleChangeCount;
  pool.throttleChangeCount = idx + 1;
  let slot = pool.throttleChange[idx];
  if (slot === undefined) {
    slot = { type: 'throttle_change', tier: 1, prevTier: 1 };
    pool.throttleChange.push(slot);
  }
  return slot;
}

function acquireTurretHitSlot(pool: AdapterRenderEventPool): MutableRenderTurretHitEvent {
  const idx = pool.turretHitCount;
  pool.turretHitCount = idx + 1;
  let slot = pool.turretHit[idx];
  if (slot === undefined) {
    slot = { type: 'turret_hit', x: 0, y: 0, damage: 0, angle: 0, hpRemaining: 0 };
    pool.turretHit.push(slot);
  }
  return slot;
}

function acquireTideStartSlot(pool: AdapterRenderEventPool): MutableRenderTideStartEvent {
  const idx = pool.tideStartCount;
  pool.tideStartCount = idx + 1;
  let slot = pool.tideStart[idx];
  if (slot === undefined) {
    slot = { type: 'tide_start', tide: 1, totalTides: 20 };
    pool.tideStart.push(slot);
  }
  return slot;
}

function acquireTideClearSlot(pool: AdapterRenderEventPool): MutableRenderTideClearEvent {
  const idx = pool.tideClearCount;
  pool.tideClearCount = idx + 1;
  let slot = pool.tideClear[idx];
  if (slot === undefined) {
    slot = { type: 'tide_clear', tide: 1, totalTides: 20 };
    pool.tideClear.push(slot);
  }
  return slot;
}

function acquireBossWarningSlot(pool: AdapterRenderEventPool): MutableRenderBossWarningEvent {
  const idx = pool.bossWarningCount;
  pool.bossWarningCount = idx + 1;
  let slot = pool.bossWarning[idx];
  if (slot === undefined) {
    slot = {
      type: 'boss_warning',
      tide: 5,
      name: '',
      leadTicks: 0,
      corridorCenterX: 0,
      corridorHalfWidth: 0,
    };
    pool.bossWarning.push(slot);
  }
  return slot;
}

function acquireBossSpawnSlot(pool: AdapterRenderEventPool): MutableRenderBossSpawnEvent {
  const idx = pool.bossSpawnCount;
  pool.bossSpawnCount = idx + 1;
  let slot = pool.bossSpawn[idx];
  if (slot === undefined) {
    slot = { type: 'boss_spawn', targetId: '', x: 0, y: 0, tide: 5 };
    pool.bossSpawn.push(slot);
  }
  return slot;
}

function acquireBossPhaseChangeSlot(
  pool: AdapterRenderEventPool,
): MutableRenderBossPhaseChangeEvent {
  const idx = pool.bossPhaseChangeCount;
  pool.bossPhaseChangeCount = idx + 1;
  let slot = pool.bossPhaseChange[idx];
  if (slot === undefined) {
    slot = {
      type: 'boss_phase_change',
      targetId: '',
      kind: '',
      name: '',
      fromForm: 1,
      toForm: 2,
      phaseName: '',
      shieldGranted: 0,
    };
    pool.bossPhaseChange.push(slot);
  }
  return slot;
}

function acquireBossAbilityPlainSlot(
  pool: AdapterRenderEventPool,
): MutableRenderBossAbilityPlainEvent {
  const idx = pool.bossAbilityPlainCount;
  pool.bossAbilityPlainCount = idx + 1;
  let slot = pool.bossAbilityPlain[idx];
  if (slot === undefined) {
    slot = {
      type: 'boss_ability',
      targetId: '',
      kind: '',
      abilityKind: 'heat_flare',
      phase: 'trigger',
      x: 0,
      y: 0,
      value: 0,
    };
    pool.bossAbilityPlain.push(slot);
  }
  return slot;
}

function acquireBossAbilityBackfireSlot(
  pool: AdapterRenderEventPool,
): MutableRenderBossAbilityBackfireEvent {
  const idx = pool.bossAbilityBackfireCount;
  pool.bossAbilityBackfireCount = idx + 1;
  let slot = pool.bossAbilityBackfire[idx];
  if (slot === undefined) {
    slot = {
      type: 'boss_ability',
      targetId: '',
      kind: '',
      abilityKind: 'charge_interrupt',
      phase: 'trigger',
      x: 0,
      y: 0,
      value: 0,
      backfireShieldDamage: 0,
    };
    pool.bossAbilityBackfire.push(slot);
  }
  return slot;
}

function acquireBossAbilityCounterplaySlot(
  pool: AdapterRenderEventPool,
): MutableRenderBossAbilityCounterplayEvent {
  const idx = pool.bossAbilityCounterplayCount;
  pool.bossAbilityCounterplayCount = idx + 1;
  let slot = pool.bossAbilityCounterplay[idx];
  if (slot === undefined) {
    slot = {
      type: 'boss_ability',
      targetId: '',
      kind: '',
      abilityKind: 'shield_tether',
      phase: 'trigger',
      x: 0,
      y: 0,
      value: 0,
      counterplayBreak: false,
    };
    pool.bossAbilityCounterplay.push(slot);
  }
  return slot;
}

function acquireBossAbilityBothSlot(
  pool: AdapterRenderEventPool,
): MutableRenderBossAbilityBothEvent {
  const idx = pool.bossAbilityBothCount;
  pool.bossAbilityBothCount = idx + 1;
  let slot = pool.bossAbilityBoth[idx];
  if (slot === undefined) {
    slot = {
      type: 'boss_ability',
      targetId: '',
      kind: '',
      abilityKind: 'shield_tether',
      phase: 'trigger',
      x: 0,
      y: 0,
      value: 0,
      backfireShieldDamage: 0,
      counterplayBreak: false,
    };
    pool.bossAbilityBoth.push(slot);
  }
  return slot;
}

function adaptSimEventsCore(
  events: readonly SimEvent[],
  stateOrContext:
    | Pick<SimState, 'turret' | 'tide' | 'totalTides' | 'ashers'>
    | Partial<SimEventAdapterContext>
    | undefined,
  shareEmpty: boolean,
  eventPool?: AdapterRenderEventPool,
): RenderSimEvent[] {
  if (events.length === 0) {
    if (eventPool !== undefined) {
      eventPool.out.length = 0;
    }
    return shareEmpty ? EMPTY_RENDER_EVENTS : [];
  }

  let hasRenderableEvent = false;
  let needsEnemyKinds = false;
  let needsEnemyAnchors = false;
  let needsScalarContext = false;
  let hasOverheatBlast = false;
  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i]!;
    switch (ev.type) {
      case 'fire':
      case 'throttle_change':
      case 'tide_start':
      case 'boss_warning':
      case 'boss_phase_change':
      case 'boss_ability':
        hasRenderableEvent = true;
        break;
      case 'hit':
        needsEnemyAnchors = true;
        hasRenderableEvent = true;
        break;
      case 'kill':
        needsEnemyKinds = true;
        hasRenderableEvent = true;
        break;
      case 'overheat_blast':
        hasOverheatBlast = true;
        needsScalarContext = true;
        hasRenderableEvent = true;
        break;
      case 'overheat':
        if (ev.entered) {
          needsScalarContext = true;
          hasRenderableEvent = true;
        }
        break;
      case 'turret_hit':
      case 'tide_clear':
      case 'boss_spawn':
        needsScalarContext = true;
        hasRenderableEvent = true;
        break;
      default:
        break;
    }
  }

  if (!hasRenderableEvent) {
    if (eventPool !== undefined) {
      eventPool.out.length = 0;
    }
    return shareEmpty ? EMPTY_RENDER_EVENTS : [];
  }

  let out: RenderSimEvent[];
  if (eventPool !== undefined) {
    resetAdapterRenderEventPoolCursors(eventPool);
    out = eventPool.out;
  } else {
    out = [];
  }
  let outCount = 0;
  let completed = false;
  let overflowMapUsed = false;
  try {
    const isSimStateSource = stateOrContext !== undefined && 'turret' in stateOrContext;
    const useFlatLookup = isSimStateSource && (needsEnemyKinds || needsEnemyAnchors);
    if (useFlatLookup) {
      overflowMapUsed = populateFlatEventLookup(
        stateOrContext.ashers,
        needsEnemyKinds,
        needsEnemyAnchors,
      );
    }
    const ctx =
      needsScalarContext || (!isSimStateSource && (needsEnemyKinds || needsEnemyAnchors))
        ? resolveEventContextScratch(stateOrContext)
        : undefined;
    const flatGen = eventFlatLookupGen;
    if (hasOverheatBlast) {
      for (let i = 0; i < events.length; i += 1) {
        const ev = events[i]!;
        if (ev.type === 'overheat_blast') {
          OVERHEAT_BLAST_TICKS_SCRATCH.add(ev.tick);
        }
      }
    }

    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i]!;
      switch (ev.type) {
        case 'fire': {
          const weaponId = mapWeaponKind(ev.weaponId);
          if (ev.inRedline) {
            if (eventPool !== undefined) {
              const slot = acquireFireRedlineSlot(eventPool);
              slot.weaponId = weaponId;
              slot.x = ev.muzzleX;
              slot.y = ev.muzzleY;
              slot.angle = ev.angle;
              out[outCount] = slot;
            } else {
              out[outCount] = {
                type: 'fire',
                weaponId,
                x: ev.muzzleX,
                y: ev.muzzleY,
                angle: ev.angle,
                inRedline: true,
              };
            }
          } else if (eventPool !== undefined) {
            const slot = acquireFirePlainSlot(eventPool);
            slot.weaponId = weaponId;
            slot.x = ev.muzzleX;
            slot.y = ev.muzzleY;
            slot.angle = ev.angle;
            out[outCount] = slot;
          } else {
            out[outCount] = {
              type: 'fire',
              weaponId,
              x: ev.muzzleX,
              y: ev.muzzleY,
              angle: ev.angle,
            };
          }
          outCount += 1;
          break;
        }
        case 'hit': {
          let hasAnchor = false;
          let entityX = 0;
          let entityY = 0;
          let entityRadius = 0;
          if (useFlatLookup) {
            const id = ev.targetId;
            if (
              id >= 0 &&
              id < eventFlatGenTable.length &&
              (id | 0) === id &&
              eventFlatGenTable[id] === flatGen
            ) {
              hasAnchor = true;
              entityX = eventFlatXTable[id]!;
              entityY = eventFlatYTable[id]!;
              entityRadius = eventFlatRTable[id]!;
            } else if (
              overflowMapUsed &&
              (id < 0 || id >= EVENT_FLAT_LOOKUP_MAX_ID || (id | 0) !== id)
            ) {
              const overflowAnchor = EVENT_ENEMY_ANCHORS_SCRATCH.get(id);
              if (overflowAnchor !== undefined) {
                hasAnchor = true;
                entityX = overflowAnchor.x;
                entityY = overflowAnchor.y;
                entityRadius = overflowAnchor.radius;
              }
            }
          } else {
            const anchor = ctx?.enemyAnchors?.get(ev.targetId);
            if (anchor !== undefined) {
              hasAnchor = true;
              entityX = anchor.x;
              entityY = anchor.y;
              entityRadius = anchor.radius;
            }
          }
          const targetId = resolveCachedNumericIdString(ev.targetId);
          const armorMitigated = ev.armorMitigated > 0;
          if (hasAnchor) {
            if (eventPool !== undefined) {
              const slot = acquireHitAnchoredSlot(eventPool);
              slot.targetId = targetId;
              slot.x = ev.x;
              slot.y = ev.y;
              slot.damage = ev.damage;
              slot.isCrit = ev.isCrit;
              slot.shieldDamage = ev.shieldDamage;
              slot.hpDamage = ev.hpDamage;
              slot.armorMitigated = armorMitigated;
              slot.hardness = ev.hardness;
              slot.piercedCount = ev.piercedCount;
              slot.angle = ev.angle;
              slot.entityX = entityX;
              slot.entityY = entityY;
              slot.entityRadius = entityRadius;
              out[outCount] = slot;
            } else {
              out[outCount] = {
                type: 'hit',
                targetId,
                x: ev.x,
                y: ev.y,
                damage: ev.damage,
                isCrit: ev.isCrit,
                shieldDamage: ev.shieldDamage,
                hpDamage: ev.hpDamage,
                armorMitigated,
                hardness: ev.hardness,
                piercedCount: ev.piercedCount,
                angle: ev.angle,
                entityX,
                entityY,
                entityRadius,
              };
            }
          } else if (eventPool !== undefined) {
            const slot = acquireHitPlainSlot(eventPool);
            slot.targetId = targetId;
            slot.x = ev.x;
            slot.y = ev.y;
            slot.damage = ev.damage;
            slot.isCrit = ev.isCrit;
            slot.shieldDamage = ev.shieldDamage;
            slot.hpDamage = ev.hpDamage;
            slot.armorMitigated = armorMitigated;
            slot.hardness = ev.hardness;
            slot.piercedCount = ev.piercedCount;
            slot.angle = ev.angle;
            out[outCount] = slot;
          } else {
            out[outCount] = {
              type: 'hit',
              targetId,
              x: ev.x,
              y: ev.y,
              damage: ev.damage,
              isCrit: ev.isCrit,
              shieldDamage: ev.shieldDamage,
              hpDamage: ev.hpDamage,
              armorMitigated,
              hardness: ev.hardness,
              piercedCount: ev.piercedCount,
              angle: ev.angle,
            };
          }
          outCount += 1;
          break;
        }
        case 'kill': {
          let lookedUpKind: EnemyArchetype | undefined;
          if (useFlatLookup) {
            const id = ev.targetId;
            if (
              id >= 0 &&
              id < eventFlatGenTable.length &&
              (id | 0) === id &&
              eventFlatGenTable[id] === flatGen
            ) {
              lookedUpKind = ARCHETYPE_BY_CODE[eventFlatKindCodeTable[id]!];
            } else if (
              overflowMapUsed &&
              (id < 0 || id >= EVENT_FLAT_LOOKUP_MAX_ID || (id | 0) !== id)
            ) {
              lookedUpKind = EVENT_ENEMY_KINDS_SCRATCH.get(id);
            }
          } else {
            lookedUpKind = ctx?.enemyKinds?.get(ev.targetId);
          }
          const mappedKind =
            lookedUpKind ?? mapKillEnemyKind(ev.kind, ev.isBoss, ev.isSplit);
          const targetId = resolveCachedNumericIdString(ev.targetId);
          if (eventPool !== undefined) {
            const slot = acquireKillSlot(eventPool);
            slot.targetId = targetId;
            slot.kind = mappedKind;
            slot.x = ev.x;
            slot.y = ev.y;
            slot.radius = ev.radius;
            slot.angle = ev.angle;
            slot.overkillDamage = ev.overkillDamage;
            slot.isBoss = ev.isBoss;
            slot.isSplit = ev.isSplit;
            out[outCount] = slot;
          } else {
            out[outCount] = {
              type: 'kill',
              targetId,
              kind: mappedKind,
              x: ev.x,
              y: ev.y,
              radius: ev.radius,
              angle: ev.angle,
              overkillDamage: ev.overkillDamage,
              isBoss: ev.isBoss,
              isSplit: ev.isSplit,
            };
          }
          outCount += 1;
          break;
        }
        case 'overheat':
          if (
            ev.entered &&
            !OVERHEAT_BLAST_TICKS_SCRATCH.has(ev.tick) &&
            !EMITTED_OVERHEAT_TICKS_SCRATCH.has(ev.tick)
          ) {
            EMITTED_OVERHEAT_TICKS_SCRATCH.add(ev.tick);
            const x = ctx?.turretX ?? 0;
            const y = ctx?.turretY ?? 0;
            const heat = ctx?.heat ?? 100;
            const maxHeat = ctx?.maxHeat ?? 100;
            if (eventPool !== undefined) {
              const slot = acquireOverheatSlot(eventPool);
              slot.x = x;
              slot.y = y;
              slot.heat = heat;
              slot.maxHeat = maxHeat;
              out[outCount] = slot;
            } else {
              out[outCount] = {
                type: 'overheat',
                x,
                y,
                heat,
                maxHeat,
              };
            }
            outCount += 1;
          }
          break;
        case 'throttle_change':
          if (eventPool !== undefined) {
            const slot = acquireThrottleChangeSlot(eventPool);
            slot.tier = ev.tier;
            slot.prevTier = ev.prevTier;
            out[outCount] = slot;
          } else {
            out[outCount] = {
              type: 'throttle_change',
              tier: ev.tier,
              prevTier: ev.prevTier,
            };
          }
          outCount += 1;
          break;
        case 'overheat_blast':
          if (!EMITTED_OVERHEAT_TICKS_SCRATCH.has(ev.tick)) {
            EMITTED_OVERHEAT_TICKS_SCRATCH.add(ev.tick);
            const heat = ctx?.heat ?? 100;
            const maxHeat = ctx?.maxHeat ?? 100;
            if (eventPool !== undefined) {
              const slot = acquireOverheatSlot(eventPool);
              slot.x = ev.x;
              slot.y = ev.y;
              slot.heat = heat;
              slot.maxHeat = maxHeat;
              out[outCount] = slot;
            } else {
              out[outCount] = {
                type: 'overheat',
                x: ev.x,
                y: ev.y,
                heat,
                maxHeat,
              };
            }
            outCount += 1;
          }
          break;
        case 'turret_hit': {
          const tx = ctx?.turretX ?? ev.sourceX;
          const ty = ctx?.turretY ?? ev.sourceY;
          const dx = tx - ev.sourceX;
          const dy = ty - ev.sourceY;
          const angle =
            Number.isFinite(dx) && Number.isFinite(dy) && dx * dx + dy * dy > 1e-9
              ? Math.atan2(dy, dx)
              : Math.PI / 2;
          if (eventPool !== undefined) {
            const slot = acquireTurretHitSlot(eventPool);
            slot.x = tx;
            slot.y = ty;
            slot.damage = ev.damage;
            slot.angle = angle;
            slot.hpRemaining = ev.remainingHp;
            out[outCount] = slot;
          } else {
            out[outCount] = {
              type: 'turret_hit',
              x: tx,
              y: ty,
              damage: ev.damage,
              angle,
              hpRemaining: ev.remainingHp,
            };
          }
          outCount += 1;
          break;
        }
        case 'tide_start':
          if (eventPool !== undefined) {
            const slot = acquireTideStartSlot(eventPool);
            slot.tide = ev.tide;
            slot.totalTides = ev.totalTides;
            out[outCount] = slot;
          } else {
            out[outCount] = {
              type: 'tide_start',
              tide: ev.tide,
              totalTides: ev.totalTides,
            };
          }
          outCount += 1;
          break;
        case 'tide_clear': {
          const totalTides = ctx?.totalTides ?? 20;
          if (eventPool !== undefined) {
            const slot = acquireTideClearSlot(eventPool);
            slot.tide = ev.tide;
            slot.totalTides = totalTides;
            out[outCount] = slot;
          } else {
            out[outCount] = {
              type: 'tide_clear',
              tide: ev.tide,
              totalTides,
            };
          }
          outCount += 1;
          break;
        }
        case 'boss_warning':
          if (eventPool !== undefined) {
            const slot = acquireBossWarningSlot(eventPool);
            slot.tide = ev.tide;
            slot.name = ev.name;
            slot.leadTicks = ev.leadTicks;
            slot.corridorCenterX = ev.corridorCenterX;
            slot.corridorHalfWidth = ev.corridorHalfWidth;
            out[outCount] = slot;
          } else {
            out[outCount] = {
              type: 'boss_warning',
              tide: ev.tide,
              name: ev.name,
              leadTicks: ev.leadTicks,
              corridorCenterX: ev.corridorCenterX,
              corridorHalfWidth: ev.corridorHalfWidth,
            };
          }
          outCount += 1;
          break;
        case 'boss_spawn': {
          const targetId = resolveCachedNumericIdString(ev.bossId);
          const tide = ctx?.tide ?? 5;
          if (eventPool !== undefined) {
            const slot = acquireBossSpawnSlot(eventPool);
            slot.targetId = targetId;
            slot.x = ev.x;
            slot.y = ev.y;
            slot.tide = tide;
            out[outCount] = slot;
          } else {
            out[outCount] = {
              type: 'boss_spawn',
              targetId,
              x: ev.x,
              y: ev.y,
              tide,
            };
          }
          outCount += 1;
          break;
        }
        case 'boss_phase_change': {
          const targetId = resolveCachedNumericIdString(ev.targetId);
          if (eventPool !== undefined) {
            const slot = acquireBossPhaseChangeSlot(eventPool);
            slot.targetId = targetId;
            slot.kind = ev.kind;
            slot.name = ev.name;
            slot.fromForm = ev.fromForm;
            slot.toForm = ev.toForm;
            slot.phaseName = ev.phaseName;
            slot.shieldGranted = ev.shieldGranted;
            out[outCount] = slot;
          } else {
            out[outCount] = {
              type: 'boss_phase_change',
              targetId,
              kind: ev.kind,
              name: ev.name,
              fromForm: ev.fromForm,
              toForm: ev.toForm,
              phaseName: ev.phaseName,
              shieldGranted: ev.shieldGranted,
            };
          }
          outCount += 1;
          break;
        }
        case 'boss_ability': {
          const targetId = resolveCachedNumericIdString(ev.targetId);
          const backfireShieldDamage = ev.backfireShieldDamage;
          const counterplayBreak = ev.counterplayBreak;
          if (backfireShieldDamage !== undefined) {
            if (counterplayBreak !== undefined) {
              if (eventPool !== undefined) {
                const slot = acquireBossAbilityBothSlot(eventPool);
                slot.targetId = targetId;
                slot.kind = ev.kind;
                slot.abilityKind = ev.abilityKind;
                slot.phase = ev.phase;
                slot.x = ev.x;
                slot.y = ev.y;
                slot.value = ev.value;
                slot.backfireShieldDamage = backfireShieldDamage;
                slot.counterplayBreak = counterplayBreak;
                out[outCount] = slot;
              } else {
                out[outCount] = {
                  type: 'boss_ability',
                  targetId,
                  kind: ev.kind,
                  abilityKind: ev.abilityKind,
                  phase: ev.phase,
                  x: ev.x,
                  y: ev.y,
                  value: ev.value,
                  backfireShieldDamage,
                  counterplayBreak,
                };
              }
            } else if (eventPool !== undefined) {
              const slot = acquireBossAbilityBackfireSlot(eventPool);
              slot.targetId = targetId;
              slot.kind = ev.kind;
              slot.abilityKind = ev.abilityKind;
              slot.phase = ev.phase;
              slot.x = ev.x;
              slot.y = ev.y;
              slot.value = ev.value;
              slot.backfireShieldDamage = backfireShieldDamage;
              out[outCount] = slot;
            } else {
              out[outCount] = {
                type: 'boss_ability',
                targetId,
                kind: ev.kind,
                abilityKind: ev.abilityKind,
                phase: ev.phase,
                x: ev.x,
                y: ev.y,
                value: ev.value,
                backfireShieldDamage,
              };
            }
          } else if (counterplayBreak !== undefined) {
            if (eventPool !== undefined) {
              const slot = acquireBossAbilityCounterplaySlot(eventPool);
              slot.targetId = targetId;
              slot.kind = ev.kind;
              slot.abilityKind = ev.abilityKind;
              slot.phase = ev.phase;
              slot.x = ev.x;
              slot.y = ev.y;
              slot.value = ev.value;
              slot.counterplayBreak = counterplayBreak;
              out[outCount] = slot;
            } else {
              out[outCount] = {
                type: 'boss_ability',
                targetId,
                kind: ev.kind,
                abilityKind: ev.abilityKind,
                phase: ev.phase,
                x: ev.x,
                y: ev.y,
                value: ev.value,
                counterplayBreak,
              };
            }
          } else if (eventPool !== undefined) {
            const slot = acquireBossAbilityPlainSlot(eventPool);
            slot.targetId = targetId;
            slot.kind = ev.kind;
            slot.abilityKind = ev.abilityKind;
            slot.phase = ev.phase;
            slot.x = ev.x;
            slot.y = ev.y;
            slot.value = ev.value;
            out[outCount] = slot;
          } else {
            out[outCount] = {
              type: 'boss_ability',
              targetId,
              kind: ev.kind,
              abilityKind: ev.abilityKind,
              phase: ev.phase,
              x: ev.x,
              y: ev.y,
              value: ev.value,
            };
          }
          outCount += 1;
          break;
        }
        case 'upgrade_offered':
        case 'upgrade_picked':
        case 'run_end':
          break;
      }
    }
    if (eventPool !== undefined) {
      out.length = outCount;
      if (outCount === 0) {
        completed = true;
        return EMPTY_RENDER_EVENTS;
      }
    }
    completed = true;
    return out;
  } finally {
    if (!completed && eventPool !== undefined) {
      eventPool.out.length = 0;
    }
    if (OVERHEAT_BLAST_TICKS_SCRATCH.size > 0) {
      OVERHEAT_BLAST_TICKS_SCRATCH.clear();
    }
    if (EMITTED_OVERHEAT_TICKS_SCRATCH.size > 0) {
      EMITTED_OVERHEAT_TICKS_SCRATCH.clear();
    }
    if (overflowMapUsed) {
      if (EVENT_ENEMY_KINDS_SCRATCH.size > 0) {
        EVENT_ENEMY_KINDS_SCRATCH.clear();
      }
      if (EVENT_ENEMY_ANCHORS_SCRATCH.size > 0) {
        EVENT_ENEMY_ANCHORS_SCRATCH.clear();
      }
    }
    EVENT_CONTEXT_SCRATCH.enemyKinds = undefined;
    EVENT_CONTEXT_SCRATCH.enemyAnchors = undefined;
  }
}

export function adaptSimEventsToRenderEvents(
  events: readonly SimEvent[],
  stateOrContext?:
    | Pick<SimState, 'turret' | 'tide' | 'totalTides' | 'ashers'>
    | Partial<SimEventAdapterContext>,
): RenderSimEvent[] {
  // Standalone helper keeps distinct empty array returns (R33-3 contract); 60Hz adapter uses shared EMPTY_RENDER_EVENTS.
  return adaptSimEventsCore(events, stateOrContext, false);
}

export function createSimPresentationAdapter(): SimPresentationAdapter<SimState, SimEvent> & {
  reset(): void;
} {
  // Per-instance generation-stamped flat typed-array triple buffer (zero per-frame Map.clear/set/forEach churn)
  let prevSlot = createAdapterContextSlot();
  let currSlot = createAdapterContextSlot();
  let spareSlot = createAdapterContextSlot();
  let lastContextTick: number | undefined;
  const killFallback = createAdapterKillFallback();
  const eventPool = createAdapterRenderEventPool();
  let activeFreshSlot: AdapterContextSlot | null = null;
  let activeCurrSlot: AdapterContextSlot | null = null;
  let activePrevSlot: AdapterContextSlot | null = null;
  const anchorScratch: MutableSimEnemyAnchor = { x: 0, y: 0, radius: 0 };

  const kindLookupView: ReadonlyMap<number, EnemyArchetype> = {
    get size(): number {
      return 0;
    },
    get(id: number): EnemyArchetype | undefined {
      return (
        lookupAdapterSlotKind(activeFreshSlot, id) ??
        lookupAdapterSlotKind(activeCurrSlot, id) ??
        lookupAdapterSlotKind(activePrevSlot, id)
      );
    },
    has(id: number): boolean {
      return kindLookupView.get(id) !== undefined;
    },
    forEach(): void {},
    entries() {
      return EMPTY_READONLY_KIND_MAP.entries();
    },
    keys() {
      return EMPTY_READONLY_KIND_MAP.keys();
    },
    values() {
      return EMPTY_READONLY_KIND_MAP.values();
    },
    [Symbol.iterator]() {
      return EMPTY_READONLY_KIND_MAP[Symbol.iterator]();
    },
  };

  const anchorLookupView: ReadonlyMap<number, SimEnemyAnchor> = {
    get size(): number {
      return 0;
    },
    get(id: number): SimEnemyAnchor | undefined {
      return (
        lookupAdapterSlotAnchor(activeFreshSlot, id, anchorScratch) ??
        lookupAdapterSlotAnchor(activeCurrSlot, id, anchorScratch) ??
        lookupAdapterSlotAnchor(activePrevSlot, id, anchorScratch) ??
        lookupAdapterKillFallbackAnchor(killFallback, id, anchorScratch)
      );
    },
    has(id: number): boolean {
      return anchorLookupView.get(id) !== undefined;
    },
    forEach(): void {},
    entries() {
      return EMPTY_READONLY_ANCHOR_MAP.entries();
    },
    keys() {
      return EMPTY_READONLY_ANCHOR_MAP.keys();
    },
    values() {
      return EMPTY_READONLY_ANCHOR_MAP.values();
    },
    [Symbol.iterator]() {
      return EMPTY_READONLY_ANCHOR_MAP[Symbol.iterator]();
    },
  };

  const mergedCtx: MutableSimEventAdapterContext = {
    turretX: 0,
    turretY: 0,
    heat: 0,
    maxHeat: 100,
    tide: 1,
    totalTides: 20,
    enemyKinds: undefined,
    enemyAnchors: undefined,
  };
  const killOnlyCtx: Partial<SimEventAdapterContext> = {
    enemyAnchors: anchorLookupView,
  };
  const resetContextSlots = (): void => {
    clearAdapterContextSlot(prevSlot);
    clearAdapterContextSlot(currSlot);
    clearAdapterContextSlot(spareSlot);
    lastContextTick = undefined;
  };
  const pushSnapshotSlot = (simState: SimState): void => {
    if (lastContextTick !== undefined && simState.tick < lastContextTick) {
      resetContextSlots();
    }
    if (currSlot.populated && simState.tick === lastContextTick) {
      fillAdapterContextSlot(currSlot, simState);
      return;
    }
    fillAdapterContextSlot(spareSlot, simState);
    const recycled = prevSlot;
    prevSlot = currSlot;
    currSlot = spareSlot;
    spareSlot = recycled;
    lastContextTick = simState.tick;
  };

  return {
    reset(): void {
      resetContextSlots();
      resetAndTrimAdapterRenderEventPool(eventPool);
    },
    toRenderSnapshot(simState: SimState): RenderWorldSnapshot {
      pushSnapshotSlot(simState);
      return adaptSimStateToRenderSnapshot(simState);
    },
    toRenderEvents(simEvents: readonly SimEvent[], simSnapshot?: SimState): RenderSimEvent[] {
      if (simEvents.length === 0) {
        eventPool.out.length = 0;
        if (simSnapshot && simSnapshot.tick !== lastContextTick) {
          pushSnapshotSlot(simSnapshot);
        }
        return EMPTY_RENDER_EVENTS;
      }
      let needsKinds = false;
      let needsAnchors = false;
      for (let i = 0; i < simEvents.length; i += 1) {
        const ev = simEvents[i]!;
        if (ev.type === 'kill') {
          needsKinds = true;
          if (needsAnchors) {
            break;
          }
        } else if (ev.type === 'hit') {
          needsAnchors = true;
          if (needsKinds) {
            break;
          }
        }
      }
      const hasFresh = simSnapshot !== undefined;
      if (hasFresh) {
        if (lastContextTick !== undefined && simSnapshot.tick < lastContextTick) {
          resetContextSlots();
        }
        fillAdapterContextSlot(spareSlot, simSnapshot);
      }
      try {
        activeFreshSlot = hasFresh ? spareSlot : null;
        activeCurrSlot = currSlot.populated ? currSlot : null;
        activePrevSlot = prevSlot.populated ? prevSlot : null;

        if (needsAnchors) {
          populateAdapterKillFallback(killFallback, simEvents);
        }

        const baseSlot = hasFresh ? spareSlot : currSlot.populated ? currSlot : undefined;
        let ctx: Partial<SimEventAdapterContext> | undefined;
        if (baseSlot !== undefined) {
          mergedCtx.turretX = baseSlot.turretX;
          mergedCtx.turretY = baseSlot.turretY;
          mergedCtx.heat = baseSlot.heat;
          mergedCtx.maxHeat = baseSlot.maxHeat;
          mergedCtx.tide = baseSlot.tide;
          mergedCtx.totalTides = baseSlot.totalTides;
          mergedCtx.enemyKinds = needsKinds ? kindLookupView : undefined;
          mergedCtx.enemyAnchors = needsAnchors ? anchorLookupView : undefined;
          ctx = mergedCtx;
        } else if (killFallback.active) {
          ctx = killOnlyCtx;
        }
        const out = adaptSimEventsCore(simEvents, ctx, true, eventPool);
        if (hasFresh) {
          if (currSlot.populated && simSnapshot.tick === lastContextTick) {
            const oldCurr = currSlot;
            currSlot = spareSlot;
            spareSlot = oldCurr;
          } else {
            const recycled = prevSlot;
            prevSlot = currSlot;
            currSlot = spareSlot;
            spareSlot = recycled;
            lastContextTick = simSnapshot.tick;
          }
        }
        return out;
      } finally {
        activeFreshSlot = null;
        activeCurrSlot = null;
        activePrevSlot = null;
        if (killFallback.overflowUsed) {
          killFallback.overflowAnchors.clear();
          killFallback.overflowUsed = false;
        }
        killFallback.active = false;
        mergedCtx.enemyKinds = undefined;
        mergedCtx.enemyAnchors = undefined;
      }
    },
  };
}
