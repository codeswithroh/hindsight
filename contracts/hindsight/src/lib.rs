//! Hindsight: Soroban contracts that can check what already happened on Stellar.
//!
//! The registry certifies ledger headers from the validators' own signatures:
//! a quorum of a fixed trust set must EXTERNALIZE ledger N+1's value, whose
//! transaction set names `SHA-256(header N)` as its previous ledger. From a
//! certified header, anyone can prove a transaction's outcome and contents,
//! because the header commits to the result set and each result names the
//! hash of its transaction.
//!
//! Older ledgers can also be certified eight at a time with a zero-knowledge
//! proof that their headers hash into a certified one (see `zk`).
//!
//! The method follows Externalize (github.com/Externalize-Labs/externalize,
//! Apache-2.0), which verifies the same chain of commitments off-chain.

#![no_std]

extern crate alloc;

use alloc::vec::Vec as AVec;
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address, Bytes, BytesN, Env,
    String, Vec, U256,
};
pub use zk::Groth16Proof;

mod ledger;
mod skip;
mod stage;
mod tx;
mod xdr;
mod zk;
mod zk_consts;

#[cfg(test)]
mod test;
#[cfg(test)]
mod zk_test;
#[cfg(any(test, feature = "testkit"))]
pub mod testkit;

/// One organization in the trust set: `threshold` of its validators must sign.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Org {
    pub name: String,
    pub threshold: u32,
    pub validators: Vec<BytesN<32>>,
}

/// Whose signatures certify a ledger: `threshold` organizations, each
/// satisfied by its own threshold. Fixed when the registry is created.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TrustSet {
    /// SHA-256 of the network passphrase; SCP signatures are bound to it.
    pub network_id: BytesN<32>,
    pub threshold: u32,
    pub orgs: Vec<Org>,
}

/// One validator's signed SCP statement, as XDR, and its signature.
#[contracttype]
#[derive(Clone, Debug)]
pub struct Vote {
    pub statement: Bytes,
    pub signature: BytesN<64>,
}

/// Ledger N+1's transaction set: sent whole, or staged earlier in chunks.
#[contracttype]
#[derive(Clone, Debug)]
pub enum TxSet {
    Inline(Bytes),
    Staged(Address),
    /// Ledger N+1 externalized a CAP-83 empty-tx-set value, which names the
    /// previous ledger itself.
    None,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Certified {
    pub ledger: u32,
    pub hash: BytesN<32>,
    pub close_time: u64,
}

/// What a caller presents to prove a transaction: the certified header of
/// its ledger, that ledger's result set, and the transaction envelope.
#[contracttype]
#[derive(Clone, Debug)]
pub struct TxProof {
    pub header: Bytes,
    pub results: Bytes,
    pub envelope: Bytes,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Memo {
    None,
    Text(Bytes),
    Id(u64),
    Hash(BytesN<32>),
    Return(BytesN<32>),
}

/// A PAYMENT or PATH_PAYMENT_STRICT_RECEIVE in a proven transaction.
/// `code` is empty for XLM; accounts are raw Ed25519 keys.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Payment {
    pub op: u32,
    pub from: BytesN<32>,
    pub to: BytesN<32>,
    pub to_muxed_id: Option<u64>,
    pub code: Bytes,
    pub issuer: Option<BytesN<32>>,
    pub amount: i64,
}

/// A transaction the network applied, as proven from a certified ledger.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProvenTx {
    pub ledger: u32,
    pub close_time: u64,
    pub hash: BytesN<32>,
    pub success: bool,
    pub fee_charged: i64,
    pub source: BytesN<32>,
    pub memo: Memo,
    pub operations: u32,
    pub payments: Vec<Payment>,
}

/// A contract event a proven call emitted. `contract` is the emitting
/// contract's ID; topics and data are `SCVal` XDR, which callers decode
/// with `FromXdr` into the types they expect (`Address`, `i128`, ...).
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProvenEvent {
    pub contract: Option<BytesN<32>>,
    pub topics: Vec<Bytes>,
    pub data: Bytes,
}

