//! Trades read from a real mainnet ledger and checked against stellar-xdr,
//! then windows built from made-up volumes to test when a price is refused.

extern crate std;

use hindsight::testkit::{self as kit, x};
use soroban_sdk::{testutils::Address as _, vec, Address, Bytes, Env, Vec};
use std::vec::Vec as SVec;
use x::{Limits, WriteXdr};

use crate::{Error, Key, Tape, TapeClient, Terms, Trades};

const USDC: &str = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

fn ce(e: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(e as u32)
}

fn usdc() -> x::Asset {
    x::Asset::CreditAlphanum4(x::AlphaNum4 {
        asset_code: x::AssetCode4(*b"USDC"),
        issuer: x::AccountId(x::PublicKey::PublicKeyTypeEd25519(x::Uint256(kit::g_key(USDC)))),
    })
}

fn bytes(env: &Env, v: &impl WriteXdr) -> Bytes {
    Bytes::from_slice(env, &v.to_xdr(Limits::none()).unwrap())
}

fn terms(env: &Env, registry: &Address, window: u32) -> Terms {
    Terms {
        registry: registry.clone(),
        base: bytes(env, &x::Asset::Native),
        quote: bytes(env, &usdc()),
        window,
        min_volume: 1_000,
        max_spread: 500,
    }
}

fn ledger_args(env: &Env) -> (Bytes, Bytes) {
    (kit::header_bytes(env, &kit::mainnet().headers, kit::MAINNET_LEDGER), bytes(env, &kit::mainnet_results().tx_result_set))
}

/// Every fill in the fixture ledger, read with stellar-xdr's own types:
/// (asset sold, amount, asset bought, amount).
fn fills() -> SVec<(x::Asset, i64, x::Asset, i64)> {
    use x::{OperationResult as O, OperationResultTr as T, TransactionResultResult as R};
    let set = kit::mainnet_results().tx_result_set;
    let mut atoms: SVec<x::ClaimAtom> = SVec::new();
    for t in set.results.iter() {
        let ops = match &t.result.result {
            R::TxSuccess(ops) => ops,
            R::TxFeeBumpInnerSuccess(p) => match &p.result.result {
                x::InnerTransactionResultResult::TxSuccess(ops) => ops,
                _ => continue,
            },
            _ => continue,
        };
        for op in ops.iter() {
            let O::OpInner(tr) = op else { continue };
            match tr {
                T::PathPaymentStrictReceive(x::PathPaymentStrictReceiveResult::Success(s)) => atoms.extend(s.offers.iter().cloned()),
                T::PathPaymentStrictSend(x::PathPaymentStrictSendResult::Success(s)) => atoms.extend(s.offers.iter().cloned()),
                T::ManageSellOffer(x::ManageSellOfferResult::Success(s))
                | T::CreatePassiveSellOffer(x::ManageSellOfferResult::Success(s))
                | T::ManageBuyOffer(x::ManageBuyOfferResult::Success(s)) => atoms.extend(s.offers_claimed.iter().cloned()),
                _ => {}
            }
        }
    }
    atoms
        .into_iter()
        .map(|a| match a {
            x::ClaimAtom::V0(c) => (c.asset_sold, c.amount_sold, c.asset_bought, c.amount_bought),
            x::ClaimAtom::OrderBook(c) => (c.asset_sold, c.amount_sold, c.asset_bought, c.amount_bought),
            x::ClaimAtom::LiquidityPool(c) => (c.asset_sold, c.amount_sold, c.asset_bought, c.amount_bought),
        })
        .collect()
}

/// A pair's totals, computed independently of the contract.
fn expected(base: &x::Asset, quote: &x::Asset) -> (i128, i128, u32) {
    let mut out = (0, 0, 0);
    for (sold, sa, bought, ba) in fills() {
        if &sold == base && &bought == quote {
            out = (out.0 + sa as i128, out.1 + ba as i128, out.2 + 1);
        } else if &sold == quote && &bought == base {
            out = (out.0 + ba as i128, out.1 + sa as i128, out.2 + 1);
        }
    }
    out
}

/// Every pair the fixture ledger traded, in the order first seen.
fn pairs() -> SVec<(x::Asset, x::Asset)> {
    let mut out: SVec<(x::Asset, x::Asset)> = SVec::new();
    for (a, _, b, _) in fills() {
        if !out.iter().any(|(p, q)| (p == &a && q == &b) || (p == &b && q == &a)) {
            out.push((a, b));
        }
    }
    out
}

