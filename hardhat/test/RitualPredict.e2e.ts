/**
 * End-to-end walkthroughs of the workshop flow, driven the way the scripts and the
 * frontend drive it: viem calls against a deployed contract.
 *
 * The Ritual precompiles and system contracts do not exist on the simulated chain, so
 * each mock is deployed normally and its runtime code copied to the canonical address
 * with `hardhat_setCode` — the TypeScript equivalent of `vm.etch`.
 *
 * Resolution is triggered through `MockScheduler.fire`, not by impersonating the
 * Scheduler address, because the real Scheduler is a contract calling back into the
 * market — `msg.sender` has to be the Scheduler's own code.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { parseEther, toHex } from "viem";

import { RITUAL } from "../scripts/ritual.ts";

/** Matches the measured Ritual Chain block time the contract is deployed with. */
const BLOCK_TIME_MS = 195n;

const BETTING_SECONDS = 180n;
const RESOLVE_DELAY_SECONDS = 60n;

const MARKET_STATE = {
  Open: 0,
  Closed: 1,
  Resolving: 2,
  Resolved: 3,
  Invalid: 4,
} as const;

const OUTCOME = { Unresolved: 0, Yes: 1, No: 2 } as const;

/** MockHTTP.Mode */
const HTTP_MODE = { Ok: 0, Reverting: 1, Unsettled: 2, Malformed: 3 } as const;

/**
 * Resolution is sent with an explicit gas limit rather than an estimated one.
 * `eth_estimateGas` binary-searches for the smallest limit at which the *transaction*
 * succeeds, and the trailing `cancel()` sits inside a `try/catch` — so a limit where
 * cancel quietly runs out of forwarded gas still looks like success, and the estimate
 * converges on it. The real Scheduler executes with the fixed RESOLVE_GAS_LIMIT booked
 * at market creation, which this mirrors.
 */
const RESOLVE_GAS = 5_000_000n;

const connection = await network.create();
const { viem, networkHelpers, provider } = connection;

/** Copy a freshly deployed mock's runtime code to the address the library hardcodes. */
async function etchAt(
  deployed: { address: `0x${string}` },
  target: `0x${string}`,
): Promise<void> {
  const publicClient = await viem.getPublicClient();
  const code = await publicClient.getCode({ address: deployed.address });
  await provider.request({
    method: "hardhat_setCode",
    params: [target, code],
  });
}

async function deployStack() {
  const publicClient = await viem.getPublicClient();
  const [, alice, bob, executor] = await viem.getWalletClients();

  await etchAt(await viem.deployContract("MockHTTP"), RITUAL.httpPrecompile);
  await etchAt(await viem.deployContract("MockJQ"), RITUAL.jqPrecompile);
  await etchAt(await viem.deployContract("MockScheduler"), RITUAL.scheduler);
  await etchAt(
    await viem.deployContract("MockRitualWallet"),
    RITUAL.ritualWallet,
  );
  await etchAt(
    await viem.deployContract("MockTEERegistry"),
    RITUAL.teeServiceRegistry,
  );

  const http = await viem.getContractAt("MockHTTP", RITUAL.httpPrecompile);
  const jq = await viem.getContractAt("MockJQ", RITUAL.jqPrecompile);
  const scheduler = await viem.getContractAt("MockScheduler", RITUAL.scheduler);
  const registry = await viem.getContractAt(
    "MockTEERegistry",
    RITUAL.teeServiceRegistry,
  );

  await registry.write.setExecutor([executor.account.address, true]);
  await http.write.setResponse([200, toHex('{"price":4200}'), ""]);
  await jq.write.setResult([true, 4200n]);

  const predict = await viem.deployContract("RitualPredict", [BLOCK_TIME_MS]);
  await predict.write.fundExecution([500_000n], { value: parseEther("1") });

  const asAlice = await viem.getContractAt("RitualPredict", predict.address, {
    client: { wallet: alice },
  });
  const asBob = await viem.getContractAt("RitualPredict", predict.address, {
    client: { wallet: bob },
  });

  return { publicClient, http, jq, scheduler, registry, predict, alice, bob, asAlice, asBob };
}