/// A Soroban contract call the network applied: its transaction, return
/// value and events.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProvenCall {
    pub tx: ProvenTx,
    pub op: u32,
    pub return_value: Bytes,
    pub events: Vec<ProvenEvent>,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// Bytes that are not the XDR they claim to be.
    Malformed = 1,
    /// The trust set given at creation breaks a structural rule.
    BadTrustSet = 2,
    /// A vote for a slot other than ledger N+1.
    WrongSlot = 3,
    /// A vote from a validator outside the trust set.
    Untrusted = 4,
    /// Votes that externalize different values.
    Conflict = 5,
    /// The transaction set does not hash to the externalized value's txSetHash.
    TxSetMismatch = 6,
    /// The votes do not satisfy the trust set.
    NoQuorum = 7,
    /// Ledger N+1's transaction set names a different previous ledger.
    HeaderNotCommitted = 8,
    /// The header is not certified here.
    NotCertified = 9,
    /// The result set does not match the header's txSetResultHash.
    ResultsMismatch = 10,
    /// The ledger's results have no entry for this transaction.
    NotInLedger = 11,
    /// Headers that do not link by previousLedgerHash.
    BrokenChain = 12,
    /// No staged transaction set for this address.
    NothingStaged = 13,
    /// The operation is not a successful contract call.
    NotACall = 14,
    /// The return value and events do not match what the result committed to.
    CallMismatch = 15,
    /// The zero-knowledge proof does not verify.
    BadProof = 16,
    /// The header is not in the batch, or its Merkle path does not reach the root.
    NotInBatch = 17,
}

#[contracttype]
enum Key {
    Trust,
    Header(u32),
    Newest,
    Stage(Address),
    Batch(u32),
}

#[contractevent(topics = ["batch"], data_format = "vec")]
pub struct BatchCertified {
    #[topic]
    pub end: u32,
    pub root: U256,
    pub before: BytesN<32>,
}

#[contractevent(topics = ["certified"], data_format = "vec")]
pub struct LedgerCertified {
    #[topic]
    pub ledger: u32,
    pub hash: BytesN<32>,
    pub close_time: u64,
}

/// Certified headers stay readable for about 180 days after their last use.
/// How long a certified header stays live: about 30 days. Anyone can extend
/// it further with an ExtendFootprintTTL operation; nothing here extends the
/// instance, whose TTL also covers the code and is extended at deployment.
const HEADER_TTL: u32 = 30 * 17_280;
const STAGE_TTL: u32 = 17_280;
const GENERALIZED_TX_SET_V1: [u8; 4] = [0, 0, 0, 1];
const ENVELOPE_TYPE_SCP: [u8; 4] = [0, 0, 0, 1];

fn malformed<T>(env: &Env) -> impl FnOnce(xdr::E) -> T + '_ {
    move |_| panic_with_error!(env, Error::Malformed)
}

fn sha256(env: &Env, b: &Bytes) -> [u8; 32] {
    env.crypto().sha256(b).to_array()
}

fn trust(env: &Env) -> TrustSet {
    env.storage().instance().get(&Key::Trust).unwrap()
}

fn check_trust(env: &Env, t: &TrustSet) {
    let mut seen: AVec<[u8; 32]> = AVec::new();
    if t.threshold == 0 || t.threshold > t.orgs.len() {
        panic_with_error!(env, Error::BadTrustSet);
    }
    for org in t.orgs.iter() {
        if org.threshold == 0 || org.threshold > org.validators.len() {
            panic_with_error!(env, Error::BadTrustSet);
        }
        for v in org.validators.iter() {
            let k = v.to_array();
            if seen.contains(&k) {
                panic_with_error!(env, Error::BadTrustSet);
            }
            seen.push(k);
        }
    }
}

