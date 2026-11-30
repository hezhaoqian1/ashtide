# Ashtide Meta-Progression & Armory API Contract (`docs/META_API.md`)

This document defines the public contract of the framework-free meta-progression core (`src/meta/`), the pure simulation multi-turret adapter (`src/sim/turretAdapter.ts`), and the scene bridge exposed on `AshtideScene`.

It is written specifically so **`tide-juice`** can replace or upgrade the minimal in-scene Armory overlay with a full industrial Hangar / Armory UI **without modifying `src/meta/` or `src/sim/`**.

---

## 1. Module Boundaries

| Layer | Path | Dependencies | Purpose |
| --- | --- | --- | --- |
| **Meta Core** | `src/meta/` (`index.ts`, `types.ts`, `catalog.ts`, `storage.ts`, `store.ts`) | `src/data/`, `src/sim/turretAdapter.ts`, `src/sim/upgrades.ts` (ZERO Phaser or DOM imports) | Persistent Ash currency, turret/card/bonus unlocks, settlement math, corruption-proof version-migrating save persistence, reactive store. |
| **Sim Turret Adapter** | `src/sim/turretAdapter.ts` | `src/data/types.ts`, `src/sim/constants.ts`, `src/sim/types.ts` (100% deterministic) | Converts any canonical `TurretDef` + meta bonuses into `TurretSpec` and `CreateSimOptions` (`maxHp`, `clearHealAmount`, `baseArmorShred`). |
| **Settlement Presentation Contract** | `src/game/settlementFlow.ts` | `src/meta/types.ts` (ZERO Phaser or DOM imports) | Pure deterministic rolling-counter math (`computeSettlementRollDisplay`) and `RunSettlementViewState` snapshot builder (`buildRunSettlementViewState`) so `tide-juice` can reskin the Settlement screen without duplicating roll curves or economy math. |
| **Scene Bridge** | `src/game/AshtideScene.ts` | `src/meta/index.ts`, `src/game/settlementFlow.ts`, `src/sim/index.ts`, Phaser 3.90 | Owns a single `MetaProgressionStore`, passes `metaStore.buildSimOptions()` to `createSimState()`, displays `[H] 军械库` on boot, renders the rolling Settlement overlay -> direct Armory transition -> `"出击"` launch loop, and exposes `scene.getMetaStore()`, `scene.getRunSettlementViewState()`, & `window.__ashtideTelemetry().meta`. |

---

## 2. Core Data Contracts (`src/meta/types.ts`)

### Constants & Primitives
- `META_SAVE_SCHEMA_VERSION = 2`
- `MAX_SAFE_META_INT = 1_000_000_000`
- `MAX_BEST_TIDE = 1_000`
- `MAX_UNLOCKED_CARDS = 256`
- `META_BONUS_IDS = ['hull_reinforce', 'barrel_calibration', 'cooling_manifold', 'ash_salvage'] as const`
- `MetaBonusId`: `'hull_reinforce' | 'barrel_calibration' | 'cooling_manifold' | 'ash_salvage'`
- `MetaLoadStatus`: `'ok' | 'fresh' | 'migrated' | 'recovered_from_backup' | 'repaired_corrupt'`

### `StorageLike`
```ts
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
```
Inject an in-memory `StorageLike` into `new MetaProgressionStore(memStorage)` for deterministic unit tests without DOM globals. Omit the argument to auto-bind `getBrowserMetaStorage()` (safely guarded against Node/SSR/Safari private-mode `SecurityError`).

### `MetaSaveData` & `MetaSaveEnvelope`
```ts
export interface MetaLifetimeStats {
  readonly runsCompleted: number;
  readonly victories: number;
  readonly bestTide: number;
  readonly totalKills: number;
}

export interface MetaOnboardingState {
  readonly completed: boolean;
  readonly aimed: boolean;
  readonly shiftedThrottle: boolean;
  readonly pickedCard: boolean;
}

export interface MetaSaveData {
  readonly schemaVersion: number;
  readonly ash: number;
  readonly totalAshEarned: number;
  readonly selectedTurretId: TurretId;
  readonly unlockedTurretIds: readonly TurretId[];
  readonly unlockedCardIds: readonly string[];
  readonly bonusLevels: Readonly<Record<MetaBonusId, number>>;
  readonly stats: MetaLifetimeStats;
  readonly onboarding: MetaOnboardingState;
}

export interface MetaSaveEnvelope {
  readonly v: number;
  readonly checksum: string; // 8-char FNV-1a hex over canonical sorted JSON of payload
  readonly payload: MetaSaveData;
}
```

