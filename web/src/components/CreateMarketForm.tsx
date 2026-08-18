"use client";

import { useState } from "react";
import { useAccount } from "wagmi";
import { predictAbi } from "@/lib/predict-abi";
import {
  demoOracleUrl,
  explorerBase,
  isOracleUrlPublic,
  predictAddress,
} from "@/config/contract";
import { COMPARATOR, COMPARATOR_LABEL, DEMO_MARKET, type ComparatorKey } from "@/lib/presets";
import { useWriteTx } from "@/hooks/useWriteTx";
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  Field,
  Input,
  Notice,
  TxStatus,
} from "@/components/ui";

export function CreateMarketForm({ onCreated }: { onCreated: () => void }) {
  const { isConnected } = useAccount();
  const tx = useWriteTx(() => {
    onCreated();
  });

  const [question, setQuestion] = useState<string>(DEMO_MARKET.question);
  const [oracleUrl, setOracleUrl] = useState<string>(demoOracleUrl);
  const [jsonPath, setJsonPath] = useState<string>(DEMO_MARKET.jsonPath);
  const [target, setTarget] = useState<string>(String(DEMO_MARKET.target));
  const [comparator, setComparator] = useState<ComparatorKey>(DEMO_MARKET.comparator);
  const [bettingSeconds, setBettingSeconds] = useState<string>(
    String(DEMO_MARKET.bettingSeconds),
  );
  const [resolveDelaySeconds, setResolveDelaySeconds] = useState<string>(
    String(DEMO_MARKET.resolveDelaySeconds),
  );

  const localOracle =
    oracleUrl.includes("localhost") || oracleUrl.includes("127.0.0.1");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!predictAddress) return;

    await tx
      .run({
        address: predictAddress,
        abi: predictAbi,
        functionName: "createMarket",
        args: [
          {
            question,
            oracleUrl,
            jsonPath,
            target: BigInt(target || "0"),
            comparator: COMPARATOR[comparator],
            bettingSeconds: BigInt(bettingSeconds || "0"),
            resolveDelaySeconds: BigInt(resolveDelaySeconds || "0"),
          },
        ],
      })
      .catch(() => {
        /* surfaced through tx.error */
      });
  }

  return (
    <Card>
      <CardHeader
        title="Create a market"
        subtitle="Betting closes at a block, then the Scheduler resolves it with no further input"
      />
      <CardBody>
        <form onSubmit={submit} className="grid gap-4">
          <Field label="Question">
            <Input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              required
            />
          </Field>

          <Field
            label="Oracle URL"
            hint="Fetched by a TEE executor in the cloud, so it must be reachable from the public internet"
          >
            <Input
              value={oracleUrl}
              onChange={(e) => setOracleUrl(e.target.value)}
              placeholder="https://your-tunnel.example/api/oracle/eth"
              required
            />
          </Field>

          {localOracle ? (
            <Notice tone="red">
              This URL points at your own machine. The executor runs elsewhere and
              will never reach it, so every attempt fails and the market ends up
              Invalid. Expose the demo oracle with a tunnel first.
            </Notice>
          ) : null}

          {!demoOracleUrl && !oracleUrl ? (
            <Notice tone="amber">
              Set NEXT_PUBLIC_DEMO_ORACLE_URL in web/.env.local to prefill this.
            </Notice>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="JSON path" hint="jq filter">
              <Input
                value={jsonPath}
                onChange={(e) => setJsonPath(e.target.value)}
                required
              />
            </Field>
            <Field label="Comparator">
              <select
                value={comparator}
                onChange={(e) => setComparator(e.target.value as ComparatorKey)}
                className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100 focus:border-indigo-400/60 focus:outline-none"
              >
                {(Object.keys(COMPARATOR) as ComparatorKey[]).map((key) => (
                  <option key={key} value={key}>
                    {COMPARATOR_LABEL[key]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Target" hint="whole number, no decimals">
              <Input
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                inputMode="numeric"
                required
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Betting window (seconds)" hint="minimum 30">
              <Input
                value={bettingSeconds}
                onChange={(e) => setBettingSeconds(e.target.value)}
                inputMode="numeric"
                required
              />
            </Field>
            <Field label="Resolve delay (seconds)" hint="minimum 15, after betting closes">
              <Input
                value={resolveDelaySeconds}
                onChange={(e) => setResolveDelaySeconds(e.target.value)}
                inputMode="numeric"
                required
              />
            </Field>
          </div>

          <p className="text-xs text-zinc-500">
            Resolves YES when <span className="text-zinc-300">{jsonPath}</span> is{" "}
            <span className="text-zinc-300">{COMPARATOR_LABEL[comparator]}</span>{" "}
            <span className="text-zinc-300">{target || "?"}</span>. The rule is fixed
            at creation and has no setter.
          </p>

          <div>
            <Button type="submit" disabled={!isConnected || tx.isBusy || !predictAddress}>
              {tx.isBusy ? "Creating…" : "Create market"}
            </Button>
            <TxStatus
              state={tx.state}
              error={tx.error}
              hash={tx.hash}
              explorerBase={explorerBase}
            />
          </div>

          {!isOracleUrlPublic && demoOracleUrl ? (
            <Notice tone="amber">
              NEXT_PUBLIC_DEMO_ORACLE_URL is set but is not a public http(s) URL.
            </Notice>
          ) : null}
        </form>
      </CardBody>
    </Card>
  );
}