/// The value a quorum of the trust set externalized for `slot`.
fn externalized(env: &Env, t: &TrustSet, votes: &Vec<Vote>, slot: u64) -> AVec<u8> {
    let mut value: Option<AVec<u8>> = None;
    let mut signed: AVec<[u8; 32]> = AVec::new();
    for vote in votes.iter() {
        let raw = vote.statement.to_alloc_vec();
        let st = ledger::externalize(&raw).unwrap_or_else(malformed(env));
        if st.slot != slot {
            panic_with_error!(env, Error::WrongSlot);
        }
        let member = t.orgs.iter().any(|o| o.validators.iter().any(|v| v.to_array() == st.node));
        if !member {
            panic_with_error!(env, Error::Untrusted);
        }
        match &value {
            None => value = Some(st.value.to_vec()),
            Some(v) if v.as_slice() == st.value => {}
            Some(_) => panic_with_error!(env, Error::Conflict),
        }
        // networkID || ENVELOPE_TYPE_SCP || statement, signed directly (no pre-hash).
        let mut msg = Bytes::from_array(env, &t.network_id.to_array());
        msg.extend_from_array(&ENVELOPE_TYPE_SCP);
        msg.append(&vote.statement);
        env.crypto().ed25519_verify(&BytesN::from_array(env, &st.node), &msg, &vote.signature);
        if !signed.contains(&st.node) {
            signed.push(st.node);
        }
    }
    let orgs = t
        .orgs
        .iter()
        .filter(|o| o.validators.iter().filter(|v| signed.contains(&v.to_array())).count() as u32 >= o.threshold)
        .count() as u32;
    match value {
        Some(v) if orgs >= t.threshold => v,
        _ => panic_with_error!(env, Error::NoQuorum),
    }
}

fn store_header(env: &Env, seq: u32, hash: &BytesN<32>, close_time: u64) -> Certified {
    let key = Key::Header(seq);
    env.storage().persistent().set(&key, hash);
    env.storage().persistent().extend_ttl(&key, HEADER_TTL, HEADER_TTL);
    let newest: u32 = env.storage().instance().get(&Key::Newest).unwrap_or(0);
    if seq > newest {
        env.storage().instance().set(&Key::Newest, &seq);
    }
    LedgerCertified { ledger: seq, hash: hash.clone(), close_time }.publish(env);
    Certified { ledger: seq, hash: hash.clone(), close_time }
}

/// The certified header's parsed fields, or `NotCertified`.
fn certified_header(env: &Env, header: &Bytes) -> ledger::Header {
    let raw = header.to_alloc_vec();
    let h = ledger::header(&raw).unwrap_or_else(malformed(env));
    let stored: Option<BytesN<32>> = env.storage().persistent().get(&Key::Header(h.seq));
    if stored.map(|s| s.to_array()) != Some(sha256(env, header)) {
        panic_with_error!(env, Error::NotCertified);
    }
    h
}

fn bytes(env: &Env, b: &[u8]) -> Bytes {
    Bytes::from_slice(env, b)
}