### `RunAshSettlement`
```ts
export interface RunAshSettlement {
  readonly outcome: 'victory' | 'defeat';
  readonly finalTide: number;
  readonly kills: number;
  readonly tideAsh: number;
  readonly killAsh: number;
  readonly victoryBonusAsh: number;
  readonly salvageLevel: number;
  readonly salvageMultiplier: number;
  readonly totalAshEarned: number;
  readonly previousAsh: number;
  readonly newAshBalance: number;
  readonly isNewBestTide: boolean;
  readonly prevBestTide: number;
  readonly newBestTide: number;
}
```

### `MetaMilestoneTarget` & `MetaUnlockMilestones`
Pure deterministic milestone view models computed by `computeMetaMilestones(state, previousAsh?)`:
```ts
export interface MetaMilestoneTarget {
  readonly kind: 'turret' | 'card' | 'bonus';
  readonly id: string;
  readonly name: string;
  readonly subtitle?: string;
  readonly cost: number;
  readonly missingAsh: number;
  readonly progressRatio: number; // clamped [0, 1]
}

export interface MetaUnlockMilestones {
  readonly affordableCount: number;
  readonly newlyAffordableCount: number;
  readonly affordableTurretNames: readonly string[];
  readonly nextLockedTurret: MetaMilestoneTarget | null;
  readonly nextCheapestUnlock: MetaMilestoneTarget | null;
  readonly unlockedTurretCount: number;
  readonly totalTurretCount: number;
  readonly unlockedCardCount: number;
  readonly totalUnlockableCardCount: number;
  readonly bonusLevelsEarned: number;
  readonly bonusLevelsTotal: number;
}
```
- `affordableCount`: locked turrets + locked non-starter cards + non-maxed bonuses whose current `cost`/`nextCost <= state.ash`.
- `newlyAffordableCount`: when a finite `previousAsh` is supplied (sanitized non-negative int `<= state.ash`), count of currently affordable items whose `cost > previousAsh`; `0` when `previousAsh` is omitted or non-finite (`NaN`/`±Infinity`).
- `nextLockedTurret`: cheapest locked turret (tie-break `order`), or `null` when all 6 turrets are unlocked.
- `nextCheapestUnlock`: cheapest item across locked turrets, locked non-starter cards, and non-maxed bonuses (tie-break: `turret > card > bonus`, then catalog order), or `null` when 100% maxed.

### `MetaCatalogSnapshot` (Primary UI View Model)
Returned by `store.getCatalogSnapshot()` and delivered as the second argument of `store.subscribe(listener)`:
```ts
export interface MetaCatalogSnapshot {
  readonly ash: number;
  readonly totalAshEarned: number;
  readonly selectedTurretId: TurretId;
  readonly loadStatus: MetaLoadStatus;
  readonly stats: MetaLifetimeStats;
  readonly onboarding: MetaOnboardingState;
  readonly milestones: MetaUnlockMilestones;
  readonly turrets: readonly MetaTurretCatalogEntry[]; // all 6 turrets in unlock order
  readonly cards: readonly MetaCardCatalogEntry[];     // 6 starter + 4 unlockable cards
  readonly bonuses: readonly MetaBonusCatalogEntry[];  // 4 capped permanent upgrades
}
```
Each entry pre-computes display-ready fields (`name`, `subtitle`/`summary`/`description`, `cost`/`nextCost`, `unlocked`, `selected`, `isMaxed`, `canAfford`, and full `def` for turrets & cards) so the UI layer never has to duplicate economy math.

