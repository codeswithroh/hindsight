//! Invoices settled through the real Hindsight registry, from a certified
//! mainnet ledger (contracts/hindsight/testdata).

extern crate std;

use hindsight::testkit::{self as kit, x};
use soroban_sdk::{testutils::Address as _, testutils::Ledger as _, Address, Bytes, BytesN, Env, IntoVal, String};

use crate::{Checkout, CheckoutClient, Error, Invoice, Key, Terms, TxProof};

/// A deposit to an exchange: 1,395.515199 USDC with MEMO_ID 305284393.
const DEPOSIT: &str = "108b6f0e67cfa1a0";
/// 1.56 USDC with MEMO_TEXT "4167650225".
const TEXT_MEMO: &str = "512691d395c3334e";
/// A path payment whose transaction failed.
const FAILED: &str = "990562490bcc6738";

fn ce(e: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(e as u32)
}

struct Case {
    envelope: x::TransactionEnvelope,
    pay_to: [u8; 32],
    code: std::vec::Vec<u8>,
    issuer: Option<[u8; 32]>,
    amount: i64,
    close_time: u64,
}

fn case(prefix: &str) -> Case {
    use x::WriteXdr;
    let network = kit::sha(kit::PUBLIC.as_bytes());
    let envelope = kit::mainnet_envelopes()
        .into_iter()
        .find(|e| hex(&e.hash(network).unwrap()).starts_with(prefix))
        .unwrap();
    let x::TransactionEnvelope::Tx(v1) = &envelope else { panic!("not a v1 envelope") };
    let (dest, asset, amount) = v1
        .tx
        .operations
        .iter()
        .find_map(|op| match &op.body {
            x::OperationBody::Payment(p) => Some((p.destination.clone(), p.asset.clone(), p.amount)),
            x::OperationBody::PathPaymentStrictReceive(p) => Some((p.destination.clone(), p.dest_asset.clone(), p.dest_amount)),
            _ => None,
        })
        .unwrap();
    let pay_to = match dest {
        x::MuxedAccount::Ed25519(k) => k.0,
        x::MuxedAccount::MuxedEd25519(m) => m.ed25519.0,
    };
    let (code, issuer) = match asset {
        x::Asset::Native => (std::vec![], None),
        x::Asset::CreditAlphanum4(a) => (trim(&a.asset_code.0), Some(issuer_key(&a.issuer))),
        x::Asset::CreditAlphanum12(a) => (trim(&a.asset_code.0), Some(issuer_key(&a.issuer))),
    };
    let m = kit::mainnet();
    let close_time = m.headers.iter().find(|h| h.header.ledger_seq == kit::MAINNET_LEDGER).unwrap().header.scp_value.close_time.0;
    let _ = envelope.to_xdr(x::Limits::none());
    Case { envelope, pay_to, code, issuer, amount, close_time }
}

fn trim(code: &[u8]) -> std::vec::Vec<u8> {
    code.iter().copied().take_while(|b| *b != 0).collect()
}

fn issuer_key(a: &x::AccountId) -> [u8; 32] {
    let x::AccountId(x::PublicKey::PublicKeyTypeEd25519(k)) = a;
    k.0
}

fn hex(b: &[u8]) -> std::string::String {
    b.iter().map(|b| std::format!("{b:02x}")).collect()
}

struct World<'a> {
    env: &'a Env,
    registry: Address,
    checkout: CheckoutClient<'a>,
    id: Address,
}

fn world(env: &Env) -> World<'_> {
    env.mock_all_auths();
    let registry = kit::certified_mainnet(env).address;
    let id = env.register(Checkout, ());
    World { env, registry, checkout: CheckoutClient::new(env, &id), id }
}

impl World<'_> {
    fn terms(&self, c: &Case, amount: i64) -> Terms {
        Terms {
            registry: self.registry.clone(),
            pay_to: BytesN::from_array(self.env, &c.pay_to),
            code: Bytes::from_slice(self.env, &c.code),
            issuer: c.issuer.map(|i| BytesN::from_array(self.env, &i)),
            amount,
            title: String::from_str(self.env, "Order 1"),
        }
    }

    /// Opens an invoice and gives it a chosen memo, to match a payment that
    /// was made before the test was written.
    fn open(&self, terms: Terms, memo: u64) -> u32 {
        let id = self.checkout.open(&Address::generate(self.env), &terms);
        self.env.as_contract(&self.id, || {
            let key = Key::Invoice(id);
            let mut inv: Invoice = self.env.storage().persistent().get(&key).unwrap();
            inv.memo = memo;
            self.env.storage().persistent().set(&key, &inv);
        });
        id
    }

    fn proof(&self, c: &Case) -> TxProof {
        let p = kit::mainnet_proof(self.env, &c.envelope);
        TxProof { header: p.header, results: p.results, envelope: p.envelope }
    }
}

