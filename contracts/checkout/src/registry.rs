//! What a contract needs to act on a payment Hindsight proved: the
//! registry's interface, and the memo that ties a payment to a request.
//! Checkout and Pledge are both compiled from this file.

use soroban_sdk::xdr::ToXdr;
use soroban_sdk::{contractclient, contracttype, Bytes, BytesN, Env, Vec};

// ---- The registry's interface ------------------------------------------
// These mirror the types in contracts/hindsight. Field names and order must
// match; the tests settle invoices through the real registry, so any drift
// fails them.

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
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

#[contractclient(name = "RegistryClient")]
pub trait Registry {
    fn prove_tx(env: Env, proof: TxProof) -> ProvenTx;
}

// ---- Memos ---------------------------------------------------------------

/// Nine digits, short enough to type into an exchange's memo field, derived
/// from the contract and a request number. Not random: a random draw differs
/// between simulation and execution, which then touch different storage.
/// Payments made before a request opens never count, so a predictable memo
/// gives nothing away.
pub fn memo_for(env: &Env, id: u32, taken: impl Fn(u64) -> bool) -> u64 {
    let mut seed = env.current_contract_address().to_xdr(env);
    seed.extend_from_array(&id.to_be_bytes());
    let mut probe: u32 = 0;
    loop {
        let mut b = seed.clone();
        b.extend_from_array(&probe.to_be_bytes());
        let h = env.crypto().sha256(&b).to_array();
        let m = 100_000_000 + u64::from_be_bytes(h[..8].try_into().unwrap()) % 900_000_000;
        if !taken(m) {
            return m;
        }
        probe += 1;
    }
}

/// The number a memo carries, as MEMO_ID or as the digits of a MEMO_TEXT.
pub fn memo_number(memo: &Memo) -> Option<u64> {
    match memo {
        Memo::Id(v) => Some(*v),
        Memo::Text(t) if !t.is_empty() && t.get(0) != Some(b'0') => t.iter().try_fold(0u64, |n, c| {
            let digit = c.checked_sub(b'0').filter(|d| *d < 10)?;
            n.checked_mul(10)?.checked_add(u64::from(digit))
        }),
        _ => None,
    }
}

/// The payments in `tx` that go to `pay_to` in the given asset and pass
/// `counts`: the first one's sender and their sum, or `None` if none do.
pub fn paid(
    tx: &ProvenTx,
    pay_to: &BytesN<32>,
    code: &Bytes,
    issuer: &Option<BytesN<32>>,
    counts: impl Fn(&Payment) -> bool,
) -> Option<(BytesN<32>, i64)> {
    let mut found: Option<(BytesN<32>, i64)> = None;
    for p in tx.payments.iter() {
        if p.to != *pay_to || p.code != *code || p.issuer != *issuer || !counts(&p) {
            continue;
        }
        found = Some(match found {
            Some((payer, sum)) => (payer, sum.saturating_add(p.amount)),
            None => (p.from, p.amount),
        });
    }
    found
}