### `MetaPurchaseResult`
```ts
export type MetaPurchaseFailureReason =
  | 'unknown_item'
  | 'already_unlocked'
  | 'max_level'
  | 'insufficient_ash'
  | 'not_unlocked';

export interface MetaPurchaseResult {
  readonly ok: boolean;
  readonly reason?: MetaPurchaseFailureReason;
  readonly costSpent: number;
  readonly newAshBalance: number;
  readonly state: MetaSaveData;
}
```

### `ResolvedMetaSimOptions`
Extends `CreateSimOptions` directly so it can be passed straight into `createSimState(seed, store.buildSimOptions())`:
```ts
export interface ResolvedMetaSimOptions extends CreateSimOptions {
  readonly turretId: TurretId;
  readonly turretSpec: TurretSpec;
  readonly maxHp: number;
  readonly clearHealAmount: number;
  readonly baseArmorShred: number;
  readonly upgradeCards: readonly UpgradeCardDef[];
  readonly damageBonusRatio: number;
  readonly coolRateBonusRatio: number;
  readonly maxHpBonus: number;
  readonly ashSalvageLevel: number;
}
```

---

## 3. Catalog & Economy Rules (`src/meta/catalog.ts`)

### Turret Unlocks (`META_TURRET_UNLOCKS`)
| Order | `TurretId` | Name | Cost (Ash) | Starter |
| --- | --- | --- | ---: | --- |
| 0 | `ashrain` | 骤雨 · 转管机炮 | 0 | Yes |
| 1 | `ridgebreaker` | 断脊 · 重轨炮 | 80 | No |
| 2 | `mawbore` | 裂口 · 近距霰炮 | 120 | No |
| 3 | `ashlance` | 贯灰 · 磁针长矛 | 160 | No |
| 4 | `cinderlob` | 余烬 · 燃雷迫炮 | 210 | No |
| 5 | `tidereel` | 折潮 · 回旋投刃 | 260 | No |

Purchasing a locked turret deducts its Ash cost, unlocks it, and **auto-selects** it as `selectedTurretId`.

### Rule Card Pool Unlocks (`META_CARD_UNLOCKS`)
- **6 Starter Unlocked (`cost: 0`)**:
  - `ballistics-trifurcate-prism`（三棱折裂）
  - `chassis-kill-vent`（杀烬急冷）
  - `survival-redline-adrenaline`（濒死狂振）
  - `chassis-overheat-blast`（熔芯泄爆）
  - `ballistics-ricochet-edge`（路障跳弹）
  - `tide-blood-surge`（催潮赌注）
- **4 Unlockable Advanced Cards**:
  - `chassis-cold-bore-chamber`（冷膛首弹）— `65` Ash
  - `survival-recoil-bulwark`（静默自修）— `75` Ash
  - `ballistics-shrapnel-deathburst`（碎壳殉爆）— `85` Ash
  - `tide-glass-bounty`（薄壳死斗）— `95` Ash
- **Forward Compatibility (`resolveUnlockedUpgradeCards(unlockedCardIds, allCards)`)**:
  Returns every card in `allCards` that is either **not gated** by an unlockable meta entry OR present in `unlockedCardIds`. When `tide-sys` adds future implemented cards, they automatically become eligible without being locked out.

### Permanent Capped Bonuses (`META_BONUSES`)
| `MetaBonusId` | Name | Effect / Level | Max Level | Level Costs (Ash) |
| --- | --- | --- | ---: | --- |
| `hull_reinforce` | 壁垒补强 | `+6` max HP | 5 | `[40, 75, 120, 180, 260]` |
| `barrel_calibration` | 膛线定标 | `+2.5%` damage | 5 | `[45, 85, 135, 200, 290]` |
| `cooling_manifold` | 散热歧管 | `+3%` passive coolRate | 5 | `[40, 75, 120, 180, 260]` |
| `ash_salvage` | 灰烬收集器 | `+10%` end-of-run Ash | 4 | `[50, 100, 175, 275]` |

