"use client";

import { useState } from "react";
import { parseEther } from "viem";
import { useAccount } from "wagmi";
import { predictAbi } from "@/lib/predict-abi";
import { explorerBase, predictAddress } from "@/config/contract";
import { formatRitual } from "@/lib/format";
import { useWriteTx } from "@/hooks/useWriteTx";
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  Input,
  Notice,
  TxStatus,
} from "@/components/ui";

/** Blocks the deposit stays locked. Matches FUNDING_LOCK_BLOCKS in deploy.ts. */
const LOCK_BLOCKS = 500_000n;

/**
 * Every scheduled resolution, and the HTTP call inside it, is paid from the
 * contract's own RitualWallet balance. At zero the Scheduler simply skips the
 * execution, so a market would sit at Closed forever with nothing to explain it.
 */
export function ExecutionFundingPanel({
  balance,
  onFunded,
}: {
  balance?: bigint;
  onFunded: () => void;
}) {
  const { isConnected } = useAccount();
  const [amount, setAmount] = useState("0.5");
  const tx = useWriteTx(() => onFunded());

  let parsed = 0n;
  try {
    parsed = amount ? parseEther(amount) : 0n;
  } catch {
    parsed = 0n;
  }

  const empty = balance !== undefined && balance === 0n;

  return (
    <Card>
      <CardHeader
        title="Execution funding"
        subtitle="Prepaid Scheduler and HTTP precompile fees"
        action={
          <span className="text-sm font-medium text-zinc-200">
            {formatRitual(balance)}
          </span>
        }
      />
      <CardBody className="grid gap-3">
        {empty ? (
          <Notice tone="amber">
            The balance is zero, so scheduled resolutions will be skipped and
            markets will never settle themselves. Top it up before creating one.
          </Notice>
        ) : null}
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-32">
            <Input
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              inputMode="decimal"
              aria-label="Amount to deposit"
            />
          </div>
          <Button
            disabled={!isConnected || tx.isBusy || parsed === 0n || !predictAddress}
            onClick={() =>
              predictAddress &&
              tx
                .run({
                  address: predictAddress,
                  abi: predictAbi,
                  functionName: "fundExecution",
                  args: [LOCK_BLOCKS],
                  value: parsed,
                })
                .catch(() => {
                  /* surfaced through tx.error */
                })
            }
          >
            Deposit
          </Button>
        </div>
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