#[test]
fn settles_an_exchange_deposit_from_mainnet() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let w = world(&env);
    let c = case(DEPOSIT);
    assert_eq!(c.code, b"USDC");
    let id = w.open(w.terms(&c, c.amount), 305284393);
    assert!(!w.checkout.is_paid(&id));

    let r = w.checkout.settle(&id, &w.proof(&c));
    assert_eq!(r.amount, c.amount);
    assert_eq!(r.ledger, kit::MAINNET_LEDGER);
    assert_eq!(r.close_time, c.close_time);
    assert!(hex(&r.tx.to_array()).starts_with(DEPOSIT));
    assert!(w.checkout.is_paid(&id));
    assert!(w.checkout.invoice(&id).paid);
    assert_eq!(w.checkout.receipt(&id), Some(r));
}

#[test]
fn accepts_the_memo_as_text() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let w = world(&env);
    let c = case(TEXT_MEMO);
    let id = w.open(w.terms(&c, c.amount), 4167650225);
    assert_eq!(w.checkout.settle(&id, &w.proof(&c)).amount, c.amount);
}

#[test]
fn refuses_payments_that_do_not_match() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let w = world(&env);
    let c = case(DEPOSIT);
    let proof = w.proof(&c);

    let more = w.open(w.terms(&c, c.amount + 1), 305284393);
    assert_eq!(w.checkout.try_settle(&more, &proof), Err(Ok(ce(Error::Underpaid))));

    let other_memo = w.open(w.terms(&c, c.amount), 305284394);
    assert_eq!(w.checkout.try_settle(&other_memo, &proof), Err(Ok(ce(Error::NoPayment))));

    let mut xlm = w.terms(&c, c.amount);
    xlm.code = Bytes::new(&env);
    xlm.issuer = None;
    let wrong_asset = w.open(xlm, 305284393);
    assert_eq!(w.checkout.try_settle(&wrong_asset, &proof), Err(Ok(ce(Error::NoPayment))));

    let mut elsewhere = w.terms(&c, c.amount);
    elsewhere.pay_to = BytesN::from_array(&env, &[7; 32]);
    let wrong_account = w.open(elsewhere, 305284393);
    assert_eq!(w.checkout.try_settle(&wrong_account, &proof), Err(Ok(ce(Error::NoPayment))));

    let f = case(FAILED);
    let failed = w.open(w.terms(&f, 1), 0);
    assert_eq!(w.checkout.try_settle(&failed, &w.proof(&f)), Err(Ok(ce(Error::TxFailed))));

    env.ledger().set_timestamp(c.close_time + 1);
    let later = w.open(w.terms(&c, c.amount), 305284393);
    assert_eq!(w.checkout.try_settle(&later, &proof), Err(Ok(ce(Error::TooEarly))));
}

#[test]
fn a_payment_settles_one_invoice_once() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let w = world(&env);
    let c = case(DEPOSIT);
    let proof = w.proof(&c);
    let first = w.open(w.terms(&c, c.amount), 305284393);
    let second = w.open(w.terms(&c, c.amount), 305284393);
    w.checkout.settle(&first, &proof);
    assert_eq!(w.checkout.try_settle(&first, &proof), Err(Ok(ce(Error::AlreadyPaid))));
    assert_eq!(w.checkout.try_settle(&second, &proof), Err(Ok(ce(Error::TxUsed))));
}

#[test]
fn a_tampered_proof_settles_nothing() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let w = world(&env);
    let c = case(DEPOSIT);
    let id = w.open(w.terms(&c, c.amount), 305284393);
    let mut proof = w.proof(&c);
    // Raise the amount inside the signed envelope: the hash no longer
    // matches any transaction in the certified ledger.
    let mut b = std::vec![0u8; proof.envelope.len() as usize];
    proof.envelope.copy_into_slice(&mut b);
    let at = b.len() - 80;
    b[at] ^= 1;
    proof.envelope = Bytes::from_slice(&env, &b);
    assert!(w.checkout.try_settle(&id, &proof).is_err());
    assert!(!w.checkout.is_paid(&id));
}

#[test]
fn memos_are_nine_digits_and_unique() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let w = world(&env);
    let c = case(DEPOSIT);
    let mut seen = std::collections::BTreeSet::new();
    for _ in 0..50 {
        let id = w.checkout.open(&Address::generate(&env), &w.terms(&c, 1));
        let memo = w.checkout.invoice(&id).memo;
        assert!((100_000_000..=999_999_999).contains(&memo));
        assert!(seen.insert(memo));
    }
    assert_eq!(w.checkout.count(), 50);
}

