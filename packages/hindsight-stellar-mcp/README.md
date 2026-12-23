# hindsight-stellar-mcp

An MCP server that lets an AI agent check Stellar payments against the validators' own signatures, bill for its work, and hold others to their promises. Built on [Hindsight](https://github.com/codeswithroh/hindsight).

```bash
claude mcp add hindsight -- npx -y hindsight-stellar-mcp
```

Any other client:

```json
{ "mcpServers": { "hindsight": { "command": "npx", "args": ["-y", "hindsight-stellar-mcp"] } } }
```

Then ask: *"Prove mainnet transaction 2b6948d7964e26e3273671884778fdb73fbb67e310634220f246c8c2f680abf3 and tell me who was paid."*

| Tool | What it does |
| --- | --- |
| `hindsight_status` | registries, trust thresholds, how far the archive has published |
| `hindsight_prove_transaction` | who paid whom, how much, with which memo, proven on-chain |
| `hindsight_prove_call` | a contract call's return value and events |
| `hindsight_open_invoice`, `hindsight_get_invoice`, `hindsight_pay_invoice`, `hindsight_settle_invoice` | invoices that settle from a proof |
| `hindsight_rescue_invoice` | settle a payment sent without its memo |
| `hindsight_make_promise`, `hindsight_get_promise`, `hindsight_keep_promise`, `hindsight_claim_promise` | a payment promised by a deadline, backed by a bond |
| `hindsight_list_feeds`, `hindsight_quote_price`, `hindsight_update_price` | prices from proven trades |

Long proofs answer `running` after 15 seconds; calling the tool again with the same arguments picks up the result.

It reads mainnet and writes only to testnet, with throwaway wallets it makes in `~/.hindsight`. To use your own testnet accounts, set `HINDSIGHT_RELAYER_SECRET` (pays fees, locks bonds) and `HINDSIGHT_CUSTOMER_SECRET` (pays and rescues invoices). Never put a mainnet key there.

Apache-2.0
