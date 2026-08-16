# Verification record

This record separates deterministic implementation evidence from live testnet availability.

## Reproducible checks

Run from `hardhat/` with Node.js 22+ and pnpm 11:

```bash
pnpm install --frozen-lockfile
pnpm exec hardhat build
pnpm exec tsc --noEmit
pnpm exec hardhat test --coverage
```

Expected result for this submission:

- build succeeds;
- TypeScript type-check succeeds;
- 31 tests pass: 29 Solidity unit tests and two viem end-to-end flows;
- `RitualPredict.sol` and the test mocks have 100% statement and line coverage.

The suite is intentionally deterministic. Test-only code installs mocks at Ritual's canonical
Scheduler, wallet, TEE registry, HTTP, and jq addresses, so every contract path can be reviewed
without a funded wallet or a reachable RPC endpoint.

## Live integration status

On 2026-08-16, the official public RPC at `https://rpc.ritualfoundation.org` did not answer the
`eth_chainId` / `eth_blockNumber` preflight within the timeout. Live deployment is therefore
**deferred because of external testnet availability**, not reported as an implementation failure.

When the network is reachable again:

1. Run `pnpm exec hardhat run scripts/block-time.ts` and retain its measured value.
2. Fund the deployer from the testnet faucet and configure `RITUAL_PRIVATE_KEY`.
3. Run `pnpm exec hardhat run scripts/deploy.ts --network ritual`.
4. Create a demo market and attach its address and explorer transaction to this record.

No fabricated deployment address, transaction hash, or unmeasured network result is included.
