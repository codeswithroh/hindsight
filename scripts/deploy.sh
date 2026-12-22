#!/usr/bin/env bash
# Builds the contracts and deploys them to Stellar testnet:
#   - a Hindsight registry for testnet ledgers (SDF's validators, 2 of 3)
#   - a Hindsight registry for mainnet ledgers (tier-1, 7 of 10 organizations)
#   - Checkout, which settles invoices through either registry
# Needs Stellar CLI 30+ (set STELLAR_CLI to its path if `stellar` is older).
# Writes deployments/testnet.json and src/core/spec.json. Run `npm run demo`
# afterwards to refresh the demo records.
set -euo pipefail
cd "$(dirname "$0")/.."

CLI_BIN=${STELLAR_CLI:-stellar}
CLI=("$CLI_BIN" --config-dir "$PWD/.stellar")
NET=(--network testnet --source-account deployer)
DAYS=${HINDSIGHT_DAYS:-60}

"${CLI[@]}" keys address deployer >/dev/null 2>&1 || "${CLI[@]}" keys generate deployer --network testnet --fund
DEPLOYER=$("${CLI[@]}" keys address deployer)

"$CLI_BIN" contract build
OUT=target/wasm32v1-none/release
upload() { "${CLI[@]}" contract upload --wasm "$1" "${NET[@]}"; }
# Keep code and instances live through judging. Code rent is charged on its
# in-memory size and dwarfs everything else, so the contracts never extend
# their own code; the deployer pays for it once, here.
extend() { "${CLI[@]}" contract extend "$@" --ledgers-to-extend $((DAYS * 17280)) "${NET[@]}" >/dev/null; }

HINDSIGHT_HASH=$(upload $OUT/hindsight.wasm)
CHECKOUT_HASH=$(upload $OUT/checkout.wasm)

TESTNET_TRUST=$(node scripts/trust-arg.mjs src/core/trust-testnet.json "Test SDF Network ; September 2015")
MAINNET_TRUST=$(node scripts/trust-arg.mjs src/core/trust-mainnet.json "Public Global Stellar Network ; September 2015")
TESTNET_ID=$("${CLI[@]}" contract deploy --wasm-hash "$HINDSIGHT_HASH" "${NET[@]}" -- --trust "$TESTNET_TRUST")
MAINNET_ID=$("${CLI[@]}" contract deploy --wasm-hash "$HINDSIGHT_HASH" "${NET[@]}" -- --trust "$MAINNET_TRUST")
CHECKOUT_ID=$("${CLI[@]}" contract deploy --wasm-hash "$CHECKOUT_HASH" "${NET[@]}")

extend --wasm-hash "$HINDSIGHT_HASH"
extend --wasm-hash "$CHECKOUT_HASH"
for ID in "$TESTNET_ID" "$MAINNET_ID" "$CHECKOUT_ID"; do extend --id "$ID"; done

cat > deployments/testnet.json <<JSON
{
  "home": "testnet",
  "passphrase": "Test SDF Network ; September 2015",
  "rpc": "https://soroban-testnet.stellar.org",
  "registries": {
    "testnet": "$TESTNET_ID",
    "mainnet": "$MAINNET_ID"
  },
  "checkout": "$CHECKOUT_ID",
  "deployer": "$DEPLOYER",
  "wasm": {
    "hindsight": "$HINDSIGHT_HASH",
    "checkout": "$CHECKOUT_HASH"
  }
}
JSON
cat deployments/testnet.json

spec() { "$CLI_BIN" contract info interface --quiet --wasm "$1" --output xdr-base64; }
printf '{\n  "hindsight": "%s",\n  "checkout": "%s"\n}\n' "$(spec $OUT/hindsight.wasm)" "$(spec $OUT/checkout.wasm)" > src/core/spec.json
