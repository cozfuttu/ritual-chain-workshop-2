import hardhatToolboxViemPlugin from "@nomicfoundation/hardhat-toolbox-viem";
import { configVariable, defineConfig } from "hardhat/config";
import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";

// Keep the workshop's copy-to-.env setup functional without an extra dotenv
// dependency. Explicit shell variables still win because loadEnvFile doesn't
// overwrite values already present in process.env.
if (existsSync(".env")) loadEnvFile(".env");

export default defineConfig({
  plugins: [hardhatToolboxViemPlugin],
  solidity: {
    profiles: {
      default: {
        version: "0.8.28",
        settings: {
          optimizer: {
            enabled: true,
            runs: 200,
          },
        },
      },
      production: {
        version: "0.8.28",
        settings: {
          optimizer: {
            enabled: true,
            runs: 200,
          },
        },
      },
    },
  },
  networks: {
    hardhatMainnet: {
      type: "edr-simulated",
      chainType: "l1",
    },
    // Ritual Chain testnet. Requires EIP-1559 (type-2) transactions; viem sends
    // those by default.
    ritual: {
      type: "http",
      chainType: "l1",
      chainId: 1979,
      url: configVariable("RITUAL_RPC_URL", {
        default: "https://rpc.ritualfoundation.org",
      }),
      accounts: [configVariable("RITUAL_PRIVATE_KEY")],
    },
  },
});
