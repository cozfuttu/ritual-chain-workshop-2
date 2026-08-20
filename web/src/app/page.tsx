"use client";

import { CreateMarketForm } from "@/components/CreateMarketForm";
import { ExecutionFundingPanel } from "@/components/ExecutionFundingPanel";
import { MarketCard } from "@/components/MarketCard";
import { WalletConnect } from "@/components/WalletConnect";
import { Card, CardBody, Notice, Spinner } from "@/components/ui";
import { isContractConfigured, predictAddress } from "@/config/contract";
import { useMarkets } from "@/hooks/useMarkets";

export default function Home() {
  const { markets, isLoading, blockNumber, blockTimeMs, executionBalance, refetch } =
    useMarkets();

  return (
    <main className="mx-auto grid max-w-5xl gap-6 px-4 py-10">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Ritual Predict</h1>
          <p className="mt-1 max-w-2xl text-sm text-zinc-400">
            Binary prediction markets that settle themselves. Nobody presses a
            resolve button and no cron job runs: the Ritual Scheduler wakes the
            contract at a block fixed when the market was created, it reads the
            oracle over the HTTP precompile, and pays out.
          </p>
        </div>
        <WalletConnect />
      </header>

      {!isContractConfigured ? (
        <Notice tone="amber">
          Set NEXT_PUBLIC_PREDICT_ADDRESS in web/.env.local to the deployed
          RitualPredict address, then restart the dev server.
        </Notice>
      ) : null}

      <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-500">
        {predictAddress ? <span>Contract {predictAddress}</span> : null}
        {blockNumber !== undefined ? <span>Block {blockNumber.toString()}</span> : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <ExecutionFundingPanel balance={executionBalance} onFunded={refetch} />
        <Card>
          <CardBody className="text-sm text-zinc-400">
            <p className="mb-2 font-medium text-zinc-200">How a market settles</p>
            <ol className="grid list-decimal gap-1 pl-5 text-xs">
              <li>Betting closes at a block, not a timestamp.</li>
              <li>The Scheduler fires the callback at the resolve block.</li>
              <li>A TEE executor fetches the oracle URL over HTTP.</li>
              <li>jq pulls one number out and it is compared to the target.</li>
              <li>
                Three failed reads mark the market Invalid, never NO, and every
                stake becomes refundable.
              </li>
            </ol>
          </CardBody>
        </Card>
      </div>

      <CreateMarketForm onCreated={refetch} />

      <section className="grid gap-4">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-300">
          Markets
        </h2>
        {isLoading ? (
          <div className="flex items-center gap-2 text-sm text-zinc-500">
            <Spinner /> Loading markets…
          </div>
        ) : markets.length === 0 ? (
          <Card>
            <CardBody className="text-sm text-zinc-500">
              No markets yet. Create one above.
            </CardBody>
          </Card>
        ) : (
          markets.map((market) => (
            <MarketCard
              key={market.id.toString()}
              market={market}
              blockNumber={blockNumber}
              blockTimeMs={blockTimeMs}
              onChanged={refetch}
            />
          ))
        )}
      </section>
    </main>
  );
}
