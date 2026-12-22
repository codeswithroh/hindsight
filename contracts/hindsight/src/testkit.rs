//! Real network data for tests: whole history archive files from mainnet
//! and testnet (see testdata/README.md), and helpers to turn them into
//! contract arguments. Also used by the checkout contract's tests.

extern crate std;

use std::io::Read;
use std::vec::Vec as SVec;

use soroban_sdk::{Address, Bytes, BytesN, Env, String, Vec};
pub use stellar_xdr as x;
use stellar_xdr::{Limits, ReadXdr, WriteXdr};

use crate::{Hindsight, HindsightClient, Org, TrustSet, TxProof, TxSet, Vote};

pub const TESTNET: &str = "Test SDF Network ; September 2015";
pub const PUBLIC: &str = "Public Global Stellar Network ; September 2015";

pub fn gunzip(b: &[u8]) -> SVec<u8> {
    let mut out = SVec::new();
    flate2::read::GzDecoder::new(b).read_to_end(&mut out).unwrap();
    out
}

/// Records of a history archive file: gzip of RFC 5531 record-marked XDR.
pub fn frames<T: ReadXdr>(gz: &[u8]) -> SVec<T> {
    let raw = gunzip(gz);
    let mut out = SVec::new();
    let mut p = 0;
    while p < raw.len() {
        let mark = u32::from_be_bytes(raw[p..p + 4].try_into().unwrap());
        let len = (mark & 0x7fff_ffff) as usize;
        out.push(T::from_xdr(&raw[p + 4..p + 4 + len], Limits::none()).unwrap());
        p += 4 + len;
    }
    out
}

pub fn bare<T: ReadXdr>(gz: &[u8]) -> T {
    T::from_xdr(gunzip(gz), Limits::none()).unwrap()
}

pub fn sha(b: &[u8]) -> [u8; 32] {
    use sha2::Digest;
    sha2::Sha256::digest(b).into()
}

pub fn base32(s: &str) -> SVec<u8> {
    const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let (mut bits, mut acc, mut out) = (0u32, 0u64, SVec::new());
    for c in s.bytes() {
        acc = (acc << 5) | A.iter().position(|a| *a == c).unwrap() as u64;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    out
}

pub fn g_key(s: &str) -> [u8; 32] {
    base32(s)[1..33].try_into().unwrap()
}

pub fn trust_set(env: &Env, toml_src: &str, passphrase: &str) -> TrustSet {
    let t: toml::Value = toml::from_str(toml_src).unwrap();
    let mut orgs = Vec::new(env);
    for o in t["org"].as_array().unwrap() {
        let mut validators = Vec::new(env);
        for v in o["validators"].as_array().unwrap() {
            validators.push_back(BytesN::from_array(env, &g_key(v.as_str().unwrap())));
        }
        orgs.push_back(Org {
            name: String::from_str(env, o["name"].as_str().unwrap()),
            threshold: o["threshold"].as_integer().unwrap() as u32,
            validators,
        });
    }
    TrustSet {
        network_id: BytesN::from_array(env, &sha(passphrase.as_bytes())),
        threshold: t["threshold"].as_integer().unwrap() as u32,
        orgs,
    }
}

pub fn members(t: &TrustSet) -> SVec<[u8; 32]> {
    t.orgs.iter().flat_map(|o| o.validators.iter().map(|v| v.to_array()).collect::<SVec<_>>()).collect()
}

/// Every trusted EXTERNALIZE vote for `slot` in an archive `scp` file.
pub fn votes(env: &Env, scp: &[x::ScpHistoryEntry], slot: u32, trusted: &[[u8; 32]]) -> Vec<Vote> {
    let mut out = Vec::new(env);
    for x::ScpHistoryEntry::V0(e) in scp {
        if e.ledger_messages.ledger_seq != slot {
            continue;
        }
        for m in e.ledger_messages.messages.iter() {
            let x::ScpStatementPledges::Externalize(_) = &m.statement.pledges else { continue };
            let x::NodeId(x::PublicKey::PublicKeyTypeEd25519(x::Uint256(k))) = &m.statement.node_id;
            if !trusted.contains(k) || m.statement.slot_index != slot as u64 {
                continue;
            }
            out.push_back(Vote {
                statement: Bytes::from_slice(env, &m.statement.to_xdr(Limits::none()).unwrap()),
                signature: BytesN::from_array(env, m.signature.0.as_slice().try_into().unwrap()),
            });
        }
    }
    out
}

pub fn header_bytes(env: &Env, headers: &[x::LedgerHeaderHistoryEntry], seq: u32) -> Bytes {
    let h = headers.iter().find(|h| h.header.ledger_seq == seq).unwrap();
    Bytes::from_slice(env, &h.header.to_xdr(Limits::none()).unwrap())
}

pub fn tx_set_bytes(entry: &x::TransactionHistoryEntry) -> SVec<u8> {
    let x::TransactionHistoryEntryExt::V1(set) = &entry.ext else { panic!("legacy set") };
    set.to_xdr(Limits::none()).unwrap()
}

pub fn setup<'a>(env: &'a Env, toml_src: &str, passphrase: &str) -> (HindsightClient<'a>, TrustSet) {
    env.cost_estimate().budget().reset_unlimited();
    let t = trust_set(env, toml_src, passphrase);
    let id = env.register(Hindsight, (t.clone(),));
    (HindsightClient::new(env, &id), t)
}

