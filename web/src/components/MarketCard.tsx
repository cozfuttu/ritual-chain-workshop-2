"use client";

import { useState } from "react";
import { parseEther } from "viem";
import { useAccount, useReadContract } from "wagmi";
import { predictAbi } from "@/lib/predict-abi";
import { explorerBase, predictAddress } from "@/config/contract";
import { COMPARATOR_LABEL } from "@/lib/presets";
import {
  approxSeconds,
  blocksUntil,
  formatDuration,
  isOpen,
  pool,
  projectedPayout,
  stateName,
  outcomeName,
  yesShare,
  type Market,
} from "@/lib/market";
import { formatRitual, shortenAddress, shortenUrl } from "@/lib/format";
import { useWriteTx } from "@/hooks/useWriteTx";
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Input,
  Notice,
  Stat,
  TxStatus,
} from "@/components/ui";

const STATE_TONE = {
  Open: "green",
  Closed: "amber",
  Resolving: "indigo",
  Resolved: "indigo",
  Invalid: "red",
} as const;

const COMPARATOR_BY_INDEX: Record<number, string> = {
  0: COMPARATOR_LABEL.gt,
  1: COMPARATOR_LABEL.gte,
  2: COMPARATOR_LABEL.lt,
  3: COMPARATOR_LABEL.lte,
};

