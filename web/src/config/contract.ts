import type { Address } from "viem";
import { predictAbi } from "@/lib/predict-abi";

/**
 * Central place for the on-chain config the UI needs.
 * Everything is read from `NEXT_PUBLIC_*` env vars so the same build can be
 * pointed at different Ritual deployments without code changes.
 */

export const predictAbiConst = predictAbi;

const rawAddress = process.env.NEXT_PUBLIC_PREDICT_ADDRESS?.trim();

/** Deployed RitualPredict address, or `undefined` if not configured. */
export const predictAddress: Address | undefined =
  rawAddress && /^0x[0-9a-fA-F]{40}$/.test(rawAddress)
    ? (rawAddress as Address)
    : undefined;

/** True when the contract address env var is present and well-formed. */
export const isContractConfigured = Boolean(predictAddress);

/**
 * Public URL of the demo oracle route. The HTTP precompile is fetched by a TEE
 * executor in the cloud, so a localhost URL can never resolve — this has to be
 * a tunnel (or any publicly reachable host) before a market can settle.
 */
export const demoOracleUrl = process.env.NEXT_PUBLIC_DEMO_ORACLE_URL?.trim() ?? "";

export const isOracleUrlPublic =
  /^https?:\/\//.test(demoOracleUrl) &&
  !demoOracleUrl.includes("localhost") &&
  !demoOracleUrl.includes("127.0.0.1");

export const ritualChainId = Number(
  process.env.NEXT_PUBLIC_RITUAL_CHAIN_ID ?? "1979",
);

export const ritualRpcUrl =
  process.env.NEXT_PUBLIC_RITUAL_RPC_URL ?? "https://rpc.ritualfoundation.org";

export const explorerBase = "https://explorer.ritualfoundation.org";
