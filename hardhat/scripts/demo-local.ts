/**
 * Walk a market through its whole life on a local simulated node, start to finish,
 * with no testnet and no funded account.
 *
 *   npx hardhat run scripts/demo-local.ts
 *
 * The Ritual precompiles and system contracts do not exist off Ritual Chain, so each
 * one is deployed from contracts/mocks and its runtime code copied to the canonical
 * address with `hardhat_setCode`. That is enough to exercise every path the real chain
 * would take: the Scheduler callback, executor selection, the HTTP and jq reads, the
 * comparison, payouts, and the refund path when the oracle never answers.
 *
 * What it cannot prove is that the real precompiles agree with these mocks. For that
 * you need a live chain.
 */
import { formatEther, parseEther, toHex } from "viem";
import { network } from "hardhat";
import { RITUAL } from "./ritual.ts";

/** Matches the measured Ritual Chain block time. */
const BLOCK_TIME_MS = 195n;

/**
 * Resolution is sent with an explicit gas limit. `eth_estimateGas` searches for the
 * smallest limit at which the transaction succeeds, and the trailing `cancel()` sits
 * inside a try/catch, so an estimate where cancel quietly runs out of forwarded gas
 * still counts as success. The real Scheduler uses the fixed RESOLVE_GAS_LIMIT.
 */
const RESOLVE_GAS = 5_000_000n;

const MARKET_STATE = ["Open", "Closed", "Resolving", "Resolved", "Invalid"];
const OUTCOME = ["Unresolved", "YES", "NO"];
const HTTP_MODE = { Ok: 0, Reverting: 1 } as const;

const connection = await network.create();
const { viem, networkHelpers, provider } = connection;
const publicClient = await viem.getPublicClient();

const rit = (wei: bigint) => `${formatEther(wei)} RITUAL`;
const heading = (text: string) =>
  console.log(`\n── ${text} ${"─".repeat(Math.max(0, 58 - text.length))}`);

/** Copy a freshly deployed mock's runtime code to the address the library hardcodes. */
async function etchAt(deployed: { address: `0x${string}` }, target: `0x${string}`) {
  const code = await publicClient.getCode({ address: deployed.address });
  await provider.request({ method: "hardhat_setCode", params: [target, code] });
}

async function currentBlock() {
  return publicClient.getBlockNumber();
}

// ───────────────────────────────── Setup ─────────────────────────────────

heading("Setup");

const [, alice, bob, executor] = await viem.getWalletClients();

await etchAt(await viem.deployContract("MockHTTP"), RITUAL.httpPrecompile);
await etchAt(await viem.deployContract("MockJQ"), RITUAL.jqPrecompile);
await etchAt(await viem.deployContract("MockScheduler"), RITUAL.scheduler);
await etchAt(await viem.deployContract("MockRitualWallet"), RITUAL.ritualWallet);
await etchAt(await viem.deployContract("MockTEERegistry"), RITUAL.teeServiceRegistry);
console.log("Etched mocks at the canonical Ritual addresses:");
console.log(`  HTTP precompile   ${RITUAL.httpPrecompile}`);
console.log(`  jq precompile     ${RITUAL.jqPrecompile}`);
console.log(`  Scheduler         ${RITUAL.scheduler}`);
console.log(`  RitualWallet      ${RITUAL.ritualWallet}`);
console.log(`  TEEServiceRegistry ${RITUAL.teeServiceRegistry}`);

const http = await viem.getContractAt("MockHTTP", RITUAL.httpPrecompile);
const jq = await viem.getContractAt("MockJQ", RITUAL.jqPrecompile);
const scheduler = await viem.getContractAt("MockScheduler", RITUAL.scheduler);
const registry = await viem.getContractAt("MockTEERegistry", RITUAL.teeServiceRegistry);

await registry.write.setExecutor([executor.account.address, true]);
await http.write.setResponse([200, toHex('{"price":4200}'), ""]);
await jq.write.setResult([true, 4200n]);
console.log(`\nOracle will report a price of 4200, executor ${executor.account.address}`);

const predict = await viem.deployContract("RitualPredict", [BLOCK_TIME_MS]);
await predict.write.fundExecution([500_000n], { value: parseEther("1") });
console.log(`RitualPredict deployed at ${predict.address}`);
console.log(`Execution balance: ${rit(await predict.read.executionBalance())}`);

const asAlice = await viem.getContractAt("RitualPredict", predict.address, {
  client: { wallet: alice },
});
const asBob = await viem.getContractAt("RitualPredict", predict.address, {
  client: { wallet: bob },
});