#[test]
fn refuses_bad_terms() {
    let env = Env::default();
    let w = world(&env);
    let c = case(DEPOSIT);
    let merchant = Address::generate(&env);
    assert_eq!(w.checkout.try_open(&merchant, &w.terms(&c, 0)), Err(Ok(ce(Error::BadTerms))));
    let mut no_issuer = w.terms(&c, 1);
    no_issuer.issuer = None;
    assert_eq!(w.checkout.try_open(&merchant, &no_issuer), Err(Ok(ce(Error::BadTerms))));
}

/// The address of the account a case's payment came from.
fn sender(env: &Env, w: &World, c: &Case) -> Address {
    let tx = crate::RegistryClient::new(env, &w.registry).prove_tx(&w.proof(c));
    address(env, &tx.payments.iter().find(|p| p.to.to_array() == c.pay_to).unwrap().from)
}

fn address(env: &Env, key: &BytesN<32>) -> Address {
    use soroban_sdk::xdr::FromXdr;
    Address::from_xdr(env, &crate::account(env, key)).unwrap()
}

#[test]
fn the_sender_can_rescue_a_payment_without_its_memo() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let w = world(&env);
    let c = case(DEPOSIT);
    let proof = w.proof(&c);
    // The payment carries 305284393, which no invoice here has.
    let id = w.checkout.open(&Address::generate(&env), &w.terms(&c, c.amount));
    assert_eq!(w.checkout.try_settle(&id, &proof), Err(Ok(ce(Error::NoPayment))));

    let payer = sender(&env, &w, &c);
    let r = w.checkout.rescue(&id, &payer, &proof);
    // The sender signed for this invoice and this transaction, nothing else.
    let signed = env.auths();
    assert_eq!(signed.len(), 1);
    assert_eq!(signed[0].0, payer);
    let soroban_sdk::testutils::AuthorizedFunction::Contract((_, _, args)) = &signed[0].1.function else { panic!() };
    assert_eq!(args, &soroban_sdk::vec![&env, id.into_val(&env), r.tx.clone().into_val(&env)]);
    assert_eq!(r.amount, c.amount);
    assert_eq!(address(&env, &r.payer), payer);
    assert!(w.checkout.is_paid(&id));

    let second = w.checkout.open(&Address::generate(&env), &w.terms(&c, c.amount));
    assert_eq!(w.checkout.try_rescue(&second, &payer, &proof), Err(Ok(ce(Error::TxUsed))));
}

#[test]
fn nobody_else_can_rescue_a_payment() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let w = world(&env);
    let c = case(DEPOSIT);
    let proof = w.proof(&c);
    let id = w.checkout.open(&Address::generate(&env), &w.terms(&c, c.amount));
    // Someone who signs, but did not send the money.
    let stranger = Address::generate(&env);
    assert_eq!(w.checkout.try_rescue(&id, &stranger, &proof), Err(Ok(ce(Error::NoPayment))));
    // The sender's name, without their signature.
    let payer = sender(&env, &w, &c);
    env.set_auths(&[]);
    assert!(w.checkout.try_rescue(&id, &payer, &proof).is_err());
    assert!(!w.checkout.is_paid(&id));
}

#[test]
fn a_payment_that_names_an_invoice_stays_there() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let w = world(&env);
    let c = case(DEPOSIT);
    let named = w.open(w.terms(&c, c.amount), 305284393);
    env.as_contract(&w.id, || env.storage().persistent().set(&Key::Memo(305284393), &named));
    let other = w.checkout.open(&Address::generate(&env), &w.terms(&c, c.amount));
    let payer = sender(&env, &w, &c);
    assert_eq!(w.checkout.try_rescue(&other, &payer, &w.proof(&c)), Err(Ok(ce(Error::NotLost))));
    w.checkout.settle(&named, &w.proof(&c));
}

#[test]
fn reads_only_plain_numbers_from_memos() {
    use crate::registry::{memo_number, Memo};
    let env = Env::default();
    let text = |s: &str| memo_number(&Memo::Text(Bytes::from_slice(&env, s.as_bytes())));
    assert_eq!(memo_number(&Memo::Id(7)), Some(7));
    assert_eq!(text("305284393"), Some(305284393));
    assert_eq!(text("18446744073709551615"), Some(u64::MAX));
    for bad in ["", "0305284393", " 305284393", "+5", "12a", "18446744073709551616"] {
        assert_eq!(text(bad), None, "{bad}");
    }
    assert_eq!(memo_number(&Memo::None), None);
}
