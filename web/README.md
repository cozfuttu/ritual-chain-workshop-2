# Ritual Predict — frontend

The UI for the `RitualPredict` market contract, plus the demo oracle the markets read.

Built with **Next.js (App Router) · TypeScript · Tailwind CSS · wagmi · viem**.

## Layout

```
src/
  app/
    page.tsx                 markets, betting, claims
    layout.tsx               fonts, providers
    providers.tsx            wagmi + React Query client boundary
    api/oracle/eth/route.ts  the demo oracle the TEE executor fetches
  components/
    CreateMarketForm.tsx     create a market and book its own resolution
    MarketCard.tsx           odds, deadlines, betting, claims and refunds
    ExecutionFundingPanel.tsx  prepaid Scheduler + HTTP precompile fees
    WalletConnect.tsx        connect, chain switch, balance
    ui.tsx                   card / badge / button / field primitives
  hooks/
    useMarkets.ts            reads every market, refetches on each new block
    useWriteTx.ts            idle → wallet → pending → confirmed state machine
  lib/
    market.ts                Market shape, pari-mutuel maths, block countdowns
    presets.ts               enums and the demo market, mirroring the scripts
    predict-abi.ts           generated, do not edit by hand
  config/
    contract.ts              addresses and env config
    wagmi.ts                 Ritual Chain definition and connectors
```

## Configure

```bash
cp .env.example .env.local
```

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_PREDICT_ADDRESS` | Deployed `RitualPredict` address. The UI shows a banner until this is set. |
| `NEXT_PUBLIC_DEMO_ORACLE_URL` | Public URL of `/api/oracle/eth`. Prefills the create form. |
| `NEXT_PUBLIC_RITUAL_RPC_URL` | Ritual Chain JSON-RPC endpoint. |
| `NEXT_PUBLIC_RITUAL_CHAIN_ID` | Numeric chain id (default `1979`). |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | *(optional)* Enables the WalletConnect connector. Injected wallets work without it. |
| `DEMO_ORACLE_PRICE` | *(optional, server only)* Pins the price the demo oracle reports. |

## Run

```bash
pnpm install
pnpm dev          # http://localhost:3000
```

The ABI is generated from the compiled contract, so regenerate it after any
contract change:

```bash
cd ../hardhat && npx hardhat build && npx hardhat run scripts/export-abi.ts
```

## The demo oracle

`/api/oracle/eth` returns the ETH/USD spot price as a whole-dollar integer:

```json
{ "price": 4200, "source": "coinbase:ETH-USD", "asOf": "..." }
```

Two things about it are load-bearing:

**It has to be publicly reachable.** The HTTP precompile is executed by a TEE
executor running in the cloud, not by your browser and not by the chain. A
`localhost` URL will never resolve for it, so the market will fail all three
attempts and settle as `Invalid`. Expose it first:

```bash
cloudflared tunnel --url http://localhost:3000
```

Then put that hostname in `NEXT_PUBLIC_DEMO_ORACLE_URL`.

**The price is an integer.** The jq precompile decodes `.price` as a `uint256`,
so a float would not parse and the read would fail. Comparisons are therefore in
whole dollars, which is why the demo market targets `4000` rather than `4000.00`.

If the upstream price API is unreachable the route answers `503` instead of
inventing a number. That is deliberate: the contract treats a non-200 as a failed
attempt and retries, and only marks the market `Invalid` once the attempts run
out. A made-up price would settle real stakes on a lie. Set `DEMO_ORACLE_PRICE`
to pin a value when you want to demo a specific outcome, which is also the only
practical way to force a `NO` without waiting for the market to move.
