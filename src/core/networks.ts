// The two networks Hindsight can prove facts about. Both registries live on
// testnet; the mainnet one checks mainnet's tier-1 signatures.

import testnetTrust from "./trust-testnet.json" with { type: "json" };
import mainnetTrust from "./trust-mainnet.json" with { type: "json" };

export type NetworkName = "testnet" | "mainnet";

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

export const NETWORKS: Record<NetworkName, Network> = {
  testnet: {
    name: "testnet",
    passphrase: "Test SDF Network ; September 2015",
    archive: "https://history.stellar.org/prd/core-testnet/core_testnet_001",
    rpc: "https://soroban-testnet.stellar.org",
    horizon: "https://horizon-testnet.stellar.org",
    trust: testnetTrust,
  },
  mainnet: {
    name: "mainnet",
    passphrase: "Public Global Stellar Network ; September 2015",
    archive: "https://history.stellar.org/prd/core-live/core_live_001",
    rpc: "https://mainnet.sorobanrpc.com",
    horizon: "https://horizon.stellar.org",
    trust: mainnetTrust,
  },
};

/** Where every Hindsight contract runs. */
export const HOME = NETWORKS.testnet;