pub const MAINNET_TOML: &str = include_str!("../testdata/public.toml");
pub const TESTNET_TOML: &str = include_str!("../testdata/testnet.toml");

pub struct Mainnet {
    pub headers: SVec<x::LedgerHeaderHistoryEntry>,
    pub scp: SVec<x::ScpHistoryEntry>,
    pub next_set: SVec<u8>,
}

pub fn mainnet() -> Mainnet {
    let headers = frames(include_bytes!("../testdata/mainnet/ledger-03dca33f.xdr.gz"));
    let scp = frames(include_bytes!("../testdata/mainnet/scp-03dca37f.xdr.gz"));
    let next: SVec<x::TransactionHistoryEntry> =
        frames(include_bytes!("../testdata/mainnet/transactions-64791360.xdr.gz"));
    Mainnet { headers, scp, next_set: tx_set_bytes(&next[0]) }
}


pub fn stage_all(client: &HindsightClient, owner: &Address, env: &Env, set: &[u8], chunk: usize) {
    for (i, c) in set.chunks(chunk).enumerate() {
        client.stage(owner, &Bytes::from_slice(env, c), &(i == 0));
    }
}

/// The mainnet ledger the fixtures cover, certified on a fresh registry.
pub const MAINNET_LEDGER: u32 = 64791359;

pub fn certified_mainnet<'a>(env: &'a Env) -> HindsightClient<'a> {
    let (client, t) = setup(env, MAINNET_TOML, PUBLIC);
    let m = mainnet();
    let header = header_bytes(env, &m.headers, MAINNET_LEDGER);
    client.certify(&header, &votes(env, &m.scp, MAINNET_LEDGER + 1, &members(&t)), &TxSet::Inline(Bytes::from_slice(env, &m.next_set)));
    client
}

pub fn mainnet_results() -> x::TransactionHistoryResultEntry {
    bare(include_bytes!("../testdata/mainnet/results-64791359.xdr.gz"))
}

/// Every transaction envelope applied in the fixture mainnet ledger.
pub fn mainnet_envelopes() -> SVec<x::TransactionEnvelope> {
    let txs: x::TransactionHistoryEntry = bare(include_bytes!("../testdata/mainnet/transactions-64791359.xdr.gz"));
    let x::TransactionHistoryEntryExt::V1(x::GeneralizedTransactionSet::V1(set)) = &txs.ext else { panic!() };
    let mut out = SVec::new();
    for phase in set.phases.iter() {
        match phase {
            x::TransactionPhase::V0(cs) => {
                for x::TxSetComponent::TxsetCompTxsMaybeDiscountedFee(c) in cs.iter() {
                    out.extend(c.txs.iter().cloned());
                }
            }
            x::TransactionPhase::V1(p) => {
                for stage in p.execution_stages.iter() {
                    for cluster in stage.0.iter() {
                        out.extend(cluster.0.iter().cloned());
                    }
                }
            }
        }
    }
    out
}

/// The proof for one transaction of the fixture mainnet ledger.
pub fn mainnet_proof(env: &Env, envelope: &x::TransactionEnvelope) -> TxProof {
    let m = mainnet();
    TxProof {
        header: header_bytes(env, &m.headers, MAINNET_LEDGER),
        results: Bytes::from_slice(env, &mainnet_results().tx_result_set.to_xdr(Limits::none()).unwrap()),
        envelope: Bytes::from_slice(env, &envelope.to_xdr(Limits::none()).unwrap()),
    }
}
