//! Promises kept by a real mainnet payment, proven through the real
//! registry, and promises broken by time passing.

extern crate std;

use hindsight::testkit as kit;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    Address, Bytes, BytesN, Env, String,
};

use crate::{registry, Error, Key, Pledge, PledgeClient, Promise, State, Terms};

/// 1,395.515199 USDC with MEMO_ID 305284393, in the fixture mainnet ledger.
const DEPOSIT: &str = "108b6f0e67cfa1a0";
const MEMO: u64 = 305284393;
const BOND: i128 = 50_0000000;

fn ce(e: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(e as u32)
}

struct World<'a> {
    env: &'a Env,
    pledge: PledgeClient<'a>,
    token: TokenClient<'a>,
    promiser: Address,
    beneficiary: Address,
    proof: registry::TxProof,
    tx: registry::ProvenTx,
    registry: Address,
}

/// A world whose clock stands an hour before the payment.
fn world(env: &Env) -> World<'_> {
    env.mock_all_auths();
    let network = kit::sha(kit::PUBLIC.as_bytes());
    let envelope = kit::mainnet_envelopes()
        .into_iter()
        .find(|e| e.hash(network).unwrap().iter().map(|b| std::format!("{b:02x}")).collect::<std::string::String>().starts_with(DEPOSIT))
        .unwrap();
    let registry = kit::certified_mainnet(env).address;
    let p = kit::mainnet_proof(env, &envelope);
    let proof = registry::TxProof { header: p.header, results: p.results, envelope: p.envelope };
    let tx = registry::RegistryClient::new(env, &registry).prove_tx(&proof);
    env.ledger().set_timestamp(tx.close_time - 3_600);
    let asset = env.register_stellar_asset_contract_v2(Address::generate(env)).address();
    let (promiser, beneficiary) = (Address::generate(env), Address::generate(env));
    StellarAssetClient::new(env, &asset).mint(&promiser, &(BOND * 2));
    World {
        env,
        pledge: PledgeClient::new(env, &env.register(Pledge, ())),
        token: TokenClient::new(env, &asset),
        promiser,
        beneficiary,
        proof,
        tx,
        registry,
    }
}

impl World<'_> {
    fn terms(&self) -> Terms {
        let p = self.tx.payments.get(0).unwrap();
        Terms {
            registry: self.registry.clone(),
            pay_to: p.to,
            code: p.code,
            issuer: p.issuer,
            amount: p.amount,
            deadline: self.tx.close_time,
            grace: 900,
            beneficiary: self.beneficiary.clone(),
            token: self.token.address.clone(),
            bond: BOND,
            title: String::from_str(self.env, "Withdrawal 1"),
        }
    }

    /// Makes a promise and gives it the memo the real payment carried.
    fn promise(&self, terms: Terms) -> u32 {
        let id = self.pledge.promise(&self.promiser, &terms);
        self.env.as_contract(&self.pledge.address, || {
            let mut p: Promise = self.env.storage().persistent().get(&Key::Promise(id)).unwrap();
            p.memo = MEMO;
            self.env.storage().persistent().set(&Key::Promise(id), &p);
        });
        id
    }

    fn refuses(&self, terms: Terms, why: Error) {
        let id = self.promise(terms);
        assert_eq!(self.pledge.try_keep(&id, &self.proof), Err(Ok(ce(why))));
        assert_eq!(self.pledge.get(&id).state, State::Open);
    }
}

#[test]
fn a_proven_payment_returns_the_bond() {
    let env = Env::default();
    let w = world(&env);
    let id = w.promise(w.terms());
    assert_eq!(w.token.balance(&w.promiser), BOND);
    assert_eq!(w.token.balance(&w.pledge.address), BOND);

    let p = w.pledge.keep(&id, &w.proof);
    assert_eq!(p.state, State::Kept(w.tx.hash.clone()));
    assert_eq!(w.token.balance(&w.promiser), 2 * BOND);
    assert_eq!(w.token.balance(&w.pledge.address), 0);

    // Settled for good: no second release either way.
    env.ledger().set_timestamp(w.tx.close_time + 10_000);
    assert_eq!(w.pledge.try_keep(&id, &w.proof), Err(Ok(ce(Error::Settled))));
    assert_eq!(w.pledge.try_claim(&id), Err(Ok(ce(Error::Settled))));
}

#[test]
fn a_broken_promise_pays_the_beneficiary() {
    let env = Env::default();
    let w = world(&env);
    let id = w.promise(w.terms());
    env.ledger().set_timestamp(w.tx.close_time + 900);
    assert_eq!(w.pledge.try_claim(&id), Err(Ok(ce(Error::NotDue))));
    env.ledger().set_timestamp(w.tx.close_time + 901);
    assert_eq!(w.pledge.claim(&id).state, State::Broken);
    assert_eq!(w.token.balance(&w.beneficiary), BOND);
    assert_eq!(w.pledge.try_keep(&id, &w.proof), Err(Ok(ce(Error::Settled))));
}

#[test]
fn a_late_proof_of_a_timely_payment_still_counts() {
    let env = Env::default();
    let w = world(&env);
    let id = w.promise(w.terms());
    env.ledger().set_timestamp(w.tx.close_time + 5_000);
    w.pledge.keep(&id, &w.proof);
    assert_eq!(w.token.balance(&w.promiser), 2 * BOND);
}

#[test]
fn one_promises_bond_never_pays_another() {
    let env = Env::default();
    let w = world(&env);
    let (a, b) = (w.promise(w.terms()), w.pledge.promise(&w.promiser, &w.terms()));
    w.pledge.keep(&a, &w.proof);
    // The second promise has its own memo, so the same payment is no use.
    assert_eq!(w.pledge.try_keep(&b, &w.proof), Err(Ok(ce(Error::NoPayment))));
    assert_eq!(w.token.balance(&w.pledge.address), BOND);
}

#[test]
fn payments_that_do_not_match_keep_nothing() {
    let env = Env::default();
    let w = world(&env);
    w.refuses(Terms { deadline: w.tx.close_time - 1, bond: 1, ..w.terms() }, Error::TooLate);
    w.refuses(Terms { amount: w.terms().amount + 1, bond: 1, ..w.terms() }, Error::Underpaid);
    w.refuses(Terms { pay_to: BytesN::from_array(&env, &[7; 32]), bond: 1, ..w.terms() }, Error::NoPayment);
    w.refuses(Terms { code: Bytes::new(&env), issuer: None, bond: 1, ..w.terms() }, Error::NoPayment);
    env.ledger().set_timestamp(w.tx.close_time + 1);
    w.refuses(Terms { deadline: w.tx.close_time + 100, bond: 1, ..w.terms() }, Error::TooEarly);
}

#[test]
fn bad_terms_are_refused() {
    let env = Env::default();
    let w = world(&env);
    let good = w.terms();
    let now = env.ledger().timestamp();
    for bad in [
        Terms { amount: 0, ..good.clone() },
        Terms { bond: 0, ..good.clone() },
        Terms { issuer: None, ..good.clone() },
        Terms { grace: 899, ..good.clone() },
        Terms { deadline: now, ..good.clone() },
        Terms { deadline: now + 60 * 86_400, ..good.clone() },
        Terms { deadline: u64::MAX, ..good.clone() },
    ] {
        assert_eq!(w.pledge.try_promise(&w.promiser, &bad), Err(Ok(ce(Error::BadTerms))));
    }
    assert_eq!(w.token.balance(&w.promiser), 2 * BOND);
}