### End-of-Run Ash Settlement (`calculateRunAshSettlement`)
```ts
// Calibrated by tide-sys 180-run headless economy simulation (2-3 runs to 2nd turret, ~14-17 runs to 100% unlock)
tideAsh = outcome === 'victory'
  ? finalTide * 5
  : Math.max(0, finalTide - 1) * 4 + (kills > 0 ? 4 : 0);
killAsh = Math.floor(Math.max(0, kills) * 0.04);
victoryBonusAsh = outcome === 'victory' ? 75 : 0;
salvageMultiplier = 1 + clamp(salvageLevel, 0, 4) * 0.1;
totalAshEarned = Math.round((tideAsh + killAsh + victoryBonusAsh) * salvageMultiplier);
```

---

## 4. Corruption-Proof Persistence & Schema Migration (`src/meta/storage.ts`)

### Storage Keys & Envelope
- Primary key: `META_SAVE_KEY = 'ashtide.meta.save'`
- Backup mirror key: `META_SAVE_BACKUP_KEY = 'ashtide.meta.save.bak'`
- Payload is wrapped in `{ v: 2, checksum: computeMetaChecksum(payload), payload }` where `computeMetaChecksum` computes a 32-bit FNV-1a hex digest over recursively key-sorted canonical JSON (`canonicalStringify`).

### Load & Failover Pipeline (`loadMetaSave(storage)`)
1. **Primary valid JSON + valid checksum (v2)** → sanitizes every field (including boolean sanitization on `onboarding` with auto-complete when `aimed && shiftedThrottle && pickedCard`) and returns `status: 'ok'`.
2. **Valid v1 checksummed envelope (`v: 1`)** → verifies v1 checksum against `payload`, migrates all fields losslessly to v2, infers `onboarding` (all `true` when prior progress exists, else all `false`), persists upgraded v2 envelope to primary + `.bak`, and returns `{ data, status: 'migrated', sourceVersion: 1 }`.
3. **Primary un-enveloped legacy v0 object** (supports legacy aliases like `currency` → `ash`, `unlockedTurrets` → `unlockedTurretIds`, `selectedTurret` → `selectedTurretId`, `unlockedCards` → `unlockedCardIds`, `bonuses` → `bonusLevels`, `tutorialCompleted` → `onboarding`) → migrates via `migrateAndSanitizeMetaSave`, persists v2 envelope to primary + `.bak`, returns `status: 'migrated'`.
4. **Future schema (`v > 2` / `schemaVersion > 2`)** → preserves every valid field via `migrateAndSanitizeMetaSave` without wiping progress or downgrading a future `.bak` to v2.
5. **Primary missing / malformed JSON / tampered checksum** → attempts failover to `.bak`. If `.bak` passes verification, restores primary from `.bak` (migrating v1 `.bak` to v2, or copying future `v > 2` `.bak` verbatim) and returns `status: 'recovered_from_backup'`.
6. **Both primary & backup corrupted/tampered** → attempts best-effort partial field salvage from primary then backup via `migrateAndSanitizeMetaSave` (rejects `NaN`/`Infinity`/negatives/garbage, clamps bonus levels, caps `unlockedCardIds` to `MAX_UNLOCKED_CARDS = 256` prioritizing `STARTER_CARD_IDS` and known `META_CARD_UNLOCKS`, deduplicates IDs, guarantees starter `'ashrain'` & starter cards, sanitizes `onboarding` booleans and falls back to `tutorialCompleted` or progress heuristic when no valid onboarding booleans exist), persists repaired v2 envelope, and returns `status: 'repaired_corrupt'`. **Never throws.**
7. **Neither key exists** → returns fresh default save (with `onboarding` all `false`) with `status: 'fresh'`.

### Write Safety (`saveMetaSave(storage, data)`)
Wraps all `storage.setItem` calls in `try/catch` (handles `QuotaExceededError` and restricted storage cleanly without throwing), returning `{ ok: boolean; error?: string }`.

---

## 5. `MetaProgressionStore` API (`src/meta/store.ts`)