/// Checks a transaction proof against a certified header and reads the
/// transaction. `on_ops` sees the operation results of a successful one.
fn prove(env: &Env, proof: &TxProof, on_ops: impl FnOnce(&[&[u8]])) -> (ProvenTx, ()) {
    let t = trust(env);
    let h = certified_header(env, &proof.header);
    if sha256(env, &proof.results) != h.tx_set_result_hash {
        panic_with_error!(env, Error::ResultsMismatch);
    }

    let envelope = proof.envelope.to_alloc_vec();
    let e = tx::envelope(&envelope).unwrap_or_else(malformed(env));
    let mut payload = Bytes::from_array(env, &t.network_id.to_array());
    payload.append(&bytes(env, &e.tagged));
    let tx_hash = sha256(env, &payload);

    let results = proof.results.to_alloc_vec();
    let outcome = ledger::find_result(&results, &tx_hash)
        .unwrap_or_else(malformed(env))
        .unwrap_or_else(|| panic_with_error!(env, Error::NotInLedger));
    if outcome.success {
        let mut ops = AVec::new();
        ledger::operation_results(outcome.result, &mut ops).unwrap_or_else(malformed(env));
        on_ops(&ops);
    }
    let body = tx::body(e.tx, e.v0).unwrap_or_else(malformed(env));

    let mut payments = Vec::new(env);
    for p in body.payments.iter() {
        payments.push_back(Payment {
            op: p.op,
            from: BytesN::from_array(env, &p.from.key),
            to: BytesN::from_array(env, &p.to.key),
            to_muxed_id: p.to.id,
            code: bytes(env, p.asset.code),
            issuer: p.asset.issuer.map(|k| BytesN::from_array(env, &k)),
            amount: p.amount,
        });
    }
    let memo = match body.memo {
        tx::Memo::None => Memo::None,
        tx::Memo::Text(s) => Memo::Text(bytes(env, s)),
        tx::Memo::Id(id) => Memo::Id(id),
        tx::Memo::Hash(x) => Memo::Hash(BytesN::from_array(env, &x)),
        tx::Memo::Return(x) => Memo::Return(BytesN::from_array(env, &x)),
    };
    let proven = ProvenTx {
        ledger: h.seq,
        close_time: h.close_time,
        hash: BytesN::from_array(env, &tx_hash),
        success: outcome.success,
        fee_charged: outcome.fee_charged,
        source: BytesN::from_array(env, &body.source.key),
        memo,
        operations: body.operations,
        payments,
    };
    (proven, ())
}

#[contract]
pub struct Hindsight;

#[contractimpl]
impl Hindsight {
    /// Creates a registry for one network and trust set. Neither can change:
    /// a new trust set means a new registry, so no one can quietly swap whose
    /// signatures count.
    pub fn __constructor(env: Env, trust: TrustSet) {
        check_trust(&env, &trust);
        env.storage().instance().set(&Key::Trust, &trust);
    }

    pub fn trust_set(env: Env) -> TrustSet {
        trust(&env)
    }

    /// The certified hash of ledger `seq`'s header, if any.
    pub fn header_hash(env: Env, seq: u32) -> Option<BytesN<32>> {
        env.storage().persistent().get(&Key::Header(seq))
    }

    /// The highest certified ledger.
    pub fn newest(env: Env) -> u32 {
        env.storage().instance().get(&Key::Newest).unwrap_or(0)
    }

    /// Certifies ledger N's header. `votes` are EXTERNALIZE statements for
    /// slot N+1 from a quorum of the trust set; `next_tx_set` is ledger N+1's
    /// transaction set, which names `SHA-256(header)` as its previous ledger.
    pub fn certify(env: Env, header: Bytes, votes: Vec<Vote>, next_tx_set: TxSet) -> Certified {
        let t = trust(&env);
        let raw = header.to_alloc_vec();
        let h = ledger::header(&raw).unwrap_or_else(malformed(&env));
        let hash = sha256(&env, &header);

        let next = u64::from(h.seq) + 1;
        let value = externalized(&env, &t, &votes, next);
        let value = ledger::value(&value).unwrap_or_else(malformed(&env));

        let previous = match (value.empty_previous, next_tx_set) {
            (Some(previous), TxSet::None) => previous,
            (None, TxSet::Inline(set)) => {
                let mut head = [0u8; 36];
                if set.len() < 36 {
                    panic_with_error!(&env, Error::Malformed);
                }
                set.slice(0..36).copy_into_slice(&mut head);
                if head[..4] != GENERALIZED_TX_SET_V1 {
                    panic_with_error!(&env, Error::Malformed);
                }
                if sha256(&env, &set) != value.tx_set_hash {
                    panic_with_error!(&env, Error::TxSetMismatch);
                }
                head[4..36].try_into().unwrap()
            }
            (None, TxSet::Staged(owner)) => {
                // Authorize with no arguments: a full require_auth would copy the
                // header and votes into the auth entry, doubling the transaction.
                owner.require_auth_for_args(Vec::new(&env));
                let key = Key::Stage(owner);
                let saved: Bytes =
                    env.storage().temporary().get(&key).unwrap_or_else(|| panic_with_error!(&env, Error::NothingStaged));
                env.storage().temporary().remove(&key);
                let saved = saved.to_alloc_vec();
                let previous: [u8; 32] = saved[..32].try_into().unwrap();
                let sha = stage::Sha::load(&saved[32..]).unwrap_or_else(|| panic_with_error!(&env, Error::Malformed));
                if sha.finish() != value.tx_set_hash {
                    panic_with_error!(&env, Error::TxSetMismatch);
                }
                previous
            }
            _ => panic_with_error!(&env, Error::TxSetMismatch),
        };
        if previous != hash {
            panic_with_error!(&env, Error::HeaderNotCommitted);
        }
        store_header(&env, h.seq, &BytesN::from_array(&env, &hash), h.close_time)
    }

