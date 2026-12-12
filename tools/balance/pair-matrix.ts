/**
 * Exhaustive Baseline + Single-Card + C(N, 2) Pair Synergy Matrix evaluator
 * for Ashtide (灰潮) balance verification & brainless auto-win detection.
 * Pure erasable TypeScript; executes directly under Node 26+.
 */

import { getCliArgs, isExecutedDirectly, setCliExitCode } from './cli-utils.ts';
import type { TurretId, UpgradeCardDef } from '../../src/data/types.ts';
import { hashString } from './rng.ts';
import { SKILL_PROFILES, simulateRun } from './sim.ts';
import type { SkillProfile } from './sim.ts';
import type { GameDataBundle } from './validate.ts';

export interface PairMatrixOptions {
  readonly data: GameDataBundle;
  /** Runs per (turret, combo) cell using common random seeds. Default 60. */
  readonly runsPerCell?: number;
  readonly baseSeed?: number;
  readonly profile?: SkillProfile;
}

export interface TurretComboCell {
  readonly turretId: TurretId;
  readonly excluded: boolean;
  readonly runs: number;
  readonly wins: number;
  readonly winRate: number;
  readonly avgTideReached: number;
}

export interface ComboRow {
  readonly key: string;
  readonly cardIds: readonly string[];
  readonly label: string;
  readonly byTurret: readonly TurretComboCell[];
  readonly meanWinRate: number;
  readonly meanAvgTide: number;
}

export interface PairRow extends ComboRow {
  readonly cardAId: string;
  readonly cardBId: string;
  /** pairMeanWinRate - max(cardASharedMeanWinRate, cardBSharedMeanWinRate) across shared eligible turrets. */
  readonly synergyLift: number;
  /** pairMeanAvgTide - max(cardASharedMeanAvgTide, cardBSharedMeanAvgTide) across shared eligible turrets. */
  readonly tideSynergyLift: number;
  readonly ranksFirstAllTurrets: boolean;
  readonly flaggedAutoWin: boolean;
  readonly flagReasons: readonly string[];
}

export interface TurretTrapFlag {
  readonly cardId: string;
  readonly cardLabel: string;
  readonly turretId: TurretId;
  readonly winRateDelta: number;
  readonly avgTideDelta: number;
}

export interface PairMatrixReport {
  readonly runsPerCell: number;
  readonly baseSeed: number;
  readonly profile: SkillProfile;
  readonly turretIds: readonly TurretId[];
  readonly baseline: ComboRow;
  readonly singles: readonly ComboRow[];
  readonly pairs: readonly PairRow[];
  readonly medianPairWinRate: number;
  readonly flaggedPairs: readonly PairRow[];
  readonly flaggedDeadSingles: readonly ComboRow[];
  readonly flaggedTurretTraps: readonly TurretTrapFlag[];
  readonly fingerprintHash: string;
}

function isCardExcludedForTurret(card: UpgradeCardDef, turretId: TurretId): boolean {
  return (
    card.draftPolicy.excludedTurrets !== undefined &&
    card.draftPolicy.excludedTurrets.includes(turretId)
  );
}

function computeMedian(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? 0;
  }
  const lo = sorted[mid - 1] ?? 0;
  const hi = sorted[mid] ?? 0;
  return (lo + hi) / 2;
}

function evaluateCombo(
  data: GameDataBundle,
  cards: readonly UpgradeCardDef[],
  label: string,
  runsPerCell: number,
  baseSeed: number,
  profile: SkillProfile,
): ComboRow {
  const cardIds = cards.map((c) => c.id);
  const byTurret: TurretComboCell[] = [];
  let eligibleTurretCount = 0;
  let winRateSum = 0;
  let avgTideSum = 0;

  for (const turret of data.turrets) {
    const excluded = cards.some((c) => isCardExcludedForTurret(c, turret.id));
    if (excluded) {
      byTurret.push({
        turretId: turret.id,
        excluded: true,
        runs: 0,
        wins: 0,
        winRate: 0,
        avgTideReached: 0,
      });
      continue;
    }

    let wins = 0;
    let tideSum = 0;
    for (let r = 0; r < runsPerCell; r++) {
      const res = simulateRun({
        data,
        turretId: turret.id,
        seed: baseSeed + r,
        profile,
        startingCardIds: cardIds,
        enableDraft: false,
      });
      if (res.won) {
        wins += 1;
      }
      tideSum += res.tideReached;
    }

    const winRate = wins / runsPerCell;
    const avgTideReached = tideSum / runsPerCell;
    byTurret.push({
      turretId: turret.id,
      excluded: false,
      runs: runsPerCell,
      wins,
      winRate,
      avgTideReached,
    });
    eligibleTurretCount += 1;
    winRateSum += winRate;
    avgTideSum += avgTideReached;
  }

  return {
    key: cardIds.length === 0 ? 'baseline' : cardIds.join('+'),
    cardIds,
    label,
    byTurret,
    meanWinRate: eligibleTurretCount > 0 ? winRateSum / eligibleTurretCount : 0,
    meanAvgTide: eligibleTurretCount > 0 ? avgTideSum / eligibleTurretCount : 0,
  };
}

