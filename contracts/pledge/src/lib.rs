//! Pledge: a promise to pay, backed by a bond.
//!
//! Someone who owes a payment locks a bond and says what they will send,
//! where, and by when. If the payment happens, its proof returns the bond.
//! If the deadline and a grace period pass with no proof, the bond goes to
//! the person who was owed. The payment itself is an ordinary Stellar
//! payment from any account or exchange, so a withdrawal desk, a refund or
//! an agent's job can be backed without moving the business onto a contract.

#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token, Address, Bytes, BytesN,
    Env, String,
};

#[path = "../../checkout/src/registry.rs"]
pub mod registry;
use registry::{memo_for, memo_number, paid, RegistryClient, TxProof};

/// The promise. Fixed once made.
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
    /// The payment's ledger must close by this time.
    pub deadline: u64,
    /// Seconds after the deadline to get a payment made in time proven.
    /// History archives publish every five minutes or so.
    pub grace: u64,
    /// Who gets the bond if the promise is broken.
    pub beneficiary: Address,
    pub token: Address,
    pub bond: i128,
    pub title: String,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum State {
    Open,
    /// Paid in time, by this transaction. The bond went back.
    Kept(BytesN<32>),
    /// The bond went to the beneficiary.
    Broken,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Promise {
    pub promiser: Address,
    pub terms: Terms,
    /// The payment must carry this memo, as in Checkout.
    pub memo: u64,
    pub opened: u64,
    pub state: State,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NoPromise = 1,
    BadTerms = 2,
    /// The bond has already gone back or been paid out.
    Settled = 3,
    TxFailed = 4,
    /// The payment closed before the promise was made.
    TooEarly = 5,
    /// The payment closed after the deadline.
    TooLate = 6,
    /// No payment to the promised account, in its asset, with the memo.
    NoPayment = 7,
    Underpaid = 8,
    /// The grace period is not over.
    NotDue = 9,
}

#[contracttype]
enum Key {
    Count,
    Promise(u32),
    Memo(u64),
}

#[contractevent(topics = ["promised"], data_format = "vec")]
struct Promised {
    #[topic]
    id: u32,
    memo: u64,
    deadline: u64,
}

#[contractevent(topics = ["kept"], data_format = "single-value")]
struct Kept {
    #[topic]
    id: u32,
    tx: BytesN<32>,
}

#[contractevent(topics = ["broken"], data_format = "single-value")]
struct Broken {
    #[topic]
    id: u32,
    bond: i128,
}

const DAY: u64 = 86_400;
/// Less than this and a payment made on time could not be proven on time.
const MIN_GRACE: u64 = 900;
/// Entries live 120 days, so a promise's last day must come well before.
const MAX_LIFE: u64 = 60 * DAY;
const TTL: u32 = 120 * 17_280;

#[contract]
pub struct Pledge;

#[contractimpl]
impl Pledge {
    /// Locks the bond and returns the promise's number.
    pub fn promise(env: Env, promiser: Address, terms: Terms) -> u32 {
        promiser.require_auth();
        let now = env.ledger().timestamp();
        if terms.amount <= 0
            || terms.bond <= 0
            || terms.code.len() > 12
            || terms.code.is_empty() != terms.issuer.is_none()
            || terms.grace < MIN_GRACE
            || terms.deadline <= now
            || terms.deadline.saturating_add(terms.grace) > now + MAX_LIFE
        {
            panic_with_error!(&env, Error::BadTerms);
        }
        let id: u32 = env.storage().instance().get(&Key::Count).unwrap_or(0) + 1;
        env.storage().instance().set(&Key::Count, &id);
        let memo = memo_for(&env, id, |m| env.storage().persistent().has(&Key::Memo(m)));
        env.storage().persistent().set(&Key::Memo(memo), &id);
        env.storage().persistent().extend_ttl(&Key::Memo(memo), TTL, TTL);
        let deadline = terms.deadline;
        token::Client::new(&env, &terms.token).transfer(&promiser, env.current_contract_address(), &terms.bond);
        save(&env, id, &Promise { promiser, terms, memo, opened: now, state: State::Open });
        Promised { id, memo, deadline }.publish(&env);
        id
    }

    pub fn get(env: Env, id: u32) -> Promise {
        load(&env, id)
    }

    pub fn count(env: Env) -> u32 {
        env.storage().instance().get(&Key::Count).unwrap_or(0)
    }

    /// Returns the bond, given the proof of a payment made in time. Anyone
    /// may call it. A proof still counts after the grace period, until
    /// someone claims the bond.
    pub fn keep(env: Env, id: u32, proof: TxProof) -> Promise {
        let mut p = open(&env, id);
        let t = &p.terms;
        let tx = RegistryClient::new(&env, &t.registry).prove_tx(&proof);
        if !tx.success {
            panic_with_error!(&env, Error::TxFailed);
        }
        if tx.close_time < p.opened {
            panic_with_error!(&env, Error::TooEarly);
        }
        if tx.close_time > t.deadline {
            panic_with_error!(&env, Error::TooLate);
        }
        let named = memo_number(&tx.memo) == Some(p.memo);
        match paid(&tx, &t.pay_to, &t.code, &t.issuer, |x| named || x.to_muxed_id == Some(p.memo)) {
            None => panic_with_error!(&env, Error::NoPayment),
            Some((_, amount)) if amount < t.amount => panic_with_error!(&env, Error::Underpaid),
            Some(_) => {}
        }
        p.state = State::Kept(tx.hash.clone());
        save(&env, id, &p);
        release(&env, &p.terms, &p.promiser);
        Kept { id, tx: tx.hash }.publish(&env);
        p
    }

    /// Pays the bond to the beneficiary once the grace period is over and no
    /// payment was proven. Anyone may call it.
    pub fn claim(env: Env, id: u32) -> Promise {
        let mut p = open(&env, id);
        if env.ledger().timestamp() <= p.terms.deadline + p.terms.grace {
            panic_with_error!(&env, Error::NotDue);
        }
        p.state = State::Broken;
        save(&env, id, &p);
        release(&env, &p.terms, &p.terms.beneficiary);
        Broken { id, bond: p.terms.bond }.publish(&env);
        p
    }
}

fn release(env: &Env, t: &Terms, to: &Address) {
    token::Client::new(env, &t.token).transfer(&env.current_contract_address(), to, &t.bond);
}

fn open(env: &Env, id: u32) -> Promise {
    let p = load(env, id);
    if p.state != State::Open {
        panic_with_error!(env, Error::Settled);
    }
    p
}

fn load(env: &Env, id: u32) -> Promise {
    env.storage().persistent().get(&Key::Promise(id)).unwrap_or_else(|| panic_with_error!(env, Error::NoPromise))
}

fn save(env: &Env, id: u32, p: &Promise) {
    env.storage().persistent().set(&Key::Promise(id), p);
    env.storage().persistent().extend_ttl(&Key::Promise(id), TTL, TTL);
}

#[cfg(test)]
mod test;