    /// Sends part of a transaction set too large for one transaction. Start
    /// with `first = true`; then `certify` with `TxSet::Staged(owner)`.
    pub fn stage(env: Env, owner: Address, chunk: Bytes, first: bool) -> u64 {
        // No arguments in the authorization: require_auth would copy the chunk
        // into the auth entry and double the transaction's size.
        owner.require_auth_for_args(Vec::new(&env));
        let key = Key::Stage(owner);
        let data = chunk.to_alloc_vec();
        let (previous, mut sha) = if first {
            if data.len() < 36 || data[..4] != GENERALIZED_TX_SET_V1 {
                panic_with_error!(&env, Error::Malformed);
            }
            let previous: [u8; 32] = data[4..36].try_into().unwrap();
            (previous, stage::Sha::new())
        } else {
            let saved: Bytes =
                env.storage().temporary().get(&key).unwrap_or_else(|| panic_with_error!(&env, Error::NothingStaged));
            let saved = saved.to_alloc_vec();
            let previous: [u8; 32] = saved[..32].try_into().unwrap();
            (previous, stage::Sha::load(&saved[32..]).unwrap_or_else(|| panic_with_error!(&env, Error::Malformed)))
        };
        sha.update(&data);
        let mut out = AVec::from(previous);
        out.extend_from_slice(&sha.save());
        env.storage().temporary().set(&key, &bytes(&env, &out));
        env.storage().temporary().extend_ttl(&key, STAGE_TTL, STAGE_TTL);
        sha.len
    }

    /// Certifies older ledgers from a certified one. `headers` runs newest
    /// first: a certified header, then each predecessor in turn. Stores the
    /// oldest and returns it.
    pub fn certify_ancestors(env: Env, headers: Vec<Bytes>) -> Certified {
        let first = headers.get(0).unwrap_or_else(|| panic_with_error!(&env, Error::BrokenChain));
        let mut h = certified_header(&env, &first);
        let mut hash = sha256(&env, &first);
        for header in headers.iter().skip(1) {
            let raw = header.to_alloc_vec();
            let older = ledger::header(&raw).unwrap_or_else(malformed(&env));
            let older_hash = sha256(&env, &header);
            if older_hash != h.previous || older.seq + 1 != h.seq {
                panic_with_error!(&env, Error::BrokenChain);
            }
            h = older;
            hash = older_hash;
        }
        store_header(&env, h.seq, &BytesN::from_array(&env, &hash), h.close_time)
    }