async function createMarket() {
  await predict.write.createMarket([
    {
      question: "Will ETH/USD be at least $4,000 when this market resolves?",
      oracleUrl: "https://oracle.example/api/oracle/eth",
      jsonPath: ".price",
      target: 4000n,
      comparator: 1, // GTE
      bettingSeconds: 180n,
      resolveDelaySeconds: 60n,
    },
  ]);
  return predict.read.marketCount();
}

async function report(marketId: bigint, label: string) {
  const m = await predict.read.getMarket([marketId]);
  console.log(
    `  ${label.padEnd(22)} state=${MARKET_STATE[m.state]}  outcome=${OUTCOME[m.outcome]}` +
      `  pool=${rit(m.totalYes + m.totalNo)}  attempts=${m.attempts}`,
  );
  return m;
}

async function rollTo(target: bigint) {
  const now = await currentBlock();
  if (target > now) await networkHelpers.mine(Number(target - now));
}

// ────────────────── Scenario 1: the market settles itself ─────────────────

heading("Scenario 1: a market that settles itself");

const id1 = await createMarket();
const m1 = await predict.read.getMarket([id1]);
console.log(`Market #${id1} created at block ${await currentBlock()}`);
console.log(`  betting closes at block ${m1.closeBlock}, Scheduler fires at ${m1.resolveBlock}`);
console.log(`  rule: ${m1.jsonPath} >= ${m1.target}   schedule id ${m1.scheduleId}`);

await asAlice.write.bet([id1, true], { value: parseEther("1") });
await asBob.write.bet([id1, false], { value: parseEther("3") });
console.log("\nalice stakes 1 RITUAL on YES, bob stakes 3 on NO");
await report(id1, "after betting");

await rollTo(m1.closeBlock);
console.log(`\nMined to block ${await currentBlock()} (betting window over)`);
await report(id1, "betting closed");

await rollTo(m1.resolveBlock);
console.log(`\nMined to block ${await currentBlock()}, the Scheduler now fires.`);
console.log("Nobody calls resolve. The contract wakes itself, reads the oracle and settles.");
await scheduler.write.fire([predict.address, 0n, id1], { gas: RESOLVE_GAS });

const settled = await report(id1, "after resolution");
console.log(`  observed value: ${settled.observedValue} (target ${settled.target})`);
console.log(
  `  remaining executions cancelled: ${await scheduler.read.wasCancelled([settled.scheduleId])}`,
);

const before = await publicClient.getBalance({ address: alice.account.address });
await asAlice.write.claimWinnings([id1]);
const after = await publicClient.getBalance({ address: alice.account.address });
console.log(`\nalice claims: +${formatEther(after - before)} RITUAL (1 staked, 4 in the pool)`);

try {
  await asBob.write.claimWinnings([id1]);
  console.log("bob claimed, which should not happen");
} catch {
  console.log("bob cannot claim, he backed the losing side");
}

// ────────────── Scenario 2: an oracle that never answers ──────────────────

heading("Scenario 2: an oracle that never answers");

const id2 = await createMarket();
const m2 = await predict.read.getMarket([id2]);
await asAlice.write.bet([id2, true], { value: parseEther("1") });
await asBob.write.bet([id2, false], { value: parseEther("3") });
console.log(`Market #${id2} created, same stakes. Now the oracle goes down.`);

await http.write.setMode([HTTP_MODE.Reverting]);
await rollTo(m2.resolveBlock);

const maxAttempts = await predict.read.MAX_ATTEMPTS();
const retryInterval = await predict.read.RETRY_INTERVAL_BLOCKS();
for (let i = 0; i < Number(maxAttempts); i++) {
  await scheduler.write.fire([predict.address, BigInt(i), id2], { gas: RESOLVE_GAS });
  await report(id2, `attempt ${i + 1} of ${maxAttempts}`);
  await networkHelpers.mine(Number(retryInterval));
}

const failed = await predict.read.getMarket([id2]);
console.log(`\nreason: ${failed.invalidReason}`);
console.log("A failed read is never recorded as NO. Both sides get their stake back.");

const aliceBefore = await publicClient.getBalance({ address: alice.account.address });
await asAlice.write.claimRefund([id2]);
await asBob.write.claimRefund([id2]);
const aliceAfter = await publicClient.getBalance({ address: alice.account.address });
console.log(`\nalice refunded: +${formatEther(aliceAfter - aliceBefore)} RITUAL`);
console.log(`contract balance now: ${rit(await publicClient.getBalance({ address: predict.address }))}`);

heading("Done");
console.log("Both paths ran end to end without a testnet.");
console.log("What this cannot show is whether the real precompiles agree with these mocks.");

await connection.close();
