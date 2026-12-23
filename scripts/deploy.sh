#!/usr/bin/env bash
# Builds the contracts and deploys them to Stellar testnet:
#   - a Hindsight registry for testnet ledgers (SDF's validators, 2 of 3)
#   - a Hindsight registry for mainnet ledgers (tier-1, 7 of 10 organizations)
#   - Checkout, Tape and Pledge, which act on what the registries prove
# With `apps`, keeps the registries (and everything they have certified) and
# deploys only those last three:
#   bash scripts/deploy.sh apps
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

saved() { node -p "require('./deployments/testnet.json').$1"; }
deploy() { "${CLI[@]}" contract deploy --wasm-hash "$1" "${NET[@]}"; }

if [ "${1:-}" = apps ]; then
  HINDSIGHT_HASH=$(saved wasm.hindsight)
  TESTNET_ID=$(saved registries.testnet)
  MAINNET_ID=$(saved registries.mainnet)
else
  HINDSIGHT_HASH=$(upload $OUT/hindsight.wasm)
  TESTNET_TRUST=$(node scripts/trust-arg.mjs src/core/trust-testnet.json "Test SDF Network ; September 2015")
  MAINNET_TRUST=$(node scripts/trust-arg.mjs src/core/trust-mainnet.json "Public Global Stellar Network ; September 2015")
  TESTNET_ID=$("${CLI[@]}" contract deploy --wasm-hash "$HINDSIGHT_HASH" "${NET[@]}" -- --trust "$TESTNET_TRUST")
  MAINNET_ID=$("${CLI[@]}" contract deploy --wasm-hash "$HINDSIGHT_HASH" "${NET[@]}" -- --trust "$MAINNET_TRUST")
  extend --wasm-hash "$HINDSIGHT_HASH"
  extend --id "$TESTNET_ID"
  extend --id "$MAINNET_ID"
fi

CHECKOUT_HASH=$(upload $OUT/checkout.wasm)
TAPE_HASH=$(upload $OUT/tape.wasm)
PLEDGE_HASH=$(upload $OUT/pledge.wasm)
CHECKOUT_ID=$(deploy "$CHECKOUT_HASH")
TAPE_ID=$(deploy "$TAPE_HASH")
PLEDGE_ID=$(deploy "$PLEDGE_HASH")
for HASH in "$CHECKOUT_HASH" "$TAPE_HASH" "$PLEDGE_HASH"; do extend --wasm-hash "$HASH"; done
for ID in "$CHECKOUT_ID" "$TAPE_ID" "$PLEDGE_ID"; do extend --id "$ID"; done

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
  "tape": "$TAPE_ID",
  "pledge": "$PLEDGE_ID",
  "deployer": "$DEPLOYER",
  "wasm": {
    "hindsight": "$HINDSIGHT_HASH",
    "checkout": "$CHECKOUT_HASH",
    "tape": "$TAPE_HASH",
    "pledge": "$PLEDGE_HASH"
  }
}
JSON
cat deployments/testnet.json

spec() { "$CLI_BIN" contract info interface --quiet --wasm "$1" --output xdr-base64; }
{
  echo '{'
  for NAME in hindsight checkout tape pledge; do
    printf '  "%s": "%s"%s\n' "$NAME" "$(spec $OUT/$NAME.wasm)" "$([ $NAME = pledge ] || echo ,)"
  done
  echo '}'
} > src/core/spec.json