export function runPairMatrix(options: PairMatrixOptions): PairMatrixReport {
  const { data } = options;
  const runsPerCell = options.runsPerCell ?? 60;
  const baseSeed = options.baseSeed ?? 20261129;
  const profile: SkillProfile = options.profile ?? 'tactical';

  if (!Number.isInteger(runsPerCell) || runsPerCell < 1) {
    throw new RangeError(`runPairMatrix: runsPerCell must be an integer >= 1, got ${runsPerCell}`);
  }
  if (!Number.isFinite(baseSeed)) {
    throw new RangeError(`runPairMatrix: baseSeed must be finite, got ${baseSeed}`);
  }

  const turretIds = data.turrets.map((t) => t.id);

  // 1. Baseline (0 cards)
  const baseline = evaluateCombo(data, [], 'Baseline (0 cards)', runsPerCell, baseSeed, profile);

  // 2. Singles
  const singles: ComboRow[] = [];
  const singleById = new Map<string, ComboRow>();
  for (const card of data.cards) {
    const row = evaluateCombo(data, [card], `${card.name} (${card.id})`, runsPerCell, baseSeed, profile);
    singles.push(row);
    singleById.set(card.id, row);
  }

  // 3. All C(N, 2) Pairs
  interface RawPair {
    readonly cardA: UpgradeCardDef;
    readonly cardB: UpgradeCardDef;
    readonly combo: ComboRow;
  }
  const rawPairs: RawPair[] = [];
  for (let i = 0; i < data.cards.length; i++) {
    const cardA = data.cards[i];
    if (cardA === undefined) {
      continue;
    }
    for (let j = i + 1; j < data.cards.length; j++) {
      const cardB = data.cards[j];
      if (cardB === undefined) {
        continue;
      }
      if (
        (cardA.draftPolicy.exclusiveGroup !== undefined &&
          cardA.draftPolicy.exclusiveGroup === cardB.draftPolicy.exclusiveGroup) ||
        (cardA.draftPolicy.conflictsWithCardIds?.includes(cardB.id) ?? false) ||
        (cardB.draftPolicy.conflictsWithCardIds?.includes(cardA.id) ?? false)
      ) {
        continue;
      }
      const exclA = cardA.draftPolicy.excludedTurrets ?? [];
      const exclB = cardB.draftPolicy.excludedTurrets ?? [];
      const hasSharedTurret = turretIds.some(
        (tid) => !exclA.includes(tid) && !exclB.includes(tid),
      );
      if (!hasSharedTurret) {
        continue;
      }
      const combo = evaluateCombo(
        data,
        [cardA, cardB],
        `${cardA.name} + ${cardB.name}`,
        runsPerCell,
        baseSeed,
        profile,
      );
      rawPairs.push({ cardA, cardB, combo });
    }
  }

  // Compute median pair win rate & per-turret maximum pair win rate
  const medianPairWinRate = computeMedian(rawPairs.map((p) => p.combo.meanWinRate));

  const maxWinRateByTurret = new Map<TurretId, number>();
  for (const turretId of turretIds) {
    let maxWr = -1;
    for (const p of rawPairs) {
      const cell = p.combo.byTurret.find((c) => c.turretId === turretId);
      if (cell !== undefined && !cell.excluded && cell.winRate > maxWr) {
        maxWr = cell.winRate;
      }
    }
    maxWinRateByTurret.set(turretId, maxWr);
  }

  const pairs: PairRow[] = [];
  for (const p of rawPairs) {
    const singleA = singleById.get(p.cardA.id);
    const singleB = singleById.get(p.cardB.id);
    const sharedTurretIds = p.combo.byTurret.filter((c) => !c.excluded).map((c) => c.turretId);
    const sharedSingleMean = (row: ComboRow | undefined, field: 'winRate' | 'avgTideReached'): number => {
      if (row === undefined || sharedTurretIds.length === 0) {
        return 0;
      }
      let sum = 0;
      let count = 0;
      for (const tid of sharedTurretIds) {
        const cell = row.byTurret.find((c) => c.turretId === tid);
        if (cell !== undefined && !cell.excluded) {
          sum += cell[field];
          count += 1;
        }
      }
      return count > 0 ? sum / count : 0;
    };
    const bestSingleWinRate = Math.max(
      sharedSingleMean(singleA, 'winRate'),
      sharedSingleMean(singleB, 'winRate'),
    );
    const bestSingleAvgTide = Math.max(
      sharedSingleMean(singleA, 'avgTideReached'),
      sharedSingleMean(singleB, 'avgTideReached'),
    );
    const synergyLift = p.combo.meanWinRate - bestSingleWinRate;
    const tideSynergyLift = p.combo.meanAvgTide - bestSingleAvgTide;

    let ranksFirstAllTurrets = turretIds.length > 0;
    for (const turretId of turretIds) {
      const cell = p.combo.byTurret.find((c) => c.turretId === turretId);
      const turretMax = maxWinRateByTurret.get(turretId) ?? -1;
      if (cell === undefined || cell.excluded || turretMax < 0 || cell.winRate < turretMax - 1e-9) {
        ranksFirstAllTurrets = false;
        break;
      }
    }

    const flagReasons: string[] = [];
    if (p.combo.meanWinRate - medianPairWinRate > 0.2) {
      flagReasons.push(
        `meanWinRate ${(p.combo.meanWinRate * 100).toFixed(1)}% exceeds median ${(medianPairWinRate * 100).toFixed(1)}% by >20pp`,
      );
    }
    if (ranksFirstAllTurrets && p.combo.meanWinRate > 0.85) {
      flagReasons.push(
        `ranks #1 on all ${turretIds.length} turrets simultaneously with meanWinRate ${(p.combo.meanWinRate * 100).toFixed(1)}% > 85%`,
      );
    }
    const dominantTurrets = p.combo.byTurret.filter((c) => !c.excluded && c.winRate >= 0.85);
    if (dominantTurrets.length > 0) {
      flagReasons.push(
        `single-turret auto-win >= 85% on ${dominantTurrets.map((c) => `${c.turretId}(${(c.winRate * 100).toFixed(0)}%)`).join(', ')}`,
      );
    }

    pairs.push({
      ...p.combo,
      cardAId: p.cardA.id,
      cardBId: p.cardB.id,
      synergyLift,
      tideSynergyLift,
      ranksFirstAllTurrets,
      flaggedAutoWin: flagReasons.length > 0,
      flagReasons,
    });
  }

  // Sort pairs by meanWinRate desc, then meanAvgTide desc, then key asc
  pairs.sort(
    (a, b) =>
      b.meanWinRate - a.meanWinRate ||
      b.meanAvgTide - a.meanAvgTide ||
      a.key.localeCompare(b.key),
  );

  const flaggedPairs = pairs.filter((p) => p.flaggedAutoWin);
  const flaggedTurretTraps: TurretTrapFlag[] = [];
  const flaggedDeadSingles = singles.filter((s) => {
    // Compare each single against the baseline across its eligible turrets only
    let baseWrSum = 0;
    let baseTideSum = 0;
    let eligibleCount = 0;
    for (const cell of s.byTurret) {
      if (cell.excluded) {
        continue;
      }
      const baseCell = baseline.byTurret.find((b) => b.turretId === cell.turretId);
      if (baseCell !== undefined) {
        baseWrSum += baseCell.winRate;
        baseTideSum += baseCell.avgTideReached;
        eligibleCount += 1;
        const wrDelta = cell.winRate - baseCell.winRate;
        const tideDelta = cell.avgTideReached - baseCell.avgTideReached;
        if (tideDelta <= -1.5 || wrDelta <= -0.15) {
          flaggedTurretTraps.push({
            cardId: s.key,
            cardLabel: s.label,
            turretId: cell.turretId,
            winRateDelta: wrDelta,
            avgTideDelta: tideDelta,
          });
        }
      }
    }
    if (eligibleCount === 0) {
      return false;
    }
    const baseWr = baseWrSum / eligibleCount;
    const baseTide = baseTideSum / eligibleCount;
    const wrDegraded =
      baseWr <= 0.02
        ? s.meanWinRate <= baseWr + 1e-9
        : s.meanWinRate < baseWr - 0.01 ||
          (s.meanWinRate <= baseWr + 1e-9 && s.meanAvgTide < baseTide - 0.35);
    return wrDegraded && s.meanAvgTide < baseTide - 0.15;
  });

  const fpLines: string[] = [
    `pair-matrix-v1|runs=${runsPerCell}|seed=${baseSeed}|profile=${profile}`,
    `base:${baseline.meanWinRate.toFixed(4)}:${baseline.meanAvgTide.toFixed(3)}`,
  ];
  for (const s of singles) {
    fpLines.push(`S:${s.key}:${s.meanWinRate.toFixed(4)}:${s.meanAvgTide.toFixed(3)}`);
  }
  for (const p of pairs) {
    const cells = p.byTurret.map((c) => `${c.turretId}=${c.winRate.toFixed(4)}/${c.avgTideReached.toFixed(2)}`).join(',');
    fpLines.push(`P:${p.key}:${p.meanWinRate.toFixed(4)}:${p.synergyLift.toFixed(4)}:${cells}`);
  }

  return {
    runsPerCell,
    baseSeed,
    profile,
    turretIds,
    baseline,
    singles,
    pairs,
    medianPairWinRate,
    flaggedPairs,
    flaggedDeadSingles,
    flaggedTurretTraps,
    fingerprintHash: hashString(fpLines.join('\n')),
  };
}