```ts
const store = new MetaProgressionStore(optionalStorage);

store.getState(): MetaSaveData
store.getLoadStatus(): MetaLoadStatus
store.getCatalogSnapshot(): MetaCatalogSnapshot

store.selectTurret(id: TurretId): MetaPurchaseResult
store.purchaseTurret(id: TurretId): MetaPurchaseResult
store.purchaseCard(id: string): MetaPurchaseResult
store.purchaseBonus(id: MetaBonusId): MetaPurchaseResult

store.markOnboardingProgress(patch: Partial<MetaOnboardingState>): MetaSaveData
store.completeOnboarding(): MetaSaveData

store.settleRun(summary: Pick<RunSummary, 'outcome' | 'finalTide' | 'kills'>): RunAshSettlement
store.buildSimOptions(allCards?: readonly UpgradeCardDef[]): ResolvedMetaSimOptions

const unsubscribe = store.subscribe((state, snapshot) => { /* re-render Hangar UI */ });
unsubscribe();

store.resetForTesting(overrides?: Partial<MetaSaveData>): MetaSaveData
```

---

## 6. Multi-Turret Sim Adapter (`src/sim/turretAdapter.ts`)

- `turretDefToSimSpec(def: TurretDef, bonuses?: { damageBonusRatio?: number; coolRateBonusRatio?: number }): TurretSpec`
  - `pierce = Math.max(0, Math.trunc(def.stats.pierce) - 1)` (converts `tide-sys` total-hit count to `src/sim` extra-pierce count)
  - `spreadRad = (def.stats.spreadDeg * Math.PI) / 180 / 2` (converts full cone degrees to half-angle radians)
  - `coolRate = round2(def.stats.coolPerSec * (1 + coolRateBonusRatio))`
  - `overheatCoolRate = def.stats.overheatLockSec > 0 ? round2((HEAT_MAX * (1 - 0.25)) / def.stats.overheatLockSec) : DEFAULT_TURRET_SPEC.overheatCoolRate`
  - `damage = round2(def.stats.damage * (1 + damageBonusRatio))`
  - `projectileSpeed = def.stats.projectileSpeed`
- `turretDefToCreateSimOptions(def, bonuses?)`
  - Returns `{ turretSpec, maxHp, clearHealAmount, baseArmorShred }` where `clearHealAmount = Math.max(0, def.hull.tideClearRepair - DEFAULT_TIDE_CLEAR_REPAIR)` so `src/sim` applies the exact `def.hull.tideClearRepair` on tide clear.
- Default `createSimState(seed)` without options remains 100% unchanged (`DEFAULT_TURRET_SPEC`, `DEFAULT_MAX_HP = 100`, `clearHealAmount = 0`, `cardMods.baseArmorShred = 0`).

---

## 7. `AshtideScene` Bridge & How `tide-juice` Can Upgrade the Hangar UI

### Public Scene Hooks
- `scene.getMetaStore(): MetaProgressionStore` — returns the live store instance bound to the scene.
- `scene.getRunSettlementViewState(): RunSettlementViewState | null` — returns the live end-of-run Settlement snapshot (including `roll` counters, `elapsedMs`/`durationMs`, `settlement`, and suggested CTA/hint labels), or `null` outside `victory`/`defeat`.
- `window.__ashtideTelemetry().meta` — read-only telemetry summary:
  ```ts
  {
    ash: number;
    totalAshEarned: number;
    selectedTurretId: TurretId;
    unlockedTurretCount: number;
    unlockedCardCount: number;
    loadStatus: MetaLoadStatus;
    armoryOpen: boolean;
    lastRunAshEarned: number;
    settlementOpen: boolean;
    settlementRollMs: number;
    settlementRollComplete: boolean;
  }
  ```

### Settlement Presentation Contract (`src/game/settlementFlow.ts`)
Pure, framework-free module shared by `AshtideScene` and future `tide-juice` Settlement UI reskins:
- `SETTLEMENT_ROLL_DURATION_MS = 900`
- `computeSettlementRollDisplay(settlement, tideReached, kills, elapsedMs, durationMs = 900): RunSettlementRollDisplay`
  - Uses quadratic ease-out (`1 - (1 - p)^2`) with monotonic floor stepping for `tideReached` (`0 -> finalTide`), `kills` (`0 -> kills`), `ashEarned` (`0 -> totalAshEarned`), and `ashBalance` (`previousAsh -> newAshBalance`).
  - Snaps cleanly to exact final targets once `elapsedMs >= durationMs` (`complete === true`) so steady frames perform zero string churn.