type Stack = Awaited<ReturnType<typeof deployStack>>;
type Predict = Stack["predict"];

async function createMarket(predict: Predict): Promise<bigint> {
  await predict.write.createMarket([
    {
      question: "Will ETH/USD be at least $4,000 when this market resolves?",
      oracleUrl: "https://oracle.example/api/oracle/eth",
      jsonPath: ".price",
      target: 4000n,
      comparator: 1, // GTE
      bettingSeconds: BETTING_SECONDS,
      resolveDelaySeconds: RESOLVE_DELAY_SECONDS,
    },
  ]);
  return predict.read.marketCount();
}

/** Mine forward until the Scheduler would fire. */
async function rollToResolveBlock(predict: Predict, marketId: bigint) {
  const publicClient = await viem.getPublicClient();
  const market = await predict.read.getMarket([marketId]);
  const current = await publicClient.getBlockNumber();
  if (market.resolveBlock > current) {
    await networkHelpers.mine(Number(market.resolveBlock - current));
  }
}

describe("RitualPredict end to end", () => {
  it("settles itself from the oracle and pays the winning side", async () => {
    const { publicClient, predict, scheduler, alice, asAlice, asBob } =
      await deployStack();

    const marketId = await createMarket(predict);

    await asAlice.write.bet([marketId, true], { value: parseEther("1") });
    await asBob.write.bet([marketId, false], { value: parseEther("3") });

    await rollToResolveBlock(predict, marketId);
    await scheduler.write.fire([predict.address, 0n, marketId], { gas: RESOLVE_GAS });

    const market = await predict.read.getMarket([marketId]);
    assert.equal(market.state, MARKET_STATE.Resolved);
    assert.equal(market.outcome, OUTCOME.Yes);
    assert.equal(market.observedValue, 4200n);

    // The market cancelled its own leftover executions.
    assert.equal(await scheduler.read.wasCancelled([market.scheduleId]), true);

    const before = await publicClient.getBalance({
      address: alice.account.address,
    });
    await asAlice.write.claimWinnings([marketId]);
    const after = await publicClient.getBalance({
      address: alice.account.address,
    });

    // 1 RITUAL staked, 4 in the pool, sole winner — minus gas.
    assert.ok(
      after - before > parseEther("3.9"),
      `expected ~4 RITUAL back, got ${after - before}`,
    );
  });

  it("refunds everyone when the oracle never answers", async () => {
    const { publicClient, predict, scheduler, http, asAlice, asBob } =
      await deployStack();

    const marketId = await createMarket(predict);

    await asAlice.write.bet([marketId, true], { value: parseEther("1") });
    await asBob.write.bet([marketId, false], { value: parseEther("3") });

    await http.write.setMode([HTTP_MODE.Reverting]);
    await rollToResolveBlock(predict, marketId);

    const maxAttempts = await predict.read.MAX_ATTEMPTS();
    const retryInterval = await predict.read.RETRY_INTERVAL_BLOCKS();
    for (let i = 0; i < Number(maxAttempts); i++) {
      await scheduler.write.fire([predict.address, BigInt(i), marketId], {
        gas: RESOLVE_GAS,
      });
      await networkHelpers.mine(Number(retryInterval));
    }

    const market = await predict.read.getMarket([marketId]);
    assert.equal(market.state, MARKET_STATE.Invalid);
    assert.equal(
      market.outcome,
      OUTCOME.Unresolved,
      "a failed read must never settle as NO",
    );

    await asAlice.write.claimRefund([marketId]);
    await asBob.write.claimRefund([marketId]);

    assert.equal(
      await publicClient.getBalance({ address: predict.address }),
      0n,
      "the pool is fully returned",
    );
  });
});
