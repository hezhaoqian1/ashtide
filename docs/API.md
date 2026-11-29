# 灰潮（Ashtide）· `src/sim` 对外契约（API）

本文档定义纯逻辑模拟核心 `src/sim/` 的稳定数据契约与协作边界，供系统内容组（`tide-sys`）与视听表现组（`tide-juice`）并行接入。

---

## 1. 工程与运行规范

- **TypeScript 配置**：Vite bundler 规范，`moduleResolution: "bundler"`、`allowImportingTsExtensions: true`、`noEmit: true`、`strict: true`（并启用 `noUncheckedIndexedAccess`、`noImplicitReturns`、`noFallthroughCasesInSwitch`、`noUnusedLocals`、`noUnusedParameters`）。
- **测试目录与并发**：所有单元测试统一放在 `tests/**/*.test.ts`，运行命令 `npm test`（`vitest run --maxWorkers=2`），环境为 `node`。
- **开发/预览端口**：`vite.config.ts` 固定 `host: '127.0.0.1'`、`strictPort: true`，默认端口 `16782`，支持环境变量 `PORT` 覆盖（例如 `PORT=16783 npm run dev`）。
- **中文与命名红线**：敌人统一称「灰者 / `Asher`」，波次统一称「潮 / `tide`」，严禁使用 `wave` 或僵尸类命名。

---

## 2. 单位与坐标系规范

| 维度 | 规范 | 常量 |
|---|---|---|
| 逻辑世界尺寸 | `540 × 960` 逻辑像素，原点 `(0, 0)` 在左上角，Y 轴向下 | `WORLD_WIDTH = 540`, `WORLD_HEIGHT = 960` |
| 公路与防线 | 公路水平区间 `[50, 490]`，防线 `y = 820`，炮台中心 `(270, 860)` | `ROAD_LEFT`, `ROAD_RIGHT`, `DEFENSE_LINE_Y`, `TURRET_X`, `TURRET_Y` |
| 固定时间步长 | `60 Hz`，单 tick `dt = 1 / 60 s`（`16.6667 ms`） | `TICK_RATE = 60`, `FIXED_DT`, `FIXED_DT_MS` |
| 速度 | 像素/秒（`px/s`） | — |
| 角度 | 弧度（`rad`），`0` 指向右，`-π/2` 指向上；瞄准输入先钳制 `aimY <= turret.y - 16`，最终扇区限位 `[-π + 0.16, -0.16]` | `MIN_AIM_ANGLE`, `MAX_AIM_ANGLE`, `AIM_Y_MIN_OFFSET = 16` |
| 热量 | `0 ~ maxHeat`（默认 `0 ~ 100`）；持续开火期间累积热量不散热，达到 `maxHeat` 进入过热锁定；仅在过热、主动停火（`holdFire: false`）或潮间休整（`1.6×`）时散热，过热后降至 `maxHeat * overheatUnlockRatio` 解锁 | `DEFAULT_TURRET_SPEC` |
| 硬度与闪白 | `hardness ∈ [0, 1]`（无甲无盾为 `0`）；受击闪白时长 `flashMs = Math.round(80 * (1 - hardness * 0.55))`（无甲 `80ms`，高甲/带盾更短，下限 `36ms`） | `BASE_HIT_FLASH_MS = 80`, `HIT_FLASH_HARDNESS_FACTOR = 0.55` |
| 碰撞判定 | 子弹采用连续扫掠线段-圆碰撞；新发射子弹首帧扫掠起点为炮台中心 `(turret.x, turret.y)` 防止贴脸穿模；仅对进入顶栏（`y = 66`）下方可视区（`y + radius > TOP_ENGAGE_Y = 74`）的灰者生效，避免屏幕外或顶栏下堵门秒杀 | `TURRET_MUZZLE_LENGTH = 34`, `TOP_ENGAGE_Y = 74` |

---

## 3. 核心入口函数

导出自 `src/sim/index.ts`：

- `createSimState(seed: number, options?: CreateSimOptions): SimState`
  - `CreateSimOptions`: `{ turretSpec?: TurretSpec; totalTides?: number; maxHp?: number; enableUpgrades?: boolean; tideProvider?: (tide: number) => TideConfig }`
    - `enableUpgrades` 默认 `true`：非终潮肃清后抽取 3 张确定性强化卡进入 `'upgrade'` 阶段；传 `false` 则保持纯潮汐休整/直切模式。
  - 注意：为保持 `SimState` 纯 JSON / `structuredClone` 可序列化，`createSimState` 通过内部 `WeakMap` 持有自定义 `tideProvider`。若对状态进行了克隆或反序列化，后续调用 `stepSim` 时请显式传入第三个参数 `tideProviderOverride`。
