//! Checkout: invoices that anyone can pay from any Stellar wallet or
//! exchange, and that settle on-chain with no oracle and no merchant server.
//!
//! A merchant opens an invoice naming an account, an asset and an amount on
//! the network a Hindsight registry certifies (testnet or mainnet). The
//! payer sends an ordinary payment with the invoice's memo, from anywhere
//! that can send one. Anyone then submits the transaction's proof; the
//! registry proves the transaction from validator signatures and this
//! contract checks it against the invoice. Who submits the proof does not
//! matter: the payment, not the submitter, decides which invoice is paid.

#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address,
    Bytes, BytesN, Env, String, Vec,
};
use soroban_sdk::xdr::ToXdr;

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

// ---- Invoices -----------------------------------------------------------

/// What a merchant asks for. Fixed once the invoice opens.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Terms {
    /// The Hindsight registry for the network the payment is made on.
    pub registry: Address,
    /// The account that must receive the payment, as its ed25519 key.
    pub pay_to: BytesN<32>,
    /// Asset code with trailing zeros trimmed; empty for XLM.
    pub code: Bytes,
    pub issuer: Option<BytesN<32>>,
    /// In stroops (7 decimal places).
    pub amount: i64,
    pub title: String,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Receipt {
    pub tx: BytesN<32>,
    pub ledger: u32,
    pub close_time: u64,
    /// The account that sent the matching payments.
    pub payer: BytesN<32>,
    /// What the matching payments added up to, in stroops.
    pub amount: i64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Invoice {
    pub merchant: Address,
    pub terms: Terms,
    /// The payment must carry this as MEMO_ID, as a MEMO_TEXT of its
    /// decimal digits, or as the muxed ID of the destination.
    pub memo: u64,
    /// Ledger close time when the invoice opened. Earlier payments never count.
    pub opened: u64,
    pub paid: bool,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NoInvoice = 1,
    AlreadyPaid = 2,
    BadTerms = 3,
    /// The transaction failed, so its payments did not happen.
    TxFailed = 4,
    /// The transaction closed before the invoice opened.
    TooEarly = 5,
    /// No payment in the transaction goes to the invoice's account, in its
    /// asset, with its memo.
    NoPayment = 6,
    /// The matching payments add up to less than the invoice asks.
    Underpaid = 7,
    /// This transaction already paid an invoice.
    TxUsed = 8,
}

#[contracttype]
enum Key {
    Count,
    Invoice(u32),
    Memo(u64),
    Receipt(u32),
    Used(BytesN<32>),
}

#[contractevent(topics = ["opened"], data_format = "single-value")]
struct Opened {
    #[topic]
    id: u32,
    memo: u64,
}

#[contractevent(topics = ["paid"], data_format = "vec")]
struct Paid {
    #[topic]
    id: u32,
    tx: BytesN<32>,
    payer: BytesN<32>,
    amount: i64,
}

const TTL: u32 = 30 * 17_280;

#[contract]
pub struct Checkout;

#[contractimpl]
impl Checkout {
    /// Opens an invoice and returns its number. Its memo is never reused, so
    /// no two invoices can share a payment.
    pub fn open(env: Env, merchant: Address, terms: Terms) -> u32 {
        merchant.require_auth();
        if terms.amount <= 0 || terms.code.len() > 12 || (terms.code.is_empty() != terms.issuer.is_none()) {
            panic_with_error!(&env, Error::BadTerms);
        }
        let id: u32 = env.storage().instance().get(&Key::Count).unwrap_or(0) + 1;
        env.storage().instance().set(&Key::Count, &id);
        let memo = memo_for(&env, id);
        let invoice = Invoice { merchant, terms, memo, opened: env.ledger().timestamp(), paid: false };
        save(&env, id, &invoice);
        env.storage().persistent().set(&Key::Memo(memo), &id);
        env.storage().persistent().extend_ttl(&Key::Memo(memo), TTL, TTL);
        Opened { id, memo }.publish(&env);
        id
    }

    pub fn invoice(env: Env, id: u32) -> Invoice {
        load(&env, id)
    }

    pub fn is_paid(env: Env, id: u32) -> bool {
        env.storage().persistent().has(&Key::Receipt(id))
    }

    /// How an invoice was paid, once it is.
    pub fn receipt(env: Env, id: u32) -> Option<Receipt> {
        env.storage().persistent().get(&Key::Receipt(id))
    }

    pub fn count(env: Env) -> u32 {
        env.storage().instance().get(&Key::Count).unwrap_or(0)
    }

    /// Settles an invoice from the proof of the transaction that paid it.
    /// Anyone may call it; the proof decides.
    pub fn settle(env: Env, id: u32, proof: TxProof) -> Receipt {
        let mut invoice = load(&env, id);
        if invoice.paid {
            panic_with_error!(&env, Error::AlreadyPaid);
        }
        let t = &invoice.terms;
        let tx = RegistryClient::new(&env, &t.registry).prove_tx(&proof);
        let receipt = check(&env, &invoice, &tx);
        let used = Key::Used(tx.hash.clone());
        if env.storage().persistent().has(&used) {
            panic_with_error!(&env, Error::TxUsed);
        }
        env.storage().persistent().set(&used, &id);
        env.storage().persistent().extend_ttl(&used, TTL, TTL);
        invoice.paid = true;
        save(&env, id, &invoice);
        env.storage().persistent().set(&Key::Receipt(id), &receipt);
        env.storage().persistent().extend_ttl(&Key::Receipt(id), TTL, TTL);
        Paid { id, tx: receipt.tx.clone(), payer: receipt.payer.clone(), amount: receipt.amount }.publish(&env);
        receipt
    }
}

/// Checks a proven transaction against an invoice. Payments count when they
/// go to the invoice's account in its asset and carry its memo, either on
/// the transaction or as the destination's muxed ID.
fn check(env: &Env, invoice: &Invoice, tx: &ProvenTx) -> Receipt {
    let t = &invoice.terms;
    if !tx.success {
        panic_with_error!(env, Error::TxFailed);
    }
    if tx.close_time < invoice.opened {
        panic_with_error!(env, Error::TooEarly);
    }
    let tx_memo = memo_matches(env, &tx.memo, invoice.memo);
    let mut total: i64 = 0;
    let mut payer = None;
    let mut tagged = false;
    for p in tx.payments.iter() {
        if p.to != t.pay_to || p.code != t.code || p.issuer != t.issuer {
            continue;
        }
        if !(tx_memo || p.to_muxed_id == Some(invoice.memo)) {
            continue;
        }
        tagged = true;
        total = total.saturating_add(p.amount);
        payer.get_or_insert(p.from);
    }
    if !tagged {
        panic_with_error!(env, Error::NoPayment);
    }
    if total < t.amount {
        panic_with_error!(env, Error::Underpaid);
    }
    Receipt { tx: tx.hash.clone(), ledger: tx.ledger, close_time: tx.close_time, payer: payer.unwrap(), amount: total }
}

/// Nine digits, short enough to type into an exchange's memo field, derived
/// from the contract and invoice number. Not random: a random draw differs
/// between simulation and execution, which then touch different storage.
/// Payments made before an invoice opens never count, so a predictable memo
/// gives nothing away.
fn memo_for(env: &Env, id: u32) -> u64 {
    let mut seed = env.current_contract_address().to_xdr(env);
    seed.extend_from_array(&id.to_be_bytes());
    let mut probe: u32 = 0;
    loop {
        let mut b = seed.clone();
        b.extend_from_array(&probe.to_be_bytes());
        let h = env.crypto().sha256(&b).to_array();
        let m = 100_000_000 + u64::from_be_bytes(h[..8].try_into().unwrap()) % 900_000_000;
        if !env.storage().persistent().has(&Key::Memo(m)) {
            return m;
        }
        probe += 1;
    }
}

fn memo_matches(env: &Env, memo: &Memo, want: u64) -> bool {
    match memo {
        Memo::Id(v) => *v == want,
        Memo::Text(t) => *t == decimal(env, want),
        _ => false,
    }
}

fn decimal(env: &Env, mut v: u64) -> Bytes {
    let mut digits = [0u8; 20];
    let mut n = 0;
    loop {
        digits[19 - n] = b'0' + (v % 10) as u8;
        n += 1;
        v /= 10;
        if v == 0 {
            break;
        }
    }
    Bytes::from_slice(env, &digits[20 - n..])
}

fn load(env: &Env, id: u32) -> Invoice {
    env.storage().persistent().get(&Key::Invoice(id)).unwrap_or_else(|| panic_with_error!(env, Error::NoInvoice))
}

fn save(env: &Env, id: u32, invoice: &Invoice) {
    env.storage().persistent().set(&Key::Invoice(id), invoice);
    env.storage().persistent().extend_ttl(&Key::Invoice(id), TTL, TTL);
}

#[cfg(test)]
mod test;
