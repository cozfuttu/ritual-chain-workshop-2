import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { network } from "hardhat";
import { parseEther, stringToHex, zeroAddress } from "viem";

const RITUAL = {
  scheduler: "0x56e776BAE2DD60664b69Bd5F865F1180ffB7D58B",
  ritualWallet: "0x532F0dF0896F353d8C3DD8cc134e8129DA2a3948",
  teeServiceRegistry: "0x9644e8562cE0Fe12b4deeC4163c064A8862Bf47F",
  httpPrecompile: "0x0000000000000000000000000000000000000801",
  jqPrecompile: "0x0000000000000000000000000000000000000803",
} as const;

const marketParams = {
  question: "Will ETH/USD be at least $4,000 when this market resolves?",
  oracleUrl: "https://oracle.example/eth",
  jsonPath: ".price",
  target: 4000n,
  comparator: 1,
  bettingSeconds: 30n,
  resolveDelaySeconds: 15n,
} as const;

describe("RitualPredict", async function () {
  let viem: Awaited<ReturnType<typeof network.create>>["viem"];
  let provider: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };
  let publicClient: Awaited<ReturnType<typeof viem.getPublicClient>>;
  let deployer: Awaited<ReturnType<typeof viem.getWalletClients>>[number];
  let alice: Awaited<ReturnType<typeof viem.getWalletClients>>[number];
  let bob: Awaited<ReturnType<typeof viem.getWalletClients>>[number];
  let predict: Awaited<ReturnType<typeof viem.deployContract>>;
  let scheduler: Awaited<ReturnType<typeof viem.getContractAt>>;
  let registry: Awaited<ReturnType<typeof viem.getContractAt>>;
  let http: Awaited<ReturnType<typeof viem.getContractAt>>;
  let jq: Awaited<ReturnType<typeof viem.getContractAt>>;

  async function installMock(contractName: string, address: `0x${string}`) {
    const deployed = await viem.deployContract(contractName);
    const code = await publicClient.getCode({ address: deployed.address });
    assert.ok(code !== undefined && code !== "0x");
    await provider.request({ method: "hardhat_setCode", params: [address, code] });
  }

  async function mine(count: number) {
    for (let i = 0; i < count; i++) {
      await provider.request({ method: "evm_mine" });
    }
  }

  async function createMarket() {
    await predict.write.createMarket([marketParams]);
    return predict.read.marketCount();
  }

  async function executeResolution(marketId: bigint, executionIndex: bigint) {
    const market = await predict.read.getMarket([marketId]);
    await scheduler.write.execute([market.scheduleId, executionIndex]);
  }

  beforeEach(async function () {
    const connection = await network.create();
    viem = connection.viem;
    provider = connection.provider as typeof provider;
    publicClient = await viem.getPublicClient();
    [deployer, alice, bob] = await viem.getWalletClients();

    await installMock("MockScheduler", RITUAL.scheduler);
    await installMock("MockRitualWallet", RITUAL.ritualWallet);
    await installMock("MockTEEServiceRegistry", RITUAL.teeServiceRegistry);
    await installMock("MockHttpPrecompile", RITUAL.httpPrecompile);
    await installMock("MockJqPrecompile", RITUAL.jqPrecompile);

    scheduler = await viem.getContractAt("MockScheduler", RITUAL.scheduler);
    registry = await viem.getContractAt("MockTEEServiceRegistry", RITUAL.teeServiceRegistry);
    http = await viem.getContractAt("MockHttpPrecompile", RITUAL.httpPrecompile);
    jq = await viem.getContractAt("MockJqPrecompile", RITUAL.jqPrecompile);

    await registry.write.setExecutors([[deployer.account.address, alice.account.address]]);
    await registry.write.setFound([true]);
    await http.write.setResponse([200, stringToHex('{"price":4000}'), ""]);
    await jq.write.setResult([4000n, false]);

    predict = await viem.deployContract("RitualPredict", [1000n]);
  });

  it("creates a market, stores the resolution rule, and schedules three attempts", async function () {
    const createdAt = await publicClient.getBlockNumber();

    await viem.assertions.emitWithArgs(
      predict.write.createMarket([marketParams]),
      predict,
      "ResolutionRuleSet",
      [
        1n,
        marketParams.oracleUrl,
        marketParams.jsonPath,
        marketParams.target,
        marketParams.comparator,
      ],
    );

    const market = await predict.read.getMarket([1n]);
    assert.equal(market.id, 1n);
    assert.equal(market.creator.toLowerCase(), deployer.account.address.toLowerCase());
    assert.equal(market.question, marketParams.question);
    assert.equal(market.oracleUrl, marketParams.oracleUrl);
    assert.equal(market.jsonPath, marketParams.jsonPath);
    assert.equal(market.target, marketParams.target);
    assert.equal(market.comparator, marketParams.comparator);
    assert.equal(market.closeBlock, createdAt + 31n);
    assert.equal(market.resolveBlock, createdAt + 46n);
    assert.equal(market.state, 0);

    const call = await scheduler.read.calls([market.scheduleId]);
    assert.equal(call[0].toLowerCase(), predict.address.toLowerCase());
    assert.equal(call[2], 2_000_000);
    assert.equal(call[3], Number(market.resolveBlock));
    assert.equal(call[4], 3);
    assert.equal(call[5], 200);
    assert.equal(call[6], 150);
    assert.equal(call[7], 1_000_000_000n);
    assert.equal(call[8], 0n);
    assert.equal(call[9], 0n);
    assert.equal(call[10].toLowerCase(), predict.address.toLowerCase());
  });

  it("accepts YES/NO bets and closes the betting window by block number", async function () {
    const marketId = await createMarket();

    await predict.write.bet([marketId, true], {
      account: alice.account,
      value: parseEther("1"),
    });
    await predict.write.bet([marketId, false], {
      account: bob.account,
      value: parseEther("2"),
    });

    assert.equal(await predict.read.yesStake([marketId, alice.account.address]), parseEther("1"));
    assert.equal(await predict.read.noStake([marketId, bob.account.address]), parseEther("2"));

    await mine(31);
    const closed = await predict.read.getMarket([marketId]);
    assert.equal(closed.state, 1);

    await assert.rejects(
      predict.write.bet([marketId, true], {
        account: alice.account,
        value: parseEther("1"),
      }),
    );
  });

  it("rejects non-Scheduler resolution callbacks", async function () {
    const marketId = await createMarket();

    await assert.rejects(predict.write.onScheduledResolve([0n, marketId]));
  });

  it("resolves YES from a normal oracle response and cancels remaining executions", async function () {
    const marketId = await createMarket();
    await predict.write.bet([marketId, true], {
      account: alice.account,
      value: parseEther("1"),
    });
    await predict.write.bet([marketId, false], {
      account: bob.account,
      value: parseEther("3"),
    });
    await jq.write.setResult([4500n, false]);

    await executeResolution(marketId, 0n);

    const market = await predict.read.getMarket([marketId]);
    assert.equal(market.state, 3);
    assert.equal(market.outcome, 1);
    assert.equal(market.observedValue, 4500n);
    assert.notEqual(await http.read.lastExecutor(), zeroAddress);
    assert.equal(await http.read.lastMethod(), 1);
    assert.equal(await http.read.lastTtl(), 100n);
    assert.equal(await scheduler.read.lastCancelled(), market.scheduleId);

    const [, , , claimable] = await predict.read.stakesOf([marketId, alice.account.address]);
    assert.equal(claimable, parseEther("4"));

    await predict.write.claimWinnings([marketId], { account: alice.account });
    await assert.rejects(
      predict.write.claimWinnings([marketId], { account: alice.account }),
    );
    assert.equal(await publicClient.getBalance({ address: predict.address }), 0n);
  });

  it("resolves NO according to the comparator", async function () {
    const marketId = await createMarket();
    await predict.write.bet([marketId, true], {
      account: alice.account,
      value: parseEther("1"),
    });
    await predict.write.bet([marketId, false], {
      account: bob.account,
      value: parseEther("1"),
    });
    await jq.write.setResult([3999n, false]);

    await executeResolution(marketId, 0n);

    const market = await predict.read.getMarket([marketId]);
    assert.equal(market.state, 3);
    assert.equal(market.outcome, 2);
    const [, , , claimable] = await predict.read.stakesOf([marketId, bob.account.address]);
    assert.equal(claimable, parseEther("2"));
  });

  it("retries oracle failures and invalidates after all attempts, allowing refunds", async function () {
    const marketId = await createMarket();
    await predict.write.bet([marketId, true], {
      account: alice.account,
      value: parseEther("1"),
    });
    await predict.write.bet([marketId, false], {
      account: bob.account,
      value: parseEther("2"),
    });
    await http.write.setResponse([500, stringToHex('{"price":1}'), ""]);

    await executeResolution(marketId, 0n);
    let market = await predict.read.getMarket([marketId]);
    assert.equal(market.state, 2);
    assert.equal(market.attempts, 1);
    assert.equal(market.outcome, 0);

    await executeResolution(marketId, 1n);
    market = await predict.read.getMarket([marketId]);
    assert.equal(market.state, 2);
    assert.equal(market.attempts, 2);

    await executeResolution(marketId, 2n);
    market = await predict.read.getMarket([marketId]);
    assert.equal(market.state, 4);
    assert.equal(market.attempts, 3);
    assert.equal(market.invalidReason, "http status not 200");

    const [, , , aliceRefund] = await predict.read.stakesOf([marketId, alice.account.address]);
    assert.equal(aliceRefund, parseEther("1"));

    await predict.write.claimRefund([marketId], { account: alice.account });
    await assert.rejects(predict.write.claimRefund([marketId], { account: alice.account }));

    const [, , , bobRefund] = await predict.read.stakesOf([marketId, bob.account.address]);
    assert.equal(bobRefund, parseEther("2"));
  });

  it("treats executor errors and malformed envelopes as failures, never as NO", async function () {
    const marketId = await createMarket();
    await predict.write.bet([marketId, true], {
      account: alice.account,
      value: parseEther("1"),
    });
    await predict.write.bet([marketId, false], {
      account: bob.account,
      value: parseEther("1"),
    });

    await http.write.setResponse([200, stringToHex('{"price":0}'), "executor unavailable"]);
    await executeResolution(marketId, 0n);
    let market = await predict.read.getMarket([marketId]);
    assert.equal(market.state, 2);
    assert.equal(market.outcome, 0);
    assert.equal(market.invalidReason, "");

    await http.write.setMalformed([true]);
    await executeResolution(marketId, 1n);
    market = await predict.read.getMarket([marketId]);
    assert.equal(market.state, 2);
    assert.equal(market.outcome, 0);

    await jq.write.setResult([0n, true]);
    await http.write.setMalformed([false]);
    await http.write.setResponse([200, stringToHex('{"price":0}'), ""]);
    await executeResolution(marketId, 2n);
    market = await predict.read.getMarket([marketId]);
    assert.equal(market.state, 4);
    assert.equal(market.outcome, 0);
    assert.equal(market.invalidReason, "jq extraction failed");
  });
});
