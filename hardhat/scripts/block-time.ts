/**
 * Measure Ritual Chain's current block time.
 *
 * The contract converts human durations ("betting open for 3 minutes") into block
 * counts, so this number is the one input worth checking before a workshop.
 *
 *   npx hardhat run scripts/block-time.ts
 */
import { createPublicClient, defineChain, http } from "viem";
import { RITUAL, measureBlockTimeMs } from "./ritual.ts";

const rpcUrl = process.env.RITUAL_RPC_URL ?? "https://rpc.ritualfoundation.org";

const chain = defineChain({
  id: RITUAL.chainId,
  name: "Ritual Chain",
  nativeCurrency: { name: "RITUAL", symbol: "RITUAL", decimals: 18 },
  rpcUrls: {
    default: {
      http: [rpcUrl],
    },
  },
});
const publicClient = createPublicClient({
  chain,
  transport: http(rpcUrl, { retryCount: 1, timeout: 15_000 }),
});

async function main() {
  const latest = await publicClient.getBlockNumber();
  const blockTimeMs = await measureBlockTimeMs(publicClient, 200);

  console.log(`Latest block:      ${latest}`);
  console.log(`Avg block time:    ${blockTimeMs.toFixed(2)} ms (sampled over 200 blocks)`);
  console.log("");
  console.log(`Suggested BLOCK_TIME_MS for deployment: ${Math.round(blockTimeMs)}`);
  console.log("");
  console.log("At that rate:");
  for (const seconds of [60, 180, 300, 900]) {
    console.log(`  ${String(seconds).padStart(4)}s = ${Math.ceil((seconds * 1000) / blockTimeMs)} blocks`);
  }
}

try {
  await main();
} catch (error) {
  const detail = error instanceof Error ? error.message.split("\n", 1)[0] : String(error);
  console.error("");
  console.error(`Ritual testnet RPC is unavailable at ${rpcUrl}.`);
  console.error("Live deployment is deferred; the reproducible local build and test suite remain valid.");
  console.error(`RPC error: ${detail}`);
  process.exitCode = 1;
}