- `stepSim(state: SimState, input: SimInput, tideProviderOverride?: TideProvider): readonly SimEvent[]`
  - 常规战斗/休整阶段每调用一次推进严格 1 tick，并将本 tick 产生的离散事件写入 `state.lastEvents` 同时作为返回值返回。
  - 处于 `phase === 'upgrade'` 时：仅当 `input.selectedCardIndex` 为 `0 .. state.upgradeChoices.length - 1` 的合法整数时推进 1 tick，调用 `applyUpgradeCard` 应用所选强化卡并记录到 `appliedUpgrades`、清空 `upgradeChoices` 与场上残留弹体、重置炮台热量/过热/冷却/后坐力（若原先处于过热锁定则同步派发 `overheat(entered: false)`）、派发 `upgrade_picked` 并立刻开启下一潮；传入 `null` / `undefined` / 非法索引时保持暂停且不推进 `tick`。
- `hashSimState(state: SimState): string`
  - 返回 8 位十六进制 FNV-1a 状态哈希（`-0` 归一化为 `+0`，覆盖所有确定性状态字段，含强化与选卡状态）。
- `initRngState` / `nextUint32` / `nextFloat` / `nextRange`
  - 纯确定性 Mulberry32，直接读写 `state.rngState`。
- `UPGRADE_POOL` / `rollUpgradeChoices(state, count?)` / `applyUpgradeCard(state, cardId)` / `getUpgradeStackCount(state, cardId)`
  - 9 张 M0 确定性强化卡（覆盖 `炮体改造` / `弹道附加` / `生存` / `潮汐`），`rollUpgradeChoices` 基于 `state.rngState` 洗牌抽卡，`applyUpgradeCard` 校验叠层上限、即时生效并写入 `state.appliedUpgrades`（调用方无需重复推入）。
- `computeHardness(armor: number, shield: number): number` / `computeHitFlashMs(hardness: number): number`
- `HIGHWAY_LANES` / `SPRINTER_ASHER_SPEC` / `ARMORED_ASHER_SPEC` / `makeWardenSpec(tide)` / `getDefaultTideConfig(tideNumber: number): TideConfig` / `stepTideSpawner(state, events, tideProvider?)`

---

## 4. `SimInput` 契约

```ts
export interface SimInput {
  readonly aimX: number;                 // 逻辑世界坐标 X（0..540）
  readonly aimY: number;                 // 逻辑世界坐标 Y（0..960，内部钳位 <= turret.y - 16）
  readonly holdFire?: boolean;           // 默认 true（自动开火）；false 表示主动停火降温
  readonly selectedCardIndex?: number | null; // phase === 'upgrade' 时传入 0..upgradeChoices.length-1 选卡并开启下一潮
}
```

---

## 5. `SimState` 快照结构

`SimState` 为完整可序列化纯数据对象（无函数、无 DOM/Phaser 引用）：

```ts
export type SimPhase =
  | 'combat'
  | 'intermission'
  | 'upgrade'
  | 'boss_intro'
  | 'victory'
  | 'defeat';

export interface SimState {
  seed: number;
  rngState: number;
  tick: number;
  elapsedMs: number;              // 确定性经过时间：Math.round((tick * 1000) / 60)
  phase: SimPhase;
  world: {
    readonly width: number;
    readonly height: number;
    readonly roadLeft: number;
    readonly roadRight: number;
    readonly defenseLineY: number;
  };
  hp: number;                     // 防线当前耐久
  maxHp: number;                  // 防线最大耐久
  tide: number;                   // 当前潮次（1-based）
  totalTides: number;             // 总潮数（默认 20）
  tideProgress: number;           // 当前潮清理进度（0..1）
  tideState: TideState;           // 刷怪队列与潮间休整状态
  scrap: number;                  // 废料
  score: number;                  // 得分
  kills: number;                  // 总击杀灰者数
  turret: TurretState;            // 炮台位置、朝向、热量、过热、后坐力、规格
  ashers: Asher[];                // 场上存活灰者
  projectiles: Projectile[];      // 飞行中子弹
  enableUpgrades: boolean;        // 清潮后是否进入三选一强化（默认 true）
  appliedUpgrades: string[];      // 本局已应用的强化卡 ID 顺序列表
  killHeatRefund: number;         // 每次击杀灰者立刻返还的热量（杀烬急冷）
  clearHealAmount: number;        // 每次清潮（非终潮）额外修复的防线耐久（高危拆解）
  rewardMultiplier: number;       // 击杀废料奖励倍率（默认 1）
  upgradeChoices: readonly UpgradeChoiceView[]; // 'upgrade' 阶段填充 3 张候选卡，选卡后清空为 []
  summary: RunSummary | null;     // 局结束时填充
  nextEntityId: number;
  lastEvents: SimEvent[];
}
```

### 实体关键字段

