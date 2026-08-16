/**
 * Export the compiled RitualPredict ABI for any frontend or indexer consumer.
 *
 *   npx hardhat build && npx hardhat run scripts/export-abi.ts
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const artifactPath = resolve(here, "../artifacts/contracts/RitualPredict.sol/RitualPredict.json");
const outputPath = resolve(here, "../generated/RitualPredict.abi.json");

const artifact = JSON.parse(await readFile(artifactPath, "utf8")) as { abi: unknown[] };

const file = `${JSON.stringify(artifact.abi, null, 2)}\n`;

await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, file, "utf8");

console.log(`Wrote ${artifact.abi.length} ABI entries to ${outputPath}`);
