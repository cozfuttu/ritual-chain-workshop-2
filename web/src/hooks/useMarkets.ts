"use client";

import { useEffect } from "react";
import { useBlockNumber, useReadContract } from "wagmi";
import { predictAbi } from "@/lib/predict-abi";
import { predictAddress } from "@/config/contract";
import type { Market } from "@/lib/market";

/**
 * Every deadline in this contract is a block number, so the block height is the
 * clock the whole UI runs on. Watching it and refetching on each new block is
 * what makes a market visibly close and then settle itself without a reload.
 */
export function useMarkets() {
  const { data: blockNumber } = useBlockNumber({ watch: true });

  const enabled = Boolean(predictAddress);

  const markets = useReadContract({
    address: predictAddress,
    abi: predictAbi,
    functionName: "getMarkets",
    query: { enabled },
  });

  const blockTimeMs = useReadContract({
    address: predictAddress,
    abi: predictAbi,
    functionName: "blockTimeMs",
    query: { enabled, staleTime: Infinity },
  });

  const executionBalance = useReadContract({
    address: predictAddress,
    abi: predictAbi,
    functionName: "executionBalance",
    query: { enabled },
  });

  // A market can flip Open → Closed → Resolved with no transaction of ours, so
  // re-read on every block rather than only after our own writes.
  useEffect(() => {
    if (!enabled) return;
    markets.refetch();
    executionBalance.refetch();
    // Refetch functions are stable; depending on them would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blockNumber, enabled]);

  return {
    markets: (markets.data as readonly Market[] | undefined) ?? [],
    isLoading: markets.isLoading,
    error: markets.error,
    blockNumber,
    blockTimeMs: blockTimeMs.data as bigint | undefined,
    executionBalance: executionBalance.data as bigint | undefined,
    refetch: () => {
      markets.refetch();
      executionBalance.refetch();
    },
  };
}