- **`TurretState`**：`x, y, aimAngle, spec (TurretSpec，武器 ID 在 spec.id、热量上限在 spec.maxHeat), fireCooldown, heat, overheated, recoil, shotsFired`
- **`Asher`**：`id, kind, name, archetype, x, y, vx, vy, radius, hp, maxHp, shield, maxShield, armor, hardness, speed, contactDamage, reward, isBoss, formIndex, hitFlashMs`
- **`Projectile`**：`id, weaponId, x, y, prevX, prevY, vx, vy, radius, damage, isCrit, pierceLeft, piercedCount, hitIds, lifeTicks`
  - 说明：`isCrit` 在发射时经确定性 RNG 判定，`damage` 在 `isCrit === true` 时已乘以 `critMultiplier`。
- **`UpgradeChoiceView`**：`{ id, name, category, summary }`
- **`RunSummary`**：`{ outcome: 'victory' | 'defeat', finalTide, kills, score, scrap, elapsedMs }`

---

## 6. `SimEvent` 离散事件完整表

所有事件均包含 `type` 与 `tick: number`：

| `type` | 字段 | 触发时机与语义 |
|---|---|---|
| `fire` | `weaponId, muzzleX, muzzleY, angle, heatRatio` | 炮台完成一次齐射；`muzzleX/Y` 为视觉枪口坐标，`heatRatio ∈ [0, 1]` |
| `hit` | `targetId, x, y, damage, isCrit, shieldDamage, hpDamage, armorMitigated, hardness, piercedCount, angle, flashMs` | 子弹命中灰者；`x/y` 为扫掠首次撞击点，`damage` 为护甲减伤后总伤，`piercedCount` 首个目标为 `0`、穿透后递增，`flashMs` 驱动受击闪白时长 |
| `kill` | `targetId, kind, x, y, radius, angle, overkillDamage, isCrit, isBoss, isSplit, reward` | 灰者血量归零被击杀；`overkillDamage` 为溢出伤害，`isSplit` 标识裂生原型，`reward` 为乘算 `rewardMultiplier` 后的实际废料 |
| `overheat` | `entered: boolean` | `entered: true` 进入过热锁定；`entered: false` 冷却或击杀返热解锁可继续开火 |
| `turret_hit` | `targetId, damage, remainingHp, sourceX, sourceY` | 灰者越过 `defenseLineY`（或远吐命中防线）造成防线扣血 |
| `tide_start` | `tide, totalTides, isBossTide` | 新一潮开始（含第 1 潮初始化与选卡后开启下一潮） |
| `tide_clear` | `tide` | 当前潮全部灰者清零/结算完毕（非终潮同时结算 `clearHealAmount`） |
| `boss_spawn` | `bossId, name, formIndex, x, y` | `isBoss === true` 的执潮者生成 |
| `upgrade_offered` | `tide, choices` | 非终潮肃清且 `enableUpgrades === true` 时进入 `'upgrade'` 阶段，提供确定性抽取的候选强化卡 |
| `upgrade_picked` | `tide, cardId, cardName, choiceIndex` | 玩家提交合法 `selectedCardIndex` 并即时应用对应强化卡，随后立刻触发下一潮 `tide_start` |
| `run_end` | `outcome: 'victory' \| 'defeat', finalTide, kills, score` | 防线归零失守或全部潮次肃清时触发，同时写入 `state.summary` |

---

## 7. 多组协作边界与严禁事项

### 面向 `tide-sys`（建议目录 `src/data/`）
- 通过 `CreateSimOptions.turretSpec`、`CreateSimOptions.tideProvider`、以及 `AsherSpec` / `TideConfig` / `UpgradeChoiceView` 扩展六炮型、12 种灰者、20 潮曲线与 60 张强化卡。
- 所有数据定义与构筑计算若进入 `src/sim/`，**必须 100% 确定性**，所有随机抽取统一调用 `src/sim/rng.ts`。

### 面向 `tide-juice`（建议目录 `src/render/`、`src/ui/`、`src/audio/`）
- **单向只读消费**：表现层只读取 `SimState` 快照与 `stepSim` 返回的 `SimEvent[]`，绝不直接修改 `SimState` 字段。
- **顿帧（Hitstop）仅存在于渲染层**：主循环限制 `rawDt = Math.min(delta, 50)`；顿帧期间只扣 `hitstopMs`，绝不向固定步长 `accumulator` 累加，并配合冷却闸门防止连发卡顿。
- **零外部素材**：全部视觉由代码绘制，全部音效由 WebAudio 实时合成；高频飘字与粒子使用固定上限对象池复用。

### `src/sim/` 绝对禁令（由 `tests/architecture.test.ts` 自动守护）
1. 禁止任何 `phaser` import 或引用。
2. 禁止使用 `window`、`document`、`Canvas`、`Math.random`、`Date.now`、`performance.now`。
3. 禁止在核心状态中挂载不可序列化的闭包或外部可变单例。
