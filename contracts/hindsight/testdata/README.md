# Test data

Real network data, unmodified:

- `mainnet/`, `testnet/`: history archive files (`ledger-`, `scp-`,
  `transactions-`, `results-` checkpoints) and transaction meta, from the
  public SDF archives at history.stellar.org.
- `public.toml`, `testnet.toml`: the trust sets for mainnet tier-1 and
  testnet.

These were copied from [Externalize](https://github.com/Externalize-Labs/externalize)
at commit 42dcbf920493bce64673b7c598832870935f186f (`trust/` and
`crates/externalize-core/tests/fixtures/`). Externalize is licensed under the
Apache License 2.0; its license is in `LICENSE-externalize`. The trust sets
are also in `src/core/trust-*.json`, converted from these files.