function fmtPct(v: number): string {
  return `${(v * 100).toFixed(1)}%`;
}

function fmtSignedPct(v: number): string {
  const pct = (v * 100).toFixed(1);
  return v >= 0 ? `+${pct}pp` : `${pct}pp`;
}

function fmtCell(cell: TurretComboCell | undefined): string {
  if (cell === undefined || cell.excluded) {
    return 'N/A';
  }
  return `${fmtPct(cell.winRate)} (T${cell.avgTideReached.toFixed(1)})`;
}

export function formatPairMatrixMarkdown(report: PairMatrixReport, elapsedMs?: number): string {
  const lines: string[] = [];
  const turretHeaders = report.turretIds.map((id) => `\`${id}\``).join(' | ');
  const turretAlign = report.turretIds.map(() => '---:').join(' | ');

  lines.push('## Ashtide Card Synergy Pair Matrix');
  lines.push('');
  lines.push(
    `- **Runs / Cell**: ${report.runsPerCell} | **Seed**: ${report.baseSeed} | **Profile**: \`${report.profile}\` | **Pairs Evaluated**: ${report.pairs.length}`,
  );
  lines.push(
    `- **Median Pair Win Rate**: ${fmtPct(report.medianPairWinRate)} | **Flagged Auto-Win Pairs**: ${report.flaggedPairs.length} | **Fingerprint**: \`${report.fingerprintHash}\`${elapsedMs !== undefined ? ` | **Elapsed**: ${elapsedMs.toFixed(0)}ms` : ''}`,
  );
  lines.push('');

  lines.push('### Baseline & Single-Card Benchmarks');
  lines.push('');
  lines.push(`| Loadout | ${turretHeaders} | Mean Win Rate | Mean Tide |`);
  lines.push(`| --- | ${turretAlign} | ---: | ---: |`);
  const benchRows: readonly ComboRow[] = [report.baseline, ...report.singles];
  for (const row of benchRows) {
    const cells = report.turretIds
      .map((tid) => fmtCell(row.byTurret.find((c) => c.turretId === tid)))
      .join(' | ');
    lines.push(
      `| ${row.label} | ${cells} | ${fmtPct(row.meanWinRate)} | ${row.meanAvgTide.toFixed(2)} |`,
    );
  }
  lines.push('');

  lines.push(`### All ${report.pairs.length} Pair Combinations`);
  lines.push('');
  lines.push(
    `| Pair | ${turretHeaders} | Mean WR | Mean Tide | WR Lift | Tide Lift | Auto-Win Flag |`,
  );
  lines.push(`| --- | ${turretAlign} | ---: | ---: | ---: | ---: | --- |`);
  for (const pair of report.pairs) {
    const cells = report.turretIds
      .map((tid) => fmtCell(pair.byTurret.find((c) => c.turretId === tid)))
      .join(' | ');
    const tideLiftStr =
      pair.tideSynergyLift >= 0
        ? `+${pair.tideSynergyLift.toFixed(2)}`
        : pair.tideSynergyLift.toFixed(2);
    const flagStr = pair.flaggedAutoWin ? `FLAG: ${pair.flagReasons.join('; ')}` : 'OK';
    lines.push(
      `| ${pair.label} (\`${pair.key}\`) | ${cells} | ${fmtPct(pair.meanWinRate)} | ${pair.meanAvgTide.toFixed(2)} | ${fmtSignedPct(pair.synergyLift)} | ${tideLiftStr} | ${flagStr} |`,
    );
  }
  lines.push('');

  lines.push('### Brainless Auto-Win Audit');
  lines.push('');
  if (report.flaggedPairs.length === 0) {
    lines.push('PASS: 0 pairs triggered the brainless auto-win criteria (>20pp above median OR #1 on all turrets with >85% WR OR single-turret >= 85% WR).');
  } else {
    lines.push(`WARN: ${report.flaggedPairs.length} pair(s) flagged for balance review:`);
    for (const pair of report.flaggedPairs) {
      lines.push(`- **${pair.label}** (\`${pair.key}\`): ${pair.flagReasons.join('; ')}`);
    }
  }
  lines.push('');
  lines.push('### Dead / Trap Single-Card Audit');
  lines.push('');
  if (report.flaggedDeadSingles.length === 0) {
    lines.push('PASS: 0 single cards performed strictly worse than 0-card baseline (<=0pp WR when baseWr<=2% or <-1pp WR, and <-0.15 Tide).');
  } else {
    lines.push(`WARN: ${report.flaggedDeadSingles.length} single card(s) underperformed 0-card baseline:`);
    for (const single of report.flaggedDeadSingles) {
      lines.push(
        `- **${single.label}**: Mean WR ${fmtPct(single.meanWinRate)}, Mean Tide ${single.meanAvgTide.toFixed(2)}`,
      );
    }
  }
  lines.push('');
  lines.push('### Per-Turret Negative-EV Trap Audit');
  lines.push('');
  if (report.flaggedTurretTraps.length === 0) {
    lines.push('PASS: 0 eligible (card, turret) cells regressed by >= 1.50 Tide or >= 15pp WR.');
  } else {
    lines.push(`WARN: ${report.flaggedTurretTraps.length} eligible (card, turret) cell(s) flagged as negative-EV traps:`);
    for (const trap of report.flaggedTurretTraps) {
      lines.push(
        `- **${trap.cardLabel}** on \`${trap.turretId}\`: WR ${fmtSignedPct(trap.winRateDelta)}, Tide ${trap.avgTideDelta.toFixed(2)}`,
      );
    }
  }

  return lines.join('\n');
}

