import { MARKET_STATE, OUTCOME } from "@/lib/presets";

/** Mirrors the RitualPredict.Market struct returned by getMarket / getMarkets. */
export type Market = {
  id: bigint;
  creator: `0x${string}`;
  question: string;
  oracleUrl: string;
  jsonPath: string;
  target: bigint;
  comparator: number;
  closeBlock: bigint;
  resolveBlock: bigint;
  scheduleId: bigint;
  totalYes: bigint;
  totalNo: bigint;
  state: number;
  outcome: number;
  attempts: number;
  observedValue: bigint;
  invalidReason: string;
};

export type MarketStateName = (typeof MARKET_STATE)[number];

export function stateName(market: Market): MarketStateName {
  return MARKET_STATE[market.state] ?? "Open";
}

export function outcomeName(market: Market): string {
  return OUTCOME[market.outcome] ?? "Unresolved";
}

export const isOpen = (m: Market) => m.state === 0;
export const isSettled = (m: Market) => m.state === 3 || m.state === 4;

/** Total staked across both sides. */
export const pool = (m: Market) => m.totalYes + m.totalNo;

/**
 * Share of the pool backing YES, as a percentage. With pari-mutuel odds this is
 * also the crowd's implied probability, so it is the only "price" that exists.
 */
export function yesShare(m: Market): number {
  const total = pool(m);
  if (total === 0n) return 50;
  return Number((m.totalYes * 10_000n) / total) / 100;
}

/**
 * What `stake` would return if `side` wins: stake * totalPool / winningPool.
 * Mirrors the contract's `_payout`, including the new stake in both totals.
 */
export function projectedPayout(
  m: Market,
  stake: bigint,
  side: "yes" | "no",
): bigint {
  if (stake <= 0n) return 0n;
  const winningPool = (side === "yes" ? m.totalYes : m.totalNo) + stake;
  const totalPool = pool(m) + stake;
  return (stake * totalPool) / winningPool;
}

/** Blocks until `target`, or 0 once it has passed. */
export function blocksUntil(target: bigint, current?: bigint): bigint {
  if (current === undefined) return 0n;
  return target > current ? target - current : 0n;
}

/**
 * Rough wall-clock estimate for a block count. Deadlines on this contract are
 * block numbers, so anything in seconds is an approximation by definition.
 */
export function approxSeconds(blocks: bigint, blockTimeMs?: bigint): number {
  if (!blockTimeMs || blockTimeMs === 0n) return 0;
  return Number((blocks * blockTimeMs) / 1000n);
}

export function formatDuration(totalSeconds: number): string {
  if (totalSeconds <= 0) return "now";
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = Math.floor(totalSeconds % 60);
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${s}s`;
  return `${s}s`;
}

/** The one-line rule a market settles on. */
export function ruleSummary(
  m: Market,
  comparatorLabel: Record<number, string>,
): string {
  return `${m.jsonPath} ${comparatorLabel[m.comparator] ?? "?"} ${m.target}`;
}
