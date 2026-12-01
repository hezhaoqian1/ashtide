# Ashtide Meta-Progression & Armory API Contract (`docs/META_API.md`)

This document defines the public contract of the framework-free meta-progression core (`src/meta/`), the pure simulation multi-turret adapter (`src/sim/turretAdapter.ts`), the pure Settlement / Live 6-Turret Showcase / First-30s Onboarding / Mobile Touch presentation & interaction modules (`src/game/settlementFlow.ts`, `src/game/turretShowcase.ts`, `src/game/armoryShowcaseRenderer.ts`, `src/game/onboardingFlow.ts`, `src/game/touchControls.ts`, `src/game/onboardingTouchRenderer.ts`), and the scene bridge exposed on `AshtideScene`.

It is written specifically so **`tide-juice`** can replace or upgrade the in-scene Settlement / Armory / Showcase / Onboarding overlays with a full industrial Hangar / UI reskin **without modifying `src/meta/` or `src/sim/`**.

---

## 1. Module Boundaries

| Layer | Path | Dependencies | Purpose |
| --- | --- | --- | --- |
| **Meta Core** | `src/meta/` (`index.ts`, `types.ts`, `catalog.ts`, `storage.ts`, `store.ts`) | `src/data/`, `src/sim/turretAdapter.ts`, `src/sim/types.ts`, `src/sim/upgrades.ts` (ZERO Phaser or DOM imports) | Persistent Ash currency, turret/card/bonus unlocks, settlement math, milestone view models, corruption-proof version-migrating save persistence with future-schema archive, reactive store. |
| **Sim Turret Adapter** | `src/sim/turretAdapter.ts` | `src/data/types.ts`, `src/sim/constants.ts`, `src/sim/types.ts` (100% deterministic, ZERO Phaser or DOM imports) | Converts any canonical `TurretDef` + meta bonuses into `TurretSpec` and `AdaptedTurretSimOptions` (`maxHp`, `clearHealAmount`, `baseArmorShred`). |
| **Settlement Presentation Contract** | `src/game/settlementFlow.ts` | `src/data/turrets.ts`, `src/data/types.ts`, `src/meta/types.ts` (ZERO Phaser or DOM imports) | Pure deterministic rolling-counter math (`computeSettlementRollDisplay`), `RunSettlementViewState` snapshot builder (`buildRunSettlementViewState` with desktop/touch copy, `quickRestartCtaLabel`, and `isClimaxVictory`), Armory card tile subtext/exclusion formatting (`formatArmoryCardTileSubtext`, `formatArmoryCardExclusionTag`), and post-purchase Armory guidance (`formatArmoryPostPurchaseNotice`). |
| **Live 6-Turret Showcase Sim** | `src/game/turretShowcase.ts` | `src/data/turrets.ts`, `src/data/types.ts`, `src/render/turretVisuals.ts` (ZERO Phaser or DOM imports) | Pure deterministic miniature Firing Range simulation (`TurretShowcaseController`) across all 6 turret deliveries with 60Hz zero-alloc `stepInto` / `fillRenderState` pooling, WCAG `< 3 Hz` bright-flash gating (`SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS = 350`), and normalized 4-bar stat profiles (`computeTurretStatBars`). |
| **Armory & Showcase Renderer** | `src/game/armoryShowcaseRenderer.ts` | `src/data/types.ts`, `src/render/turretVisuals.ts`, `src/game/turretShowcase.ts` (ZERO Phaser or DOM imports) | Pure zero-earcut `GraphicsLike` renderer for Settlement milestone/new-best extras (`drawSettlementMilestoneExtras`), Armory `"试射当前炮"` preview button (`ARMORY_PREVIEW_BTN`, `drawArmoryPreviewButton`), 420ms unlock pulse (`drawArmoryUnlockPulse`), and the live Turret Showcase modal (`drawTurretShowcaseModal`). |
| **First-30s Onboarding Flow** | `src/game/onboardingFlow.ts` | `src/sim/types.ts` (ZERO Phaser or DOM imports) | Pure zero-alloc 3-step live onboarding state machine (`OnboardingFlowController`: `aim` → `throttle_redline` → `pick_card` → `done`) with combat timeout fallbacks, veteran skip, desktop/touch prompt switching, and WCAG `1.5 Hz` pulse timing. |
| **Mobile Portrait Touch Input** | `src/game/touchControls.ts` | `src/render/throttleRedline.ts`, `src/sim/constants.ts` (ZERO Phaser or DOM imports) | Pure Frame-0 coarse-pointer detector (`detectInitialTouchMode`), multi-pointer tracker (`TouchInputTracker`) with `-42px` upward aim offset (`TOUCH_AIM_OFFSET_Y`), right-bunker Cool Pad (`TOUCH_COOL_PAD_RECT`), modal pointer suppression (`beginModalSession`, `MAX_SUPPRESSED_POINTERS = 16`), `500ms` hybrid mouse-exit quiet window, and non-overlapping touch hit-testing helpers. |
| **Onboarding & Touch Renderer** | `src/game/onboardingTouchRenderer.ts` | `src/render/turretVisuals.ts`, `src/sim/constants.ts`, `src/game/onboardingFlow.ts`, `src/game/touchControls.ts` (ZERO Phaser or DOM imports) | Pure zero-earcut `GraphicsLike` renderer for onboarding banner/spatial cues (`drawOnboardingCue`, `deferBanner`), right-bunker `"按住散热"` Cool Pad (`drawTouchCoolPad`), active touch-aim offset tether (`drawTouchAimTether`), and combat toast positioning (`COMBAT_A11Y_TOAST_Y = 836`). |
| **Scene Bridge** | `src/game/AshtideScene.ts` | `src/meta/index.ts`, `src/game/settlementFlow.ts`, `src/game/turretShowcase.ts`, `src/game/armoryShowcaseRenderer.ts`, `src/game/onboardingFlow.ts`, `src/game/touchControls.ts`, `src/game/onboardingTouchRenderer.ts`, `src/sim/index.ts`, Phaser 3.90 | Owns `MetaProgressionStore`, `TurretShowcaseController`, `OnboardingFlowController`, and `TouchInputTracker`; passes `metaStore.buildSimOptions()` to `createSimState()`; renders Settlement → Armory / Live Showcase → launch/resume flow; isolates `?stress=N` and dev-jump (`?tide=N` / `?turret=<id>`) runs; exposes `scene.getMetaStore()`, `scene.getRunSettlementViewState()`, `scene.getTurretShowcaseState()`, & `window.__ashtideTelemetry().meta`. |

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

export interface MetaSaveResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly primarySaved?: boolean;
  readonly backupSaved?: boolean;
}