function parseCliArgs(argv: readonly string[]): {
  runs: number;
  seed: number;
  profile: SkillProfile;
} {
  let runs = 60;
  let seed = 20261129;
  let profile: SkillProfile = 'tactical';

  for (const arg of argv) {
    if (arg.startsWith('--runs=')) {
      const val = Number(arg.slice('--runs='.length));
      if (!Number.isInteger(val) || val < 1) {
        throw new Error(`Invalid --runs value: ${arg}`);
      }
      runs = val;
    } else if (arg.startsWith('--seed=')) {
      const val = Number(arg.slice('--seed='.length));
      if (!Number.isFinite(val)) {
        throw new Error(`Invalid --seed value: ${arg}`);
      }
      seed = Math.trunc(val);
    } else if (arg.startsWith('--profile=')) {
      const val = arg.slice('--profile='.length);
      if (!(SKILL_PROFILES as readonly string[]).includes(val)) {
        throw new Error(`Invalid --profile value: ${val} (expected novice|tactical|ace)`);
      }
      profile = val as SkillProfile;
    }
  }

  return { runs, seed, profile };
}

async function runCli(): Promise<void> {
  const args = parseCliArgs(getCliArgs());
  const dataModule = await import('../../src/data/index.ts');
  const data: GameDataBundle = {
    turrets: dataModule.TURRETS,
    cards: dataModule.UPGRADE_CARDS,
    ashlings: dataModule.ASHLINGS,
    tides: dataModule.TIDES,
    tidebringers: dataModule.TIDEBRINGERS,
  };

  const t0 = performance.now();
  const report = runPairMatrix({
    data,
    runsPerCell: args.runs,
    baseSeed: args.seed,
    profile: args.profile,
  });
  const elapsedMs = performance.now() - t0;

  console.log(formatPairMatrixMarkdown(report, elapsedMs));
}

if (isExecutedDirectly(import.meta.url)) {
  void runCli().catch((err: unknown) => {
    console.error(err);
    setCliExitCode(1);
  });
}
