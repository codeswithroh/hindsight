// The two networks Hindsight can prove facts about. Both registries live on
// testnet; the mainnet one checks mainnet's tier-1 signatures.

import testnetTrust from "./trust-testnet.json" with { type: "json" };
import mainnetTrust from "./trust-mainnet.json" with { type: "json" };
import mainnetFeb2026Trust from "./trust-mainnet-2026-02.json" with { type: "json" };

/**
 * Whose ledgers a registry certifies. Validators change, so old mainnet
 * ledgers need the registry of their own era: "mainnet-2026-02" trusts the
 * organizations mainnet's validators signed for then (`npm run trust`).
 */
export type NetworkName = "testnet" | "mainnet" | "mainnet-2026-02";

export interface TrustSetJson {
  network: string;
  threshold: number;
  orgs: { name: string; threshold: number; validators: string[] }[];
}

export interface Network {
  name: NetworkName;
  passphrase: string;
  archive: string;
  rpc: string;
  horizon: string;
  trust: TrustSetJson;
}

const mainnet: Omit<Network, "name" | "trust"> = {
  passphrase: "Public Global Stellar Network ; September 2015",
  archive: "https://history.stellar.org/prd/core-live/core_live_001",
  rpc: "https://mainnet.sorobanrpc.com",
  horizon: "https://horizon.stellar.org",
};

export const NETWORKS: Record<NetworkName, Network> = {
  testnet: {
    name: "testnet",
    passphrase: "Test SDF Network ; September 2015",
    archive: "https://history.stellar.org/prd/core-testnet/core_testnet_001",
    rpc: "https://soroban-testnet.stellar.org",
    horizon: "https://horizon-testnet.stellar.org",
    trust: testnetTrust,
  },
  mainnet: { ...mainnet, name: "mainnet", trust: mainnetTrust },
  "mainnet-2026-02": { ...mainnet, name: "mainnet-2026-02", trust: mainnetFeb2026Trust },
};

/** Where every Hindsight contract runs. */
export const HOME = NETWORKS.testnet;