export interface MetaLoadResult {
  readonly data: MetaSaveData;
  readonly status: MetaLoadStatus;
  readonly sourceVersion?: number;
  readonly readError?: string;
  readonly persistResult?: MetaSaveResult;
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
  readonly upgradeCards: readonly AnyUpgradeCardDef[];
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
- **Forward Compatibility & Default Batch-1 Pool (`resolveUnlockedUpgradeCards(unlockedCardIds, allCards = ALL_IMPLEMENTED_UPGRADE_CARDS)`)**:
  Defaults `allCards` to `ALL_IMPLEMENTED_UPGRADE_CARDS` (`20` base + `10` Batch-1 expansion = `30` cards), returning every card in `allCards` that is either **not gated** by `META_GATED_CARD_IDS` OR present in `unlockedCardIds`. On a fresh save (`STARTER_CARD_IDS`), this yields **26 unlocked cards** (`16` starter base + `10` Batch-1 expansion, 0 duplicates) while keeping the `4` `META_GATED_CARD_IDS` strictly locked until purchased (`30` cards once all 4 are bought). Passing `IMPLEMENTED_UPGRADE_CARDS` explicitly resolves the base-only pool (`16` starter / `20` full).

### Permanent Capped Bonuses (`META_BONUSES`)
| `MetaBonusId` | Name | Effect / Level | Max Level | Level Costs (Ash) | Track Sum |
| --- | --- | --- | ---: | --- | ---: |
| `hull_reinforce` | 壁垒补强 | `+6` max HP | 5 | `[20, 85, 125, 185, 260]` | `675` |
| `barrel_calibration` | 膛线定标 | `+2.5%` damage | 5 | `[22, 98, 145, 200, 290]` | `755` |
| `cooling_manifold` | 散热歧管 | `+3%` passive coolRate | 5 | `[20, 85, 125, 185, 260]` | `675` |
| `ash_salvage` | 灰烬收集器 | `+10%` end-of-run Ash | 4 | `[25, 115, 185, 275]` | `600` |

- **First-Run Unlock Pacing & Total Economy Invariant**: Lv.1 bonus costs (`20 / 22 / 20 / 25`) make 3 permanent upgrades immediately reachable after an early Run-1 Tide-4 defeat (`~22 Ash`: `壁垒补强 20`, `散热歧管 20`, `膛线定标 22`) and all 4 immediately reachable after a Run-1 Tide-5 defeat (`~27 Ash`, adding `灰烬收集器 25`), while preserving strictly monotonic curves, identical max-level stats (`+30 HP`, `+12.5%` damage, `+15%` coolRate, `+40%` Ash), identical per-track sums (`675 / 755 / 675 / 600` = `2,705` Ash), and the exact **`3,855 Ash` grand total** (`830` turrets + `320` cards + `2,705` bonuses).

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
- Future-schema archive key: `META_SAVE_FUTURE_BACKUP_KEY = 'ashtide.meta.save.future.bak'`
- Payload is wrapped in `{ v: 2, checksum: computeMetaChecksum(payload), payload }` where `computeMetaChecksum` computes a 32-bit FNV-1a hex digest over recursively key-sorted canonical JSON (`canonicalStringify`).

### Non-Destructive `SecurityError` Read-Error Guard
- Both `loadMetaSave(storage)` and `saveMetaSave(storage, data)` read all three keys (`META_SAVE_KEY`, `META_SAVE_BACKUP_KEY`, `META_SAVE_FUTURE_BACKUP_KEY`) inside guarded `tryGetItem` wrappers.
- If **both** primary and `.bak` fail to read (e.g., browser `SecurityError`), `loadMetaSave` returns fresh defaults with `status: 'fresh'` and `readError` populated, performing **zero writes**.
- If **any** of the 3 keys fails to read (`partialReadError`, including a `SecurityError` on `future.bak`), `loadMetaSave` surfaces `readError`, skips all self-heal / migration / archive writes (returning `persistResult: { ok: false, error: partialReadError, primarySaved: false, backupSaved: false }` on write paths), and `MetaProgressionStore` latches `readError` so subsequent mutations also refuse to overwrite storage (`store.getLastSaveResult().ok === false`) until `resetForTesting()`.
- In `saveMetaSave`, any read error on primary, `.bak`, or `future.bak` aborts immediately with `{ ok: false, error, primarySaved: false, backupSaved: false }` without modifying storage.

### Load & Failover Pipeline (`loadMetaSave(storage)`)
1. **Primary valid JSON + valid checksum (v2, `payload.schemaVersion >= 2`)** → sanitizes every field (including boolean sanitization on `onboarding` with auto-complete when `aimed && shiftedThrottle && pickedCard`) and returns `status: 'ok'`, `sourceVersion: 2`. When `rawBackup !== rawPrimary` (and no read error), archives any trusted enveloped future `.bak` into `META_SAVE_FUTURE_BACKUP_KEY` first (strict `> 0` precedence rule below), then heals `.bak` to match primary; if backup healing/archiving fails (e.g., `QuotaExceededError`), attaches `persistResult: { ok: false, error, primarySaved: true, backupSaved: false }`.
2. **Valid `v1` envelope (`v: 1`) AND `v0-in-v2` / `v1-in-v2` envelopes** → verified checksummed envelope where `v < 2` OR (`v === 2` with missing, corrupt non-numeric, or `< 2` payload `schemaVersion`/`version`) migrates all fields losslessly to canonical v2 with `sourceVersion = Math.min(v, payloadVersion)`, infers `onboarding` (all `true` when prior progress exists, else all `false`), persists canonical v2 to primary + `.bak`, and returns `{ data, status: 'migrated', sourceVersion, persistResult }`. The same `sourceVersion` calculation and canonical v2 rewrite applies when recovering `v0-in-v2` or `v1-in-v2` from `.bak`.
3. **Primary un-enveloped legacy v0 object** (when `.bak` does not hold a valid checksummed envelope; supports legacy aliases like `currency`/`ashBalance` → `ash`, `lifetimeAsh` → `totalAshEarned`, `unlockedTurrets` → `unlockedTurretIds`, `selectedTurret` → `selectedTurretId`, `unlockedCards` → `unlockedCardIds`, `bonuses` → `bonusLevels`, flat `runsCompleted`/`victories`/`bestTide`/`totalKills` → `stats`, `tutorialCompleted` → `onboarding`) → migrates via `migrateAndSanitizeMetaSave`, persists v2 envelope to primary + `.bak`, returns `{ data, status: 'migrated', sourceVersion, persistResult }`.
4. **Future schema (`v > 2` envelope, or un-enveloped `schemaVersion > 2` with salvaged valid fields)** → preserves every known field in-memory (`status: 'ok'`, `sourceVersion: v`) without wiping progress or downgrading primary / `.bak` to v2; mirrors primary verbatim into `.bak` only when `shouldMirrorFutureToBackup` passes (`compareFuturePrecedence(primary, backup) >= 0`).
5. **Primary missing / malformed JSON / tampered checksum** → attempts failover to `.bak`. If `.bak` passes verification, restores primary from `.bak` (migrating/persisting canonical v2 for `v <= 2`, or copying future `v > 2` `.bak` verbatim without downgrading) and returns `{ data, status: 'recovered_from_backup', sourceVersion, persistResult }`.
6. **Both primary & backup corrupted/tampered** → attempts best-effort partial field salvage from primary then `.bak` via `migrateAndSanitizeMetaSave` (rejects `NaN`/`Infinity`/negatives/garbage, clamps bonus levels and stats, guarantees starter `'ashrain'` & `STARTER_CARD_IDS`, sanitizes `onboarding` booleans and falls back to `tutorialCompleted` or progress heuristic), persists repaired v2 envelope, and returns `{ data, status: 'repaired_corrupt', sourceVersion, persistResult }`. **Never throws.**
7. **Neither primary nor `.bak` exists** → returns fresh default save (`onboarding` all `false`) with `status: 'fresh'` (leaving any existing `future.bak` untouched).

### Future-Schema Archive & Strict `> 0` `.bak` vs `future.bak` Precedence
- Before `saveMetaSave` writes a v2 envelope to primary & `.bak`, it selects the highest-precedence trusted future-schema payload (`v > 2`, preferring checksummed envelopes over un-enveloped objects, then higher version) and archives it verbatim into `META_SAVE_FUTURE_BACKUP_KEY = 'ashtide.meta.save.future.bak'`. If archiving fails (e.g., `QuotaExceededError`), `saveMetaSave` aborts before modifying primary or `.bak` (`{ ok: false, error, primarySaved: false, backupSaved: false }`).
- **Strict `> 0` `.bak` vs `future.bak` comparison**: both `saveMetaSave` (`selectFutureArchivePayload`) and `loadMetaSave` (v2 `.bak` self-heal) require `compareFuturePrecedence(backupFuture, archivedFuture) > 0` before `.bak` may replace an existing `future.bak`. A stale same-version `.bak` left over from a partial quota failure can therefore never overwrite a newer same-version `future.bak`, while a strictly higher version (e.g., `v100 > v99`) or an enveloped future `.bak` over an un-enveloped `future.bak` still promotes cleanly, and a fresh primary future save (`>= 0`) updates same-version `future.bak`.

### Disjoint Card-Set Priority Assembly (`collectValidCards`)
- During `migrateAndSanitizeMetaSave`, valid card IDs (`/^[a-z0-9][a-z0-9_-]{0,79}$/i`) are partitioned into three **disjoint** sets:
  1. `knownCardSet`: seeded with `STARTER_CARD_IDS`, plus any ID in `META_CARD_UNLOCK_BY_ID`.
  2. `canonicalCardSet`: non-meta-gated canonical cards present in `CARD_BY_ID` (recognized as valid migrated progress without falsely marking onboarding completed).
  3. `extraCardSet`: unknown well-formed card IDs (such as future expansion cards), capped at `MAX_UNLOCKED_CARDS = 256`.
- If `unlockedCardIds` contains no known/canonical card and legacy `unlockedCards` yields valid cards, the fallback `canonicalCardSet` / `extraCardSet` replace stale primary entries without leaking removed IDs.
- Final `unlockedCardIds` is assembled strictly in priority order **`knownCardSet → canonicalCardSet (CARD_BY_ID) → extraCardSet`** up to `MAX_UNLOCKED_CARDS = 256`, preserving canonical and future expansion cards cleanly while guaranteeing starter & meta-gated cards can never be starved.

### Write Safety & `persistResult` (`saveMetaSave(storage, data)`)
- Wraps all `storage.getItem` / `storage.setItem` calls in `try/catch` (handles `QuotaExceededError`, `SecurityError`, and restricted storage cleanly without throwing), returning `MetaSaveResult`: `{ ok: boolean; error?: string; primarySaved?: boolean; backupSaved?: boolean }`.
- Truthful partial-failure reporting: if primary writes succeed (`primarySaved: true`) but `.bak` hits `QuotaExceededError`, returns `{ ok: false, error, primarySaved: true, backupSaved: false }`.
- Callers inspect `persistResult` from `loadMetaSave` / `saveMetaSave`, or check `!store.getLastSaveResult().ok` on `MetaProgressionStore` (cached per store revision by `AshtideScene`'s internal `isMetaSaveFailed()` helper to surface non-blocking save-failure warnings across Armory, Settlement, and Showcase overlays).

---

## 5. `MetaProgressionStore` API (`src/meta/store.ts`)

```ts
const store = new MetaProgressionStore(optionalStorage);

store.revision: number // monotonic revision counter (alias: store.getRevision())
store.getState(): MetaSaveData
store.getLoadStatus(): MetaLoadStatus
store.getLastSaveResult(): MetaSaveResult
store.syncFromStorage(): boolean
store.getCatalogSnapshot(): MetaCatalogSnapshot

store.selectTurret(turretId: TurretId): MetaPurchaseResult
store.purchaseTurret(turretId: TurretId): MetaPurchaseResult
store.purchaseCard(cardId: string): MetaPurchaseResult
store.purchaseBonus(bonusId: MetaBonusId): MetaPurchaseResult

store.markOnboardingProgress(patch: Partial<MetaOnboardingState>): MetaSaveData
store.completeOnboarding(): MetaSaveData

store.settleRun(summary: Pick<RunSummary, 'outcome' | 'finalTide' | 'kills'>): RunAshSettlement
store.buildSimOptions(allCards?: readonly AnyUpgradeCardDef[]): ResolvedMetaSimOptions

const unsubscribe = store.subscribe((state, snapshot) => { /* re-render Hangar UI */ });
unsubscribe();

store.resetForTesting(overrides?: Partial<MetaSaveData>): MetaSaveData
```

### Multi-Tab Storage Sync (`syncFromStorage()` & `ExternalSyncOutcome.saveStatusChanged`)
- `store.syncFromStorage(): boolean` reconciles external tab writes without clobbering future-schema saves or throwing on restricted storage:
  - **O(1) steady-state fast path**: skips backup reads, JSON parsing, revision bumps, and subscriber calls whenever `META_SAVE_KEY` matches `lastSyncedRaw`.
  - **Monotonic merge & pending-op replay**: merges external v2/migrated saves via `mergeMonotonicMetaSave()` and replays bounded unsaved `pendingMutations` (preserving Ash conservation under `QuotaExceededError` / transient `SecurityError` so purchases are never duplicated or granted for free).
  - **Save-status transition notification (`ExternalSyncOutcome.saveStatusChanged`)**: returns `true` when external storage updates in-memory state; also bumps `revision` and notifies subscribers whenever `ExternalSyncOutcome.saveStatusChanged === true` (entering or clearing a `future_version_conflict`, including empty storage, equal-v2 restore, and early-return mutation paths) so UI save-warning badges refresh immediately with zero steady-state churn.

### Persistence Status Inspection (`getLastSaveResult()`)
- `store.getLastSaveResult(): MetaSaveResult` is the canonical public persistence-health accessor on `MetaProgressionStore` (returns a shallow copy of `{ ok, error?, primarySaved?, backupSaved? }`).
  - On startup, it reflects `loadMetaSave(storage)`: latched read errors (`readError`), migration/recovery/heal write status (`persistResult`), `{ ok: false, error: 'no_storage', primarySaved: false, backupSaved: false }` when `storage === null`, or `{ ok: true }`.
  - On every persisting mutation (`selectTurret`, `purchaseTurret`, `purchaseCard`, `purchaseBonus`, `markOnboardingProgress`, `completeOnboarding`, `settleRun`, `resetForTesting(overrides)`), it updates to the latest `saveMetaSave()` result (or keeps returning `{ ok: false, error: readError, primarySaved: false, backupSaved: false }` if a startup `readError` was latched).
  - Check `!store.getLastSaveResult().ok` to detect write/storage failures (there is no separate `isSaveFailed()` or `getLastPersistResult()` method on `MetaProgressionStore`; `AshtideScene` wraps `!this.getMetaStore().getLastSaveResult().ok` inside its private revision-cached `isMetaSaveFailed()` helper).
- `store.resetForTesting(overrides?)` clears `META_SAVE_KEY`, `META_SAVE_BACKUP_KEY`, and `META_SAVE_FUTURE_BACKUP_KEY`, resets `readError`, and re-initializes state/status cleanly.

### Default Batch-1 Expansion Pool & Forward Compatibility (`@tide-cards` / `@tide-core`)
- `store.buildSimOptions(allCards = ALL_IMPLEMENTED_UPGRADE_CARDS)` returns `ResolvedMetaSimOptions` (extending `CreateSimOptions`), filtering `allCards` through `resolveUnlockedUpgradeCards(this.state.unlockedCardIds, allCards)`. Any caller invoking `buildSimOptions()` with default arguments automatically receives the **26 unlocked starter cards** (`16` starter base + `10` Batch-1 expansion, 0 duplicates) with the `4` `META_GATED_CARD_IDS` excluded until purchased (`30` cards full), while explicit `buildSimOptions(IMPLEMENTED_UPGRADE_CARDS)` continues to resolve the `16` / `20` base-only pool.
- `CreateSimOptions.includeExpansionCards?: boolean` is supported on `src/sim/types.ts`, and save persistence (`storage.ts`'s `canonicalCardSet` / `extraCardSet` assembly) preserves future expansion card IDs losslessly across migrations.

---

## 6. Multi-Turret Sim Adapter (`src/sim/turretAdapter.ts`)

- `turretDefToSimSpec(def: TurretDef, bonuses?: TurretSpecBonuses): TurretSpec`
  - `pierce = Math.max(0, Math.trunc(def.stats.pierce) - 1)` (converts `tide-sys` total-hit count to `src/sim` extra-pierce count)
  - `spreadRad = (def.stats.spreadDeg * Math.PI) / 180 / 2` (converts full cone degrees to half-angle radians)
  - `coolRate = round2(def.stats.coolPerSec * (1 + coolRateBonusRatio))`
  - `overheatCoolRate = def.stats.overheatLockSec > 0 ? round2((HEAT_MAX * (1 - 0.25)) / def.stats.overheatLockSec) : DEFAULT_TURRET_SPEC.overheatCoolRate`
  - `damage = round2(def.stats.damage * (1 + damageBonusRatio))` (and scales `burnDps = round2(def.stats.burnDps * (1 + damageBonusRatio))` when `burnDps > 0`)
  - `projectileSpeed = def.stats.projectileSpeed`
- `turretDefToCreateSimOptions(def, bonuses?: TurretAdapterBonuses): AdaptedTurretSimOptions`
  - Returns `{ turretSpec, maxHp, clearHealAmount, baseArmorShred }` where `clearHealAmount = Math.max(0, def.hull.tideClearRepair - DEFAULT_TIDE_CLEAR_REPAIR)` so `src/sim` applies the exact `def.hull.tideClearRepair` on tide clear.
- Default `createSimState(seed)` without options remains 100% unchanged (`DEFAULT_TURRET_SPEC`, `DEFAULT_MAX_HP = 100`, `clearHealAmount = 0`, `cardMods.baseArmorShred = 0`).

---

## 7. `AshtideScene` Bridge & How `tide-juice` Can Upgrade the Hangar UI

### Public Scene Hooks
- `scene.getMetaStore(): MetaProgressionStore` — returns the live store instance bound to the scene.
- `scene.getRunSettlementViewState(): RunSettlementViewState | null` — returns the live end-of-run Settlement snapshot (including `roll` counters, `elapsedMs`/`durationMs`, `settlement`, `milestones`-derived unlock teaser/progress, and desktop/touch CTA/hint labels), or `null` outside `victory`/`defeat`.
- `scene.getTurretShowcaseState(): TurretShowcaseRenderState` — returns the current immutable render snapshot from `TurretShowcaseController.getRenderState()` (or frozen closed state with `open: false` when closed).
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
    showcaseOpen: boolean;
    lastRunAshEarned: number;
    settlementOpen: boolean;
    settlementRollMs: number;
    settlementRollComplete: boolean;
  }
  ```

### Settlement Presentation Contract (`src/game/settlementFlow.ts`)
Pure, framework-free module shared by `AshtideScene` and future `tide-juice` Settlement & Armory UI reskins:
- `SETTLEMENT_ROLL_DURATION_MS = 900`
- `computeSettlementRollDisplay(settlement, tideReached, kills, elapsedMs, durationMs = 900): RunSettlementRollDisplay`
  - Uses quadratic ease-out (`1 - (1 - p)^2`) with monotonic floor stepping for `tideReached` (`0 -> finalTide`), `kills` (`0 -> kills`), `ashEarned` (`0 -> totalAshEarned`), and `ashBalance` (`previousAsh -> newAshBalance`).
  - Snaps cleanly to exact final targets once `elapsedMs >= durationMs` (`complete === true`) so steady frames perform zero string churn.
- `formatAshBreakdownText(settlement: RunAshSettlement | null): string`
  - Formats `'潮次 +X · 击杀 +Y'`, appending `' · 通关 +Z'` when `victoryBonusAsh > 0` and `' · 收集器 ×M'` when `salvageLevel > 0` (`''` when `settlement === null`).
- `buildRunSettlementViewState(input: BuildRunSettlementViewInput): RunSettlementViewState` (type alias `RunSettlementViewInput`)
  - Accepts optional `milestones?: MetaUnlockMilestones | null`, `fallbackAshBalance?: number`, `isTouchMode?: boolean` (switches `quickRestartCtaLabel` and `secondaryHintText` to touch-native wording without PC key hints), and `isClimaxVictory?: boolean` (enables T20 Climax Victory presentation when true on a valid non-stress victory settlement: `titleText = CLIMAX_VICTORY_TITLE_TEXT` `'终烬崩落'`, `climaxSubtitleText = CLIMAX_VICTORY_SUBTITLE_TEXT` `'三律灰冠已覆灭 · 二十潮全清'`).
  - Produces the full presentation state (`active`, `isStressMode`, `outcome`, `elapsedMs`, `durationMs`, `runDurationMs`, `scrap`, `score`, `settlement`, `roll`, `isClimaxVictory`, `titleText`, `climaxSubtitleText`, `primaryCtaLabel`, `quickRestartCtaLabel` (`'[R] 再来一局'` desktop / `'再来一局'` touch / `''` stress), `secondaryHintText`, `ashBreakdownText`, `newBestBadgeText`, `hasAffordableUnlock`, `unlockTeaserText`, `unlockProgressRatio`).
- Armory card tile subtext & post-purchase guidance helpers (preventing mid-sentence truncation / single-line wrap overflow on `390×844` portrait viewports):
  - `ARMORY_CARD_TILE_MAX_WIDTH_PX = 214`, `ARMORY_CARD_CONCISE_TAGS` (4 canonical unlockable card tags)
  - `estimateCjk11PxWidth(text: string): number`, `estimateCjk12PxWidth(text: string): number`
  - `formatArmoryCardExclusionTag(excludedTurrets?: readonly TurretId[]): string`
  - `formatArmoryCardTileSubtext(input: ArmoryCardTileSubtextInput): string`
  - `ARMORY_POST_PURCHASE_NOTICE_MAX_WIDTH_PX = 448`
  - `formatArmoryPostPurchaseNotice(baseText: string, milestones: MetaUnlockMilestones | null | undefined, options?: ArmoryPostPurchaseNoticeOptions): string` — appends `' · 还可解锁 N 项'` when `affordableCount > 0` or `' · 点「出击」开战'` / `' · 轻点「出击」开战'` when `affordableCount === 0` with remaining unlocks, strictly when the combined line fits within `maxWidthPx` (default `448px` at 12px CJK width); returns `baseText` untouched during mid-run Armory (`isMidRun: true`), missing milestones, maxed Armory, or width overflow.

### Behavior Contract in `AshtideScene`
1. **Fresh boot & mode isolation**: starts directly in combat using `createSimState(seed, this.getMetaStore().buildSimOptions())` and surfaces the bottom-left Armory pill (`[H] 军械库` on desktop, or touch-native `军械库` when `touchTracker.isTouchModeActive()` is true).
   - **`?stress=N` mode**: bypasses `metaOptions` completely (calls `createStressSimState(seed, stressTargetCount)`), along with Armory pill/overlay, Turret Showcase, Onboarding, and Settlement Ash rewards.
   - **Dev-jump mode** (`?tide=N` with `N >= 2` or `?turret=<id>`, parsed via `parseSceneQueryConfig`): still spreads saved permanent meta bonuses from `buildSimOptions()` into `createSimState()` — overriding the turret via `turretDefToCreateSimOptions` (preserving `damageBonusRatio`, `coolRateBonusRatio`, `maxHpBonus`) when `?turret=<id>` is set, and/or setting `startTide` + `upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS` when `?tide=N` is set — while bypassing Armory pill/overlay, Turret Showcase, Onboarding, and Settlement Ash rewards.
2. **`run_end` (`victory` / `defeat`)**: settles Ash strictly once per run via `hasSettledCurrentRun` guard, resets `settlementRollMs = 0`, and displays the rolling Settlement screen (`抵达潮次`, `击杀灰者`, `灰烬收益 +X（累计 Y）`, Ash breakdown, `新纪录！` badge, and unlock milestone progress bar) with both `"前往军械库"` (`SETTLEMENT_CTA_BTN`) and 1-tap quick-restart (`SETTLEMENT_QUICK_RESTART_BTN`, `quickRestartCtaLabel`), where solid primary amber follows `hasAffordableUnlock` (Armory CTA primary when an unlock is affordable; Quick Restart primary when none is affordable).
3. **Settlement → Armory transition**:
   - **Desktop (`!useTouchHit`)**: clicking `SETTLEMENT_CTA_BTN` or anywhere on the canvas — or pressing `Enter` / `Space` — (after `endCooldownMs = 300ms`) calls `openArmoryFromSettlement()`, snapping the rolling counter and engaging `ARMORY_SETTLEMENT_INPUT_LOCK_MS = 240` to prevent double-click pass-through purchases or accidental launches.
   - **Touch mode (`useTouchHit`)**: **only** tapping `SETTLEMENT_CTA_BTN` (`{ x: 100, y: 556, w: 340, h: 48 }`) calls `openArmoryFromSettlement()`; tapping elsewhere on the canvas snaps `settlementRollMs = SETTLEMENT_ROLL_DURATION_MS` without entering Armory.
   - **Keyboard shortcuts**: pressing `[H]` during Settlement (immediate) routes through `toggleArmory() → openArmoryFromSettlement()` with the same `ARMORY_SETTLEMENT_INPUT_LOCK_MS = 240` lock; pressing `[R]` remains a quick-restart shortcut. In stress/dev-jump mode, clicking the canvas or pressing `[R]` restarts immediately without entering the Armory.
4. **Armory toggle (`[H]` or clicking the Armory pill)**: pauses simulation ticks, invokes `touchTracker.beginModalSession(nowMs)`, clears buffered inputs, resets hitstop, and zeroes camera shake (`cameraShake.reset()`, `cameras.main.setScroll(0, 0)`). Pointer entry from the Armory pill uses `ARMORY_POINTER_INPUT_LOCK_MS = 180`. Mid-run Armory supports resuming the paused run (`closeArmoryResumeRun` via `"返回战斗"` / `Esc` / `H`) as well as two-step confirm restart (`requestArmoryLaunch` → `"放弃重开"` / `"确认重开"`), while post-settlement Armory launches directly via `closeArmoryAndLaunch`.
5. **Save-failure visibility & Turret Showcase triggers**: when `!store.getLastSaveResult().ok`, `AshtideScene` surfaces non-blocking save-failure notices across Armory (`灰烬 X · 保存失败`), Settlement, and Showcase overlays (cached per store revision with zero steady-frame allocations). Unlocking a turret via pointer auto-opens `TurretShowcaseController` in `'unlock'` mode; clicking `ARMORY_PREVIEW_BTN` (`试射当前炮`) opens it in `'preview'` mode for `selectedTurretId`.

### Upgrading to a Full Industrial Hangar UI (`tide-juice` Recipe)
1. Subscribe to `const unsub = scene.getMetaStore().subscribe((_state, snapshot) => renderHangar(snapshot))` and unsubscribe on `SHUTDOWN`/`DESTROY`.
2. Render turrets from `snapshot.turrets` (using `entry.def.personality`, `entry.def.strengths`, `entry.def.weaknesses`, `entry.def.stats` or `computeTurretStatBars(entry.def)` for stat bars/badges), cards from `snapshot.cards`, and permanent bonuses from `snapshot.bonuses`.
3. Wire UI buttons directly to `store.selectTurret(id)`, `store.purchaseTurret(id)`, `store.purchaseCard(id)`, and `store.purchaseBonus(id)` — every action validates Ash, updates persistence with checksum + `.bak` mirror + `future.bak` protection, and triggers subscribers automatically.
4. Surface `snapshot.loadStatus` subtly when `'migrated' | 'recovered_from_backup' | 'repaired_corrupt'` and check `!store.getLastSaveResult().ok` to warn players non-destructively when browser storage cannot be written.
5. Keep all Hangar overlay geometry earcut-free (`fillRect` + `fillTriangle` / `drawRectBorderFast`, zero `fillCircle`/`arc`/`fillRoundedRect`/`strokePath`) and destroy any added Phaser display objects/listeners on `SHUTDOWN`/`DESTROY`.

---

## 8. Live 6-Turret Showcase Contract (`src/game/turretShowcase.ts`, `src/game/armoryShowcaseRenderer.ts`)

Both modules are **100% pure (zero Phaser or DOM imports)** so the miniature live firing range can run identically in unit tests, `AshtideScene`, or a custom `tide-juice` Hangar modal.

### 8.1 Pure Firing-Range Simulation (`src/game/turretShowcase.ts`)

#### Exported Geometry, Timing & WCAG Constants
- `SHOWCASE_MODAL_RECT = { x: 32, y: 122, w: 476, h: 724 }`
- `SHOWCASE_LANE_RECT = { x: 52, y: 214, w: 436, h: 326 }`
- `SHOWCASE_TURRET_X = 270`, `SHOWCASE_TURRET_Y = 506`
- `SHOWCASE_LAUNCH_BTN = { x: 52, y: 766, w: 210, h: 48 }`
- `SHOWCASE_CLOSE_BTN = { x: 278, y: 766, w: 210, h: 48 }`
- `SHOWCASE_AIM_MIN_ANGLE = -Math.PI + 0.25`, `SHOWCASE_AIM_MAX_ANGLE = -0.25`
- `SHOWCASE_MANUAL_AIM_HOLD_MS = 2400` (duration pointer drag/tap overrides autonomous aim sweep)
- `SHOWCASE_DUMMY_RESPAWN_MS = 550`
- `SHOWCASE_MAX_HIT_POPUPS = 12`
- `SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS = 350` — **WCAG 2.1 SC 2.3.1 compliance (`<= 2.86 Hz < 3.0 Hz`)**: limits full-bright muzzle flashes (`muzzleFlashAlpha = 1`) and per-dummy hit flashes (`flashAlpha = 1` or `0.55` burn) to at most once every `350ms` while preserving each turret's authentic high-cadence fire rate (shots during cooldown clamp to subtle `0.25` muzzle / `0.22` dummy flash alpha).

#### Pure Helpers & 60Hz Zero-Alloc Pooling
- `getDeliveryBadgeText(delivery: TurretDelivery): string` — returns canonical Chinese delivery tags (`rapid_stream` → `'高速弹幕'`, `pierce_slug` → `'重穿击退'`, `breach_scatter` → `'五霰爆散'`, `escalating_lance` → `'递升穿甲'`, `delayed_mortar` → `'延时焦区'`, `returning_blade` → `'悬停折返'`).
- `computeTurretStatBars(def: TurretDef): readonly TurretStatBar[]` — computes 4 normalized stat bars in `[0.12, 1.0]` across all 6 canonical turrets (`单发威力`, `倾泻射速`, `贯穿 / 范围`, `散热控温`).
- `createTurretShowcaseRenderScratch(): TurretShowcaseRenderScratch` — allocates a reusable mutable snapshot container registered in a `WeakMap` of pre-allocated element pools (`4` dummies, `48` projectiles, `4` burnZones, `16` rings, `64` sparks, `12` hitPopups) for zero-GC 60Hz fills.

#### `TurretShowcaseController` API
```ts
const showcase = new TurretShowcaseController();
const scratch = createTurretShowcaseRenderScratch();
const audioCues: ShowcaseAudioCue[] = [];

showcase.open(turretId: TurretId, mode: ShowcaseMode): void // ShowcaseMode = 'unlock' | 'preview'
showcase.close(): void
showcase.isOpen(): boolean
showcase.getTurretId(): TurretId | null
showcase.getMode(): ShowcaseMode
showcase.getTurretDef(): TurretDef | null
showcase.getStatBars(): readonly TurretStatBar[]

showcase.setManualAim(x: number, y: number): void
showcase.clearManualAim(): void

// 60Hz zero-allocation hot path:
showcase.stepInto(dtMs: number, outCues: ShowcaseAudioCue[]): readonly ShowcaseAudioCue[]
showcase.fillRenderState(out: TurretShowcaseRenderScratch): TurretShowcaseRenderState

// Convenience allocating snapshots (for tests / scene public getter):
showcase.step(dtMs: number): readonly ShowcaseAudioCue[]
showcase.getRenderState(): TurretShowcaseRenderState
```
- **60Hz Zero-Allocation Pooling**: `stepInto(dtMs, outCues)` clamps `dtMs <= 50ms`, recycles pre-allocated internal free pools for projectiles (`48`), burn zones (`4`), rings (`16`), sparks (`64`), hit popups (`12`), cached damage-number strings (`0..512`), and pooled `ShowcaseAudioCue` slots (`'fire' | 'hit' | 'mortar_detonate' | 'blade_phase'`). `fillRenderState(scratch)` writes in-place into `scratch`'s `WeakMap`-backed pools and explicitly clears optional mortar/blade fields on recycled slots when switching turrets.
- **`tidereel` (`returning_blade`) Single-Reset Parity**: mirrors `src/sim/engine.ts` blade hit semantics across all three phases (`outbound → hover (450ms) → return` on an alternating flank arc of `58px`). `hitIds` and `piercedCount` stay intact across `outbound → hover` (sweeping un-hit dummies during hover without double-hitting already-struck targets), then perform a **single reset** on the `hover → return` transition (`hitIds.length = 0`, `pierceLeft = maxPierceLeft`, `piercedCount = 0`) with empowered `def.stats.returnDamageMult` (`1.34×`) return hits — guaranteeing 2 total hits on an apex dummy rather than 3.
- **Direct Visual Renderer Interop**: `TurretShowcaseRenderState.projectiles` (`DeliveryProjectileSnapshot[]`) and `burnZones` (`BurnZoneSnapshot[]`) feed straight into `drawTurretBarrelProfile`, `drawDeliveryProjectile`, and `drawBurnZone` in `src/render/turretVisuals.ts`.

### 8.2 Pure Armory & Showcase Renderer (`src/game/armoryShowcaseRenderer.ts`)

All functions draw strictly with `GraphicsLike` (`fillRect` + `fillTriangle`, **zero earcut**, **zero `strokePath`**, WCAG 1.4.11 `>= 3.0:1`, and flash-monotonic `0% <= 50% <= 100%`):
- **Layout & Color Constants**:
  - `SETTLEMENT_BREAKDOWN_Y = 374`
  - `SETTLEMENT_NEW_BEST_BADGE = { x: 374, y: 312, w: 96, h: 24 }`
  - `SETTLEMENT_MILESTONE_BAR = { x: 100, y: 529, w: 340, h: 22 }`
  - `ARMORY_PREVIEW_BTN = { x: 396, y: 142, w: 112, h: 34 }` — right-aligned `"试射当前炮"` Armory button clearing the header divider (`y=138`), turret section title (`x=32..280`), and turret grid (`y=190`).
  - `ARMORY_UNLOCK_PULSE_DURATION_MS = 420`
  - `SHOWCASE_VEIL_RECT = { x: 0, y: 66, w: 540, h: 840 }`
  - `SHOWCASE_STAT_BAR_AREA = { x: 52, y: 632, w: 436, h: 112 }`
  - `ARMORY_SHOWCASE_COLORS` — shared WCAG-verified palette tokens.
- **Exported Pure Draw Functions**:
  - `getShowcaseStatBarRect(index: number): ShowcaseStatBarRect` — zero-GC precomputed 2×2 stat-bar slot geometry (`0..3`).
  - `drawRectBorderFast(g, x, y, w, h, thickness, color, alpha): void` — pure 4-`fillRect` border trim.
  - `drawSettlementMilestoneExtras(g, input: SettlementMilestoneExtrasInput): void` — renders `新纪录！` badge and unlock milestone bar (`1.4 Hz` pulse when affordable).
  - `drawArmoryPreviewButton(g: GraphicsLike, flashEnabled: boolean, flashIntensity = 1): void` — renders `ARMORY_PREVIEW_BTN` with WCAG `>= 3.0:1` trim, amber left accent bar, and flash-monotonic top highlight.
  - `drawArmoryUnlockPulse(g, rect: Rect, progress01, flashEnabled, flashIntensity): void` — renders the `420ms` celebratory border & outer halo pulse on newly unlocked Armory slots.
  - `drawTurretShowcaseModal(g, state: TurretShowcaseRenderState, opts: ShowcaseModalRenderOptions): void` — renders the full 10-layer modal in Painter's order (veil → chassis + `1.35 Hz` unlock corner brackets → lane → clipped burnZones → dummies → turret + muzzle → clipped projectiles → 12-gon rings & sparks → 2×2 stat bars → `SHOWCASE_LAUNCH_BTN` / `SHOWCASE_CLOSE_BTN`).

---

## 9. First-30s Onboarding & Mobile Portrait Touch Contract

All three modules (`src/game/onboardingFlow.ts`, `src/game/touchControls.ts`, `src/game/onboardingTouchRenderer.ts`) are **100% pure (zero Phaser or DOM imports)**.

### 9.1 First-30s Live Onboarding State Machine (`src/game/onboardingFlow.ts`)

#### Constants
- `DEFAULT_ONBOARDING_PROGRESS = { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false }`
- `ONBOARDING_AIM_MOVE_THRESHOLD_PX = 48`
- `ONBOARDING_AIM_TIMEOUT_MS = 9000`, `ONBOARDING_THROTTLE_TIMEOUT_MS = 16000`
- `ONBOARDING_CONFIRM_STEP_MS = 1100`, `ONBOARDING_CONFIRM_DONE_MS = 1200`
- `ONBOARDING_MAX_PROMPT_CHARS = 22`
- WCAG 2.1 SC 2.3.1 pulse & guide timing: `ONBOARDING_PULSE_HZ = 1.5` (`< 2.0 Hz`), `ONBOARDING_PULSE_STEADY_ALPHA = 0.58`, `ONBOARDING_PULSE_FLASH_BOOST = 0.04`, `ONBOARDING_PULSE_SWING_ALPHA = 0.3`, `ONBOARDING_AIM_GUIDE_HZ = 0.75`, `ONBOARDING_AIM_GUIDE_AMPLITUDE_PX = 56`.

#### 3-Step Non-Blocking State Machine (`OnboardingFlowController`)
```ts
const onboarding = new OnboardingFlowController({
  initialProgress: MetaOnboardingState, // OnboardingProgressSnapshot
  disabled?: boolean,
});
const viewScratch = createOnboardingViewScratch();

onboarding.step(dtMs: number, phase: SimPhase): boolean // strictly zero-allocation
onboarding.recordAimMove(aimX: number, aimY: number): OnboardingProgressPatch | null
onboarding.recordHit(kills?: number): OnboardingProgressPatch | null
onboarding.recordKills(kills: number): OnboardingProgressPatch | null
onboarding.recordThrottleChange(): OnboardingProgressPatch | null
onboarding.recordRedlineEntered(): OnboardingProgressPatch | null
onboarding.recordCardPicked(): OnboardingProgressPatch | null
onboarding.recordRunEnded(info?: OnboardingRunEndInfo): OnboardingProgressPatch | null
onboarding.resetForNewRun(): void

onboarding.hasPendingPatch(): boolean
onboarding.consumePendingPatch(): OnboardingProgressPatch | null
onboarding.consumeStepCompletedCue(): boolean
onboarding.getViewState(input: OnboardingViewInput, out?: MutableOnboardingViewState): OnboardingViewState
```
1. **Step 1 — `'aim'` (`1/3`, `cueTarget: 'road_aim'`)**: completes when cumulative aim travel reaches `>= 48px` (`recordAimMove`) **and** a hit/kill lands (`recordHit` / `recordKills`), or automatically via the `9000ms` live `'combat'` timeout fallback in `step()`.
2. **Step 2 — `'throttle_redline'` (`2/3`, `cueTarget: 'throttle_bar'`)**: completes on `recordThrottleChange()` or `recordRedlineEntered()`, or automatically via the `16000ms` live `'combat'` timeout fallback.
3. **Step 3 — `'pick_card'` (`3/3`, `cueTarget: 'upgrade_cards'`)**: surfaces during `phase === 'upgrade'` whenever `!pickedCard`; completes on `recordCardPicked()`. Picking a Tide 1 card before finishing Step 1/2 saves `pickedCard: true` while keeping the earlier step active for Tide 2.
4. **Veteran Skip & Run-End Fast-Forward**:
   - Veterans with `initialProgress.completed === true` (including saves migrated with existing runs/unlocks/Ash) boot directly in `'done'` with zero banners.
   - `recordRunEnded({ finalTide, kills })`: if `pickedCard` is already `true`, completes onboarding; otherwise if `finalTide >= 2 || kills >= 10`, marks `aimed` and `shiftedThrottle` done so Run 2 jumps straight to `'pick_card'`.
5. **Dev-Jump & Stress Isolation**:
   - `AshtideScene` constructs `OnboardingFlowController` with `disabled: true` whenever `stressTargetCount > 0` (`?stress=N`) or `isDevJumpMode()` (`?tide=N` / `?turret=<id>`). When `disabled`, every `step()`/`record*()` is a no-op, `getStep()` returns `'done'`, `getViewState()` hides all cues, and `flushOnboardingPersistPatch()` never writes to `MetaProgressionStore`.
6. **Desktop vs Touch Copy**: `getViewState({ phase, isTouchMode, visualTimeMs, flashEnabled, flashIntensity }, out)` switches prompts seamlessly between desktop and touch copy (e.g. `'移动瞄准 · 自动开火'` vs `'按住屏幕拖动瞄准 · 自动开火'`, `'滚轮/Q·E 换档 · 红线区 +45%伤'` vs `'点下方 -/+ 换档 · 红线区 +45%伤'`, `'点击或按 1/2/3 选卡 · 立刻改写打法'` vs `'轻点一张卡片 · 立刻改写打法'`).

### 9.2 Mobile Portrait Touch & Hybrid Input (`src/game/touchControls.ts`)

#### Frame-0 Coarse-Pointer Auto-Detection (`detectInitialTouchMode(env)`)
- `detectInitialTouchMode(env?: TouchDeviceProbeEnv | null): boolean` probes `env.matchMedia('(pointer: coarse)')` and `env.matchMedia('(pointer: fine)')`:
  - Returns `true` when `coarse === true && fine !== true` (phones/tablets boot directly into touch mode on Frame 0 before the first tap, immediately surfacing the right-bunker Cool Pad, touch onboarding copy, and touch-native `'军械库'` pill).
  - Returns `false` when `fine === true` (desktops and hybrid coarse+fine touchscreen laptops stay in desktop mode until an actual touch event arrives).
  - Falls back to `maxTouchPoints > 0 && innerWidth > 0 && innerWidth <= 900` only when `matchMedia` is absent, throws, or yields an inconclusive result.
- In `AshtideScene.create()`, `initTouchTrackerForEnvironment()` passes `window.matchMedia`, `maxTouchPoints`, and `innerWidth` into `detectInitialTouchMode`, initializes `new TouchInputTracker({ initialTouchMode })`, and seeds `recordTouchActivity(nowMs)` when starting in touch mode.

#### Exported Constants & Hit-Testing Helpers
- `TOUCH_AIM_OFFSET_Y = -42` — upward finger-clearance offset (`computeTouchAimPoint`) clamped inside `[TOUCH_AIM_MIN_X, TOUCH_AIM_MAX_X]` (`ROAD_LEFT - 12 .. ROAD_RIGHT + 12`) × `[TOUCH_AIM_MIN_Y, TOUCH_AIM_MAX_Y]` (`TOP_ENGAGE_Y .. DEFENSE_LINE_Y - 12`).
- `TOUCH_COOL_PAD_RECT = { x: 420, y: 846, w: 106, h: 46 }` with `TOUCH_COOL_PAD_SLOP_X = 6`, `TOUCH_COOL_PAD_SLOP_Y = 7` (expands hit zone to `118×60` logical px / `~85×43` CSS px on `390×844` via `hitTestTouchCoolPad`).
- `TOUCH_ARMORY_PILL_HIT_RECT = { x: 8, y: 842, w: 108, h: 42 }` (`hitTestTouchArmoryPill`), expanding `ARMORY_PILL` (`{ x: 14, y: 852, w: 94, h: 28 }`) while clearing `DEFENSE_LINE_Y` (`820`) and `TOUCH_BOTTOM_BAR_TOP_Y` (`906`).
- `TOUCH_SLOP_PX = 10`, `TOUCH_PILL_SLOP_X = 2`, `TOUCH_BOTTOM_BAR_PILL_SLOP_Y = 8`, `TOUCH_AUDIO_PILL_LEFT_X = 382`, `TOUCH_BOTTOM_BAR_TOP_Y = 906`.
- `TOUCH_UPGRADE_TAP_MAX_MOVE_PX = 28` (`isTouchTapWithinThreshold` guards touch card selection against accidental swipes).
- `TOUCH_MODE_MOUSE_EXIT_QUIET_MS = 500` — minimum quiet interval (ms) after the latest touch activity before sustained genuine mouse movement/click exits `touchMode`.
- `MAX_SUPPRESSED_POINTERS = 16` — strict FIFO cap on suppressed combat pointer IDs inside `TouchInputTracker`.
- Pure hit-testing helpers: `hitTestRectWithSlop`, `hitTestTouchCoolPad`, `hitTestTouchArmoryPill`, `hitTestTouchBottomBarPills`, `isInBottomBarBand` (`y >= 906`, captures missed taps on bottom-bar gaps as `'ui'` so aim never snaps downward), `getTouchThrottleHitRects`, `hitTestTouchThrottleControl`, `isTouchTapWithinThreshold`, `createTouchPointerMoveScratch`, `createTouchAimFingerScratch`.

#### `TouchInputTracker` Multi-Pointer Contract
- Tracks pointers independently by `pointerId` across three roles (`TouchPointerRole = 'aim' | 'cool' | 'ui'`):
  - Holding the right-bunker Cool Pad (`'cool'`) or tapping throttle/audio HUD controls (`'ui'`) never interrupts an active aiming finger (`'aim'`).
  - Simultaneous aim fingers queue secondary pointers and promote the next held finger smoothly on primary release.
- **`beginModalSession(nowMs?: number): void`**: called when entering upgrade, Armory, Settlement, or modal close transitions. Marks all currently held pointers (primary aim, secondary aim, cool, ui) as suppressed until lifted and newly pressed — preventing pass-through taps — clears `activeTouchPointerIds`, enforces FIFO cap `MAX_SUPPRESSED_POINTERS = 16` so dropped `pointerup` events never leak memory or block mouse exit, records touch activity when a touch pointer was suppressed, and preserves `isTouchModeActive()`.
- **Hybrid Mouse Exit (`recordTouchActivity(nowMs)`, `exitTouchModeOnMouse(nowMs, minQuietMs = TOUCH_MODE_MOUSE_EXIT_QUIET_MS)`)**: exits sticky `touchMode` back to desktop mouse hover aiming only when zero touch pointers / Cool Pad / touch aim fingers are active **and** `>= 500ms` have elapsed since the latest touch activity (filtering out browser-emulated synthetic mouse events fired right after taps).
- **`resetAllPointers()`**: clears held and suppressed pointers on focus loss / visibility change while preserving `isTouchModeActive()`.

### 9.3 Pure Onboarding & Touch Renderer & HUD Clearance (`src/game/onboardingTouchRenderer.ts`)

All functions render strictly with `GraphicsLike` (`fillRect` + `fillTriangle`, **zero earcut**, **zero `strokePath`**, WCAG 1.4.11 `>= 3.0:1` & 1.4.3 `>= 4.5:1`, flash-monotonic):
- **Layout Constants & Zero-Alloc Rect Accessors**:
  - `ONBOARDING_BANNER_RECT = { x: 86, y: 74, w: 368, h: 30 }` (clears top HUD `y=0..66`, upgrade header `y=131..165`, and Boss warning `y=166+`).
  - `ONBOARDING_BANNER_BOSS_Y = 118` — lowered top-banner Y when the Boss HP bar (`y=66..108`) owns the upper band; `getOnboardingBannerRect(bossBarActive)` and `getOnboardingStepBadgeRect(bossBarActive)` return precomputed frozen rects (`ONBOARDING_STEP_BADGE_WIDTH = 34`, `ONBOARDING_STEP_BADGE_HEIGHT = 20`).
  - `ONBOARDING_ROAD_GUIDE_Y = 470` (mid-highway Step 1 chevron cue).
  - `DEFAULT_THROTTLE_HIGHLIGHT_RECT = { x: 244, y: 912, w: 134, h: 42 }` (frames `[-]` / tier / `[+]` while clearing `[M]` at `x=382`).
  - `TOUCH_TETHER_DIAMOND_RADIUS = 5` (raw fingertip contact diamond half-extent).
  - `COMBAT_A11Y_TOAST_Y = 836` — exact vertical midpoint between the defense hazard stripe bottom (`y=826`) and `TOUCH_COOL_PAD_RECT.y` (`y=846`), guaranteeing `>= 2px` clearance above and below 16px combat accessibility toasts (`AshtideScene.syncA11yToastPosition()` relocates the toast to `y=894` while Armory is open).
  - `ONBOARDING_TOUCH_COLORS` — verified WCAG color tokens.
- **Tide Banner Deferral (`deferBanner` & `shouldDeferOnboardingBanner`)**:
  - `shouldDeferOnboardingBanner(tideBannerRemainingMs: number): boolean` returns `true` while `AshtideScene`'s tide/boss announcement banner owns the upper band (`bannerTimerMs > 0`).
  - When `OnboardingCueRenderInput.deferBanner` is `true`, `drawOnboardingCue(g, input)` suppresses the top-band onboarding banner and confirmation plates so they never collide with the tide banner, while **preserving** live spatial cues (`road_aim` chevrons, `throttle_bar` bracket, `upgrade_cards` rim). On entering `phase === 'upgrade'`, `AshtideScene` sets `deferBanner = false` and renders the cue above the upgrade veil on `overlayGfx`.
- **Boss HP Bar & Tide 20 Ashencrown Live Law Badge Clearance**:
  - Top Boss HP bar spans `y=66..108`; when Tide 20 Tidebringer #4 (Ashencrown) displays its Live Law Badge (`bossLawBadgeVisible`), the badge renders flush beneath the Boss HP bar at `y=109..129` (`x=52`, `w=436`, `h=20`).
  - **Tide banner, damage numbers, aim preview, and reticle** clear **both** the Boss HP bar (`y=66..108`) and Live Law Badge (`y=109..129`):
    - Tide banner center Y (`getBannerCenterY()`): `96` normal → `132` with Boss HP bar (`plateY=115..149`) → `153` with Boss HP bar + Live Law Badge (`plateY=136..170`).
    - Damage-number top bound (`syncDamageNumberTopBound`): `TOP_ENGAGE_Y - 8` (`66`) normal → `118` with Boss HP bar → `140` with Boss HP bar + Live Law Badge (plus clearance below any active tide/warning banner plate).
    - Aim-preview `clipTopY` / reticle floor: `clipTopY` shifts `74` → `114` (Boss bar) → `134` (Boss bar + Live Law Badge); reticle floor shifts `126`/`131` (Boss bar) → `146`/`151` (Boss bar + Live Law Badge).
  - **Onboarding banner** clears the Boss HP bar (`y=66..108`) on `856d273`: shifts to `ONBOARDING_BANNER_BOSS_Y = 118` when `bossBarActive` is true, defers via `shouldDeferOnboardingBanner` whenever a tide banner is visible, and clamps sweep callouts to `y >= 166` while `isBossOnboardingBannerActive()`.
- **Exported Pure Draw Functions**:
  - `drawOnboardingCue(g: GraphicsLike, input: OnboardingCueRenderInput): void`
  - `drawTouchCoolPad(g: GraphicsLike, input: TouchCoolPadRenderInput): void` (idle, active-held, and overheated styling + bottom heat gauge strip strictly inside `TOUCH_COOL_PAD_RECT`)
  - `drawTouchAimTether(g: GraphicsLike, finger: TouchAimFingerSnapshot | null, flashEnabled: boolean, flashIntensity: number): void` (`r=5` raw fingertip diamond + 3 evenly spaced upward guide ticks toward the `-42px` offset reticle)