    /// Certifies the eight ledgers ending at certified ledger `end` with a
    /// Groth16 proof that their headers form a SHA-256 chain into it. Stores
    /// the Poseidon2 root of their hashes, which `certify_in_batch` opens, and
    /// certifies ledger `end - 8`, whose hash the oldest header names: the
    /// anchor for the next batch back. Returns that ledger's number.
    pub fn certify_batch(env: Env, end: u32, before: BytesN<32>, root: U256, proof: Groth16Proof) -> u32 {
        let anchor: BytesN<32> = env
            .storage()
            .persistent()
            .get(&Key::Header(end))
            .unwrap_or_else(|| panic_with_error!(&env, Error::NotCertified));
        if end <= zk::BATCH {
            panic_with_error!(&env, Error::BrokenChain);
        }
        let root = soroban_sdk::crypto::bn254::Bn254Fr::from_u256(root).to_u256();
        let (a_hi, a_lo) = zk::halves(&env, &anchor.to_array());
        let (b_hi, b_lo) = zk::halves(&env, &before.to_array());
        if !zk::verify(&env, &proof, &[a_hi, a_lo, b_hi, b_lo, root.clone()]) {
            panic_with_error!(&env, Error::BadProof);
        }
        let key = Key::Batch(end);
        env.storage().persistent().set(&key, &root);
        env.storage().persistent().extend_ttl(&key, HEADER_TTL, HEADER_TTL);
        let older = end - zk::BATCH;
        let key = Key::Header(older);
        env.storage().persistent().set(&key, &before);
        env.storage().persistent().extend_ttl(&key, HEADER_TTL, HEADER_TTL);
        BatchCertified { end, root, before }.publish(&env);
        older
    }

    /// Certifies one ledger of a certified batch from its header and the
    /// Merkle path to the batch's root, siblings from the leaf up.
    pub fn certify_in_batch(env: Env, header: Bytes, end: u32, path: Vec<U256>) -> Certified {
        let root: U256 = env
            .storage()
            .persistent()
            .get(&Key::Batch(end))
            .unwrap_or_else(|| panic_with_error!(&env, Error::NotCertified));
        let raw = header.to_alloc_vec();
        let h = ledger::header(&raw).unwrap_or_else(malformed(&env));
        if h.seq > end || end - h.seq >= zk::BATCH || path.len() != zk::DEPTH {
            panic_with_error!(&env, Error::NotInBatch);
        }
        let index = zk::BATCH - 1 - (end - h.seq);
        let hash = sha256(&env, &header);
        if zk::Poseidon2::new(&env).root(&hash, index, &path) != root {
            panic_with_error!(&env, Error::NotInBatch);
        }
        store_header(&env, h.seq, &BytesN::from_array(&env, &hash), h.close_time)
    }

    /// The Poseidon2 root of the batch ending at `end`, if certified.
    pub fn batch_root(env: Env, end: u32) -> Option<U256> {
        env.storage().persistent().get(&Key::Batch(end))
    }

    /// Proves a transaction's outcome and contents from its certified ledger.
    /// Changes nothing; contracts call it and act on the answer.
    pub fn prove_tx(env: Env, proof: TxProof) -> ProvenTx {
        prove(&env, &proof, |_| {}).0
    }

    /// Proves a Soroban contract call: operation `op` of the transaction was a
    /// successful INVOKE_HOST_FUNCTION whose result commits to `preimage`, the
    /// XDR `InvokeHostFunctionSuccessPreImage` (return value and contract
    /// events, from the transaction's meta). Returns them decoded.
    pub fn prove_call(env: Env, proof: TxProof, op: u32, preimage: Bytes) -> ProvenCall {
        let mut committed = None;
        let (tx, _) = prove(&env, &proof, |ops| {
            committed = Some(match ops.get(op as usize) {
                Some(r) => ledger::invocation_hash(r).unwrap_or_else(malformed(&env)),
                None => None,
            })
        });
        let Some(Some(committed)) = committed else { panic_with_error!(&env, Error::NotACall) };
        if !tx.success {
            panic_with_error!(&env, Error::NotACall);
        }
        if sha256(&env, &preimage) != committed {
            panic_with_error!(&env, Error::CallMismatch);
        }
        let raw = preimage.to_alloc_vec();
        let (ret, events) = ledger::preimage(&raw).unwrap_or_else(malformed(&env));
        let val = |b: &[u8]| bytes(&env, b);
        let mut out = Vec::new(&env);
        for e in events {
            let mut topics = Vec::new(&env);
            for t in e.topics {
                topics.push_back(val(t));
            }
            out.push_back(ProvenEvent {
                contract: e.contract.map(|c| BytesN::from_array(&env, &c)),
                topics,
                data: val(e.data),
            });
        }
        ProvenCall { tx, op, return_value: val(ret), events: out }
    }
}