export function MarketCard({
  market,
  blockNumber,
  blockTimeMs,
  onChanged,
}: {
  market: Market;
  blockNumber?: bigint;
  blockTimeMs?: bigint;
  onChanged: () => void;
}) {
  const { address, isConnected } = useAccount();
  const [amount, setAmount] = useState("0.01");

  const stakes = useReadContract({
    address: predictAddress,
    abi: predictAbi,
    functionName: "stakesOf",
    args: address ? [market.id, address] : undefined,
    query: { enabled: Boolean(predictAddress && address) },
  });

  const refetchStakes = stakes.refetch;
  const tx = useWriteTx(() => {
    refetchStakes();
    onChanged();
  });

  const [yesStake, noStake, alreadySettled, claimable] =
    (stakes.data as readonly [bigint, bigint, boolean, bigint] | undefined) ?? [
      0n,
      0n,
      false,
      0n,
    ];

  const state = stateName(market);
  const share = yesShare(market);

  let parsedAmount = 0n;
  try {
    parsedAmount = amount ? parseEther(amount) : 0n;
  } catch {
    parsedAmount = 0n;
  }

  async function write(functionName: string, args: unknown[], value?: bigint) {
    if (!predictAddress) return;
    await tx
      .run({ address: predictAddress, abi: predictAbi, functionName, args, value })
      .catch(() => {
        /* surfaced through tx.error */
      });
  }

  const closeIn = blocksUntil(market.closeBlock, blockNumber);
  const resolveIn = blocksUntil(market.resolveBlock, blockNumber);

  return (
    <Card>
      <CardHeader
        title={`Market #${market.id}`}
        subtitle={`by ${shortenAddress(market.creator)}`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={STATE_TONE[state]}>{state}</Badge>
            {market.outcome !== 0 ? (
              <Badge tone={market.outcome === 1 ? "green" : "red"}>
                {outcomeName(market)}
              </Badge>
            ) : null}
          </div>
        }
      />
      <CardBody className="grid gap-4">
        <p className="text-sm text-zinc-200">{market.question}</p>

        {/* Pari-mutuel odds: the pool split is the only price that exists. */}
        <div>
          <div className="mb-1 flex justify-between text-xs text-zinc-400">
            <span>YES {share.toFixed(1)}%</span>
            <span>NO {(100 - share).toFixed(1)}%</span>
          </div>
          <div className="flex h-2 overflow-hidden rounded-full bg-zinc-800">
            <div className="bg-emerald-500" style={{ width: `${share}%` }} />
            <div className="bg-red-500" style={{ width: `${100 - share}%` }} />
          </div>
          <div className="mt-1 flex justify-between text-xs text-zinc-500">
            <span>{formatRitual(market.totalYes)}</span>
            <span>{formatRitual(market.totalNo)}</span>
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-3">
          <Stat label="Pool" value={formatRitual(pool(market))} />
          <Stat
            label="Betting closes"
            value={
              closeIn > 0n
                ? `${closeIn} blocks (~${formatDuration(approxSeconds(closeIn, blockTimeMs))})`
                : `block ${market.closeBlock}`
            }
          />
          <Stat
            label="Resolves"
            value={
              resolveIn > 0n
                ? `${resolveIn} blocks (~${formatDuration(approxSeconds(resolveIn, blockTimeMs))})`
                : `block ${market.resolveBlock}`
            }
          />
        </div>

        <div className="grid gap-2 text-xs text-zinc-500">
          <div>
            Rule: <span className="text-zinc-300">{market.jsonPath}</span>{" "}
            {COMPARATOR_BY_INDEX[market.comparator]}{" "}
            <span className="text-zinc-300">{market.target.toString()}</span>
          </div>
          <div title={market.oracleUrl}>Oracle: {shortenUrl(market.oracleUrl)}</div>
          {market.observedValue > 0n ? (
            <div>
              Observed: <span className="text-zinc-300">{market.observedValue.toString()}</span>
            </div>
          ) : null}
          {market.attempts > 0 ? <div>Resolution attempts: {market.attempts}</div> : null}
        </div>

        {market.state === 4 && market.invalidReason ? (
          <Notice tone="red">
            Invalid: {market.invalidReason}. Every stake is refundable.
          </Notice>
        ) : null}

        {isOpen(market) && closeIn > 0n ? (
          <div className="grid gap-2">
            <div className="flex flex-wrap items-end gap-2">
              <div className="w-32">
                <Input
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  inputMode="decimal"
                  aria-label="Stake in RITUAL"
                />
              </div>
              <Button
                disabled={!isConnected || tx.isBusy || parsedAmount === 0n}
                onClick={() => write("bet", [market.id, true], parsedAmount)}
              >
                Bet YES
              </Button>
              <Button
                variant="secondary"
                disabled={!isConnected || tx.isBusy || parsedAmount === 0n}
                onClick={() => write("bet", [market.id, false], parsedAmount)}
              >
                Bet NO
              </Button>
            </div>
            {parsedAmount > 0n ? (
              <p className="text-xs text-zinc-500">
                {formatRitual(parsedAmount)} returns{" "}
                {formatRitual(projectedPayout(market, parsedAmount, "yes"))} on YES or{" "}
                {formatRitual(projectedPayout(market, parsedAmount, "no"))} on NO, if
                the pool does not move.
              </p>
            ) : null}
          </div>
        ) : null}

        {(yesStake > 0n || noStake > 0n) && (
          <div className="grid gap-2 rounded-xl bg-black/20 px-3 py-2">
            <div className="text-xs text-zinc-400">
              Your stake: {formatRitual(yesStake)} YES / {formatRitual(noStake)} NO
            </div>
            {alreadySettled ? (
              <div className="text-xs text-zinc-500">Already claimed.</div>
            ) : market.state === 3 ? (
              <div className="flex items-center gap-2">
                <Button
                  disabled={tx.isBusy || claimable === 0n}
                  onClick={() => write("claimWinnings", [market.id])}
                >
                  Claim {formatRitual(claimable)}
                </Button>
                {claimable === 0n ? (
                  <span className="text-xs text-zinc-500">Backed the losing side.</span>
                ) : null}
              </div>
            ) : market.state === 4 ? (
              <Button
                variant="secondary"
                disabled={tx.isBusy}
                onClick={() => write("claimRefund", [market.id])}
              >
                Refund {formatRitual(claimable)}
              </Button>
            ) : null}
          </div>
        )}

        <TxStatus
          state={tx.state}
          error={tx.error}
          hash={tx.hash}
          explorerBase={explorerBase}
        />
      </CardBody>
    </Card>
  );
}
