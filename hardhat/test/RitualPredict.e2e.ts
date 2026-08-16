import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { stringToHex, type Address, type Hex } from "viem";

const { viem, networkHelpers } = await network.create();

const SYSTEM = {
  scheduler: "0x56e776BAE2DD60664b69Bd5F865F1180ffB7D58B",
  ritualWallet: "0x532F0dF0896F353d8C3DD8cc134e8129DA2a3948",
  teeRegistry: "0x9644e8562cE0Fe12b4deeC4163c064A8862Bf47F",
  http: "0x0000000000000000000000000000000000000801",
  jq: "0x0000000000000000000000000000000000000803",
} as const satisfies Record<string, Address>;

const marketParams = {
  question: "Will ETH be at least $4,000?",
  oracleUrl: "https://oracle.example/eth",
  jsonPath: ".price",
  target: 4_000n,
  comparator: 1,
  bettingSeconds: 30n,
  resolveDelaySeconds: 15n,
} as const;

async function runtimeCode(address: Address): Promise<Hex> {
  const publicClient = await viem.getPublicClient();
  const code = await publicClient.getCode({ address });
  assert.ok(code && code !== "0x", `No runtime code at ${address}`);
  return code;
}

async function installRuntime(target: Address, implementation: Address) {
  const testClient = await viem.getTestClient();
  await testClient.setCode({
    address: target,
    bytecode: await runtimeCode(implementation),
  });
}

async function deployFixture() {
  const schedulerImplementation = await viem.deployContract("MockScheduler");
  const walletImplementation = await viem.deployContract("MockRitualWallet");
  const registryImplementation = await viem.deployContract(
    "MockTEEServiceRegistry",
  );
  const httpImplementation = await viem.deployContract("MockHTTPPrecompile");
  const jqImplementation = await viem.deployContract("MockJQPrecompile");

  await installRuntime(SYSTEM.scheduler, schedulerImplementation.address);
  await installRuntime(SYSTEM.ritualWallet, walletImplementation.address);
  await installRuntime(SYSTEM.teeRegistry, registryImplementation.address);
  await installRuntime(SYSTEM.http, httpImplementation.address);
  await installRuntime(SYSTEM.jq, jqImplementation.address);

  const scheduler = await viem.getContractAt("MockScheduler", SYSTEM.scheduler);
  const registry = await viem.getContractAt(
    "MockTEEServiceRegistry",
    SYSTEM.teeRegistry,
  );
  const http = await viem.getContractAt("MockHTTPPrecompile", SYSTEM.http);
  const jq = await viem.getContractAt("MockJQPrecompile", SYSTEM.jq);

  const [owner, alice, bob] = await viem.getWalletClients();
  assert.ok(owner && alice && bob);

  await registry.write.setExecutor([owner.account.address, true]);
  await http.write.setResponse([
    200,
    stringToHex('{"price":4000}'),
    "",
  ]);
  await jq.write.setResult([4_000n]);

  const predict = await viem.deployContract("RitualPredict", [250n]);
  const publicClient = await viem.getPublicClient();

  return { predict, scheduler, registry, owner, alice, bob, publicClient };
}

async function mineTo(targetBlock: bigint, currentBlock: bigint) {
  if (targetBlock > currentBlock) {
    await networkHelpers.mine(targetBlock - currentBlock);
  }
}

describe("RitualPredict end-to-end", function () {
  it("creates, bets, self-resolves, and pays the winning side", async function () {
    const { predict, scheduler, alice, bob, publicClient } =
      await networkHelpers.loadFixture(deployFixture);

    await predict.write.createMarket([marketParams]);
    await predict.write.bet([1n, true], {
      account: alice.account,
      value: 1n * 10n ** 18n,
    });
    await predict.write.bet([1n, false], {
      account: bob.account,
      value: 1n * 10n ** 18n,
    });

    const market = await predict.read.getMarket([1n]);
    await mineTo(market.resolveBlock, await publicClient.getBlockNumber());
    await scheduler.write.execute([market.scheduleId, 0n]);

    const resolved = await predict.read.getMarket([1n]);
    assert.equal(resolved.state, 3); // Resolved
    assert.equal(resolved.outcome, 1); // YES
    assert.equal(resolved.observedValue, 4_000n);

    const [, , settledBefore, claimable] = await predict.read.stakesOf([
      1n,
      alice.account.address,
    ]);
    assert.equal(settledBefore, false);
    assert.equal(claimable, 2n * 10n ** 18n);

    await predict.write.claimWinnings([1n], { account: alice.account });
    const [, , settledAfter, remaining] = await predict.read.stakesOf([
      1n,
      alice.account.address,
    ]);
    assert.equal(settledAfter, true);
    assert.equal(remaining, 0n);
  });

  it("invalidates after three unavailable-executor attempts and refunds", async function () {
    const { predict, scheduler, registry, alice, publicClient } =
      await networkHelpers.loadFixture(deployFixture);

    await predict.write.createMarket([marketParams]);
    await predict.write.bet([1n, true], {
      account: alice.account,
      value: 3n * 10n ** 18n,
    });
    await registry.write.setExecutor([
      "0x0000000000000000000000000000000000000000",
      false,
    ]);

    const market = await predict.read.getMarket([1n]);
    await mineTo(market.resolveBlock, await publicClient.getBlockNumber());
    await scheduler.write.execute([market.scheduleId, 0n]);
    await networkHelpers.mine(200n);
    await scheduler.write.execute([market.scheduleId, 1n]);
    await networkHelpers.mine(200n);
    await scheduler.write.execute([market.scheduleId, 2n]);

    const invalid = await predict.read.getMarket([1n]);
    assert.equal(invalid.state, 4); // Invalid
    assert.equal(invalid.attempts, 3);
    assert.equal(invalid.invalidReason, "no HTTP executor available");

    const [, , , claimable] = await predict.read.stakesOf([
      1n,
      alice.account.address,
    ]);
    assert.equal(claimable, 3n * 10n ** 18n);

    await predict.write.claimRefund([1n], { account: alice.account });
    const [, , settled, remaining] = await predict.read.stakesOf([
      1n,
      alice.account.address,
    ]);
    assert.equal(settled, true);
    assert.equal(remaining, 0n);
  });
});