- `formatAshBreakdownText(settlement: RunAshSettlement | null): string`
  - Formats `'潮次 +X · 击杀 +Y'`, appending `' · 通关 +Z'` when `victoryBonusAsh > 0` and `' · 收集器 ×M'` when `salvageLevel > 0` (`''` when `settlement === null`).
- `buildRunSettlementViewState(input): RunSettlementViewState`
  - Accepts optional `milestones?: MetaUnlockMilestones | null` on `BuildRunSettlementViewInput`.
  - Produces the full presentation state (`active`, `isStressMode`, `outcome`, `elapsedMs`, `durationMs`, `runDurationMs`, `scrap`, `score`, `settlement`, `roll`, `titleText`, `primaryCtaLabel`, `secondaryHintText`, `ashBreakdownText`, `newBestBadgeText`, `hasAffordableUnlock`, `unlockTeaserText`, `unlockProgressRatio`).

### Behavior Contract in `AshtideScene`
1. **Fresh boot** starts directly in combat using `createSimState(seed, this.getMetaStore().buildSimOptions())` and prominently surfaces `[H] 军械库` on both the opening onboarding hint pill and the persistent bottom-left Armory pill (in `?stress=N` mode, meta options, Armory pill, and settlement are bypassed cleanly).
2. **`run_end` (`victory` / `defeat`)** settles Ash strictly once per run via `hasSettledCurrentRun` guard, resets `settlementRollMs = 0`, and displays the rolling Settlement screen (`抵达潮次`, `击杀灰者`, `灰烬收益 +X（累计 Y）`) with a high-contrast `"前往军械库"` CTA button.
3. **Settlement → Armory transition**: clicking the primary CTA / canvas or pressing `Enter` / `Space` (after `endCooldownMs` = 300ms) or pressing `H` (immediate) snaps the rolling counter and enters `openArmory()` directly. Settlement → Armory entry via click / `Enter` / `Space` engages a `240ms` Armory input lock (`armoryInputLockMs`) to prevent double-click / double-tap pass-through purchases or accidental launches. Pressing `[R]` remains a quick-restart shortcut; in `?stress=N` mode, clicking the canvas or pressing `[R]` restarts immediately without entering the Armory.
4. **Armory toggle (`[H]` or clicking `[H] 军械库` pill)** pauses simulation ticks, clears buffered inputs, resets hitstop, and zeroes camera shake (`cameraShake.reset()`, `cameras.main.setScroll(0, 0)`).
5. **Launch (`"出击"` button / `Enter` / `Space` / `Esc`)** closes the Armory (`closeArmoryAndLaunch`) and immediately calls `startNewRun(++runSeed)` with the newly selected turret, unlocked card pool, and permanent bonuses.

### Upgrading to a Full Industrial Hangar UI (`tide-juice` Recipe)
1. Subscribe to `const unsub = scene.getMetaStore().subscribe((_state, snapshot) => renderHangar(snapshot))` and unsubscribe on `SHUTDOWN`/`DESTROY`.
2. Render turrets from `snapshot.turrets` (using `entry.def.personality`, `entry.def.strengths`, `entry.def.weaknesses`, `entry.def.stats` for stat bars/badges), cards from `snapshot.cards`, and permanent bonuses from `snapshot.bonuses`.
3. Wire UI buttons directly to `store.selectTurret(id)`, `store.purchaseTurret(id)`, `store.purchaseCard(id)`, and `store.purchaseBonus(id)` — every action validates Ash, updates persistence with checksum + `.bak` mirror, and triggers subscribers automatically.
4. Surface `snapshot.loadStatus` subtly when `'migrated' | 'recovered_from_backup' | 'repaired_corrupt'` so players know their save was safely protected.
5. Keep all Hangar overlay geometry earcut-free (`fillRect` + `drawRectTrimFast`, zero `fillCircle`/`arc`/`fillRoundedRect`) and destroy any added Phaser display objects/listeners on `SHUTDOWN`/`DESTROY`.