#[test]
fn records_every_trade_in_a_real_ledger() {
    let env = Env::default();
    let registry = kit::certified_mainnet(&env);
    let tape = TapeClient::new(&env, &env.register(Tape, ()));
    let (header, results) = ledger_args(&env);
    let pairs = pairs();
    let mut counted = 0;
    for (base, quote) in &pairs {
        let t = Terms { base: bytes(&env, base), quote: bytes(&env, quote), min_volume: 1, ..terms(&env, &registry.address, 1) };
        // The same pair the other way round must swap the volumes.
        let ids = vec![&env, tape.open(&t), tape.open(&Terms { base: t.quote.clone(), quote: t.base.clone(), ..t })];
        let got = tape.record(&ids, &header, &results);
        let (one, two) = (got.get(0).unwrap(), got.get(1).unwrap());
        let want = expected(base, quote);
        assert_eq!((one.base, one.quote, one.fills), want);
        assert_eq!((two.quote, two.base, two.fills), want);
        counted += want.2;

        let id = ids.get(0).unwrap();
        assert_eq!(tape.trades(&id, &kit::MAINNET_LEDGER), Some(one));
        if want.0 > 0 {
            let p = tape.publish(&id, &kit::MAINNET_LEDGER);
            assert_eq!(p.price, want.1 * 100_000_000_000_000 / want.0);
            assert_eq!(tape.price(&id), Some(p));
            assert_eq!(tape.try_publish(&id, &kit::MAINNET_LEDGER), Err(Ok(ce(Error::NotNewer))));
        }
    }
    std::println!("{} pairs, {counted} fills", pairs.len());
    assert!(pairs.len() > 1);
    assert_eq!(counted as usize, fills().len());
}

#[test]
fn refuses_ledgers_it_cannot_check() {
    let env = Env::default();
    let registry = kit::certified_mainnet(&env);
    let tape = TapeClient::new(&env, &env.register(Tape, ()));
    let ids = vec![&env, tape.open(&terms(&env, &registry.address, 1))];
    let (header, results) = ledger_args(&env);

    let mut altered = results.clone();
    altered.set(200, altered.get(200).unwrap() ^ 1);
    assert_eq!(tape.try_record(&ids, &header, &altered), Err(Ok(ce(Error::ResultsMismatch))));

    let other = kit::header_bytes(&env, &kit::mainnet().headers, kit::MAINNET_LEDGER - 1);
    assert_eq!(tape.try_record(&ids, &other, &results), Err(Ok(ce(Error::NotCertified))));
    assert_eq!(tape.try_record(&vec![&env, 9], &header, &results), Err(Ok(ce(Error::NoFeed))));
    assert_eq!(tape.try_record(&Vec::new(&env), &header, &results), Err(Ok(ce(Error::NoFeed))));
}

/// A feed whose ledgers 101.. traded the given (base, quote) volumes.
fn feed<'a>(env: &'a Env, window: u32, volumes: &[(i128, i128)]) -> (TapeClient<'a>, u32) {
    let tape = TapeClient::new(env, &env.register(Tape, ()));
    let id = tape.open(&terms(env, &Address::generate(env), window));
    env.as_contract(&tape.address, || {
        for (i, (base, quote)) in volumes.iter().enumerate() {
            let t = Trades { close_time: 1_000 + i as u64, base: *base, quote: *quote, fills: 1 };
            env.storage().persistent().set(&Key::Trades(id, 101 + i as u32), &t);
        }
    });
    (tape, id)
}

#[test]
fn a_dust_trade_cannot_move_the_price() {
    let env = Env::default();
    // The February 2026 attack in miniature: a sliver at 100 times the price.
    let (tape, id) = feed(&env, 4, &[(10_000, 10_500), (10_000, 10_500), (5, 500), (10_000, 10_500)]);
    let p = tape.quote(&id, &104);
    assert_eq!(p.price, 105_000_000_000_000);
    assert_eq!((p.low, p.high), (p.price, p.price));
}

#[test]
fn a_thin_market_has_no_price() {
    let env = Env::default();
    let (tape, id) = feed(&env, 2, &[(0, 0), (5, 500_000)]);
    assert_eq!(tape.try_quote(&id, &102), Err(Ok(ce(Error::TooThin))));
}

#[test]
fn a_hidden_ledger_has_no_price() {
    let env = Env::default();
    let (tape, id) = feed(&env, 3, &[(10_000, 10_500), (10_000, 10_500)]);
    assert_eq!(tape.try_quote(&id, &102), Err(Ok(ce(Error::Gap))));
    assert_eq!(tape.try_quote(&id, &103), Err(Ok(ce(Error::Gap))));
}

#[test]
fn prices_that_disagree_are_refused() {
    let env = Env::default();
    let (tape, id) = feed(&env, 2, &[(10_000, 10_000), (10_000, 20_000)]);
    assert_eq!(tape.try_quote(&id, &102), Err(Ok(ce(Error::Unsteady))));
}

#[test]
fn bad_terms_are_refused() {
    let env = Env::default();
    let tape = TapeClient::new(&env, &env.register(Tape, ()));
    let good = terms(&env, &Address::generate(&env), 8);
    let mut long = good.base.clone();
    long.push_back(0);
    for bad in [
        Terms { window: 0, ..good.clone() },
        Terms { window: 25, ..good.clone() },
        Terms { min_volume: 0, ..good.clone() },
        Terms { quote: good.base.clone(), ..good.clone() },
        Terms { base: long, ..good.clone() },
    ] {
        assert_eq!(tape.try_open(&bad), Err(Ok(ce(Error::BadTerms))));
    }
}
