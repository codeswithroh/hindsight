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
//!
//! A payer who forgot the memo can still settle: the account that sent the
//! money signs for it, and the proof shows it was the sender.

#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, vec, xdr::ToXdr, Address,
    Bytes, BytesN, Env, IntoVal, String,
};

pub mod registry;
use registry::{memo_for, memo_number, paid, ProvenTx, RegistryClient, TxProof};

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
    /// The transaction's memo names an invoice, so it is not lost.
    NotLost = 9,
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
        let memo = memo_for(&env, id, |m| env.storage().persistent().has(&Key::Memo(m)));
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
        let invoice = unpaid(&env, id);
        let tx = RegistryClient::new(&env, &invoice.terms.registry).prove_tx(&proof);
        let t = &invoice.terms;
        let named = memo_number(&tx.memo) == Some(invoice.memo);
        let sent = paid(&tx, &t.pay_to, &t.code, &t.issuer, |p| named || p.to_muxed_id == Some(invoice.memo));
        finish(&env, id, invoice, &tx, sent)
    }

    /// Settles an invoice from a payment sent without its memo, or with a
    /// mistyped one. `payer` must be the account that sent the money, and
    /// signs to say which invoice it was for. A payment whose memo names an
    /// invoice cannot be moved to another one.
    pub fn rescue(env: Env, id: u32, payer: Address, proof: TxProof) -> Receipt {
        let invoice = unpaid(&env, id);
        let tx = RegistryClient::new(&env, &invoice.terms.registry).prove_tx(&proof);
        // Sign for the invoice and transaction only: the proof is large, and
        // require_auth would copy it into the auth entry.
        payer.require_auth_for_args(vec![&env, id.into_val(&env), tx.hash.clone().into_val(&env)]);
        let names_invoice = |memo: Option<u64>| memo.is_some_and(|m| env.storage().persistent().has(&Key::Memo(m)));
        if names_invoice(memo_number(&tx.memo)) {
            panic_with_error!(&env, Error::NotLost);
        }
        let t = &invoice.terms;
        let sent = paid(&tx, &t.pay_to, &t.code, &t.issuer, |p| {
            !names_invoice(p.to_muxed_id) && account(&env, &p.from) == payer.clone().to_xdr(&env)
        });
        finish(&env, id, invoice, &tx, sent)
    }
}

/// A `G…` account's address as XDR: SCV_ADDRESS, SC_ADDRESS_TYPE_ACCOUNT,
/// PUBLIC_KEY_TYPE_ED25519, then the key.
fn account(env: &Env, key: &BytesN<32>) -> Bytes {
    let mut b = Bytes::from_array(env, &[0, 0, 0, 18, 0, 0, 0, 0, 0, 0, 0, 0]);
    b.append(key.as_ref());
    b
}

fn unpaid(env: &Env, id: u32) -> Invoice {
    let invoice = load(env, id);
    if invoice.paid {
        panic_with_error!(env, Error::AlreadyPaid);
    }
    invoice
}

/// Checks a proven transaction against an invoice and marks it paid. `sent`
/// is who made the payments that count, and what they add up to.
fn finish(env: &Env, id: u32, mut invoice: Invoice, tx: &ProvenTx, sent: Option<(BytesN<32>, i64)>) -> Receipt {
    if !tx.success {
        panic_with_error!(env, Error::TxFailed);
    }
    if tx.close_time < invoice.opened {
        panic_with_error!(env, Error::TooEarly);
    }
    let Some((payer, amount)) = sent else { panic_with_error!(env, Error::NoPayment) };
    if amount < invoice.terms.amount {
        panic_with_error!(env, Error::Underpaid);
    }
    let used = Key::Used(tx.hash.clone());
    if env.storage().persistent().has(&used) {
        panic_with_error!(env, Error::TxUsed);
    }
    env.storage().persistent().set(&used, &id);
    env.storage().persistent().extend_ttl(&used, TTL, TTL);
    invoice.paid = true;
    save(env, id, &invoice);
    let receipt = Receipt { tx: tx.hash.clone(), ledger: tx.ledger, close_time: tx.close_time, payer, amount };
    env.storage().persistent().set(&Key::Receipt(id), &receipt);
    env.storage().persistent().extend_ttl(&Key::Receipt(id), TTL, TTL);
    Paid { id, tx: receipt.tx.clone(), payer: receipt.payer.clone(), amount }.publish(env);
    receipt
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
