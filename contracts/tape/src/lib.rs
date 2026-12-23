//! Tape: prices built from every classic trade in proven Stellar ledgers.
//!
//! A ledger's result set lists each fill on the classic order books and
//! liquidity pools. Hindsight certifies the ledger's header from validator
//! signatures, the header commits to the result set, and this contract adds
//! up the fills. Nobody reports a price, so nobody can report a wrong one.
//!
//! A price covers an unbroken run of ledgers. Whoever submits them cannot
//! leave one out, and a market too thin to price is refused, not guessed.

#![no_std]
extern crate alloc;

use alloc::vec::Vec as AVec;
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address,
    Bytes, BytesN, Env, Vec,
};

// The same parsers the registry uses, compiled from the same files.
#[allow(dead_code)]
#[path = "../../hindsight/src/ledger.rs"]
mod ledger;
#[allow(dead_code, non_snake_case)]
#[path = "../../hindsight/src/skip.rs"]
mod skip;
mod trades;
#[allow(dead_code)]
#[path = "../../hindsight/src/xdr.rs"]
mod xdr;

use trades::{Pair, Totals};

#[contractclient(name = "RegistryClient")]
pub trait Registry {
    fn header_hash(env: Env, seq: u32) -> Option<BytesN<32>>;
}

/// What a feed prices and when it refuses to. Fixed once the feed opens, so
/// a contract that relies on a feed relies on these numbers for good.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Terms {
    /// The Hindsight registry for the network the asset trades on.
    pub registry: Address,
    /// Both sides as XDR `Asset`.
    pub base: Bytes,
    pub quote: Bytes,
    /// How many consecutive ledgers a price covers, 1 to 24.
    pub window: u32,
    /// The least base volume the window must have traded, in stroops. It is
    /// counted in the base asset because an attacker who inflates the price
    /// inflates the quote volume with it.
    pub min_volume: i128,
    /// The widest gap allowed between the price at a quarter and at three
    /// quarters of the volume, in hundredths of a percent of the median.
    pub max_spread: u32,
}

/// What one ledger traded.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Trades {
    pub close_time: u64,
    pub base: i128,
    pub quote: i128,
    pub fills: u32,
}

/// Quote units per base unit, times 10^14.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Price {
    /// Median of the ledgers' average prices, weighted by base volume.
    pub price: i128,
    /// Close time of the window's last ledger.
    pub timestamp: u64,
    pub ledger: u32,
    /// Prices at a quarter and three quarters of the volume.
    pub low: i128,
    pub high: i128,
    pub volume: i128,
    pub fills: u32,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NoFeed = 1,
    BadTerms = 2,
    /// The registry has not certified this header.
    NotCertified = 3,
    /// The results are not the ones the header commits to.
    ResultsMismatch = 4,
    Malformed = 5,
    /// The feeds in one call must use the same registry.
    MixedRegistries = 6,
    /// A ledger in the window has not been recorded.
    Gap = 7,
    /// The window traded less than the feed's minimum.
    TooThin = 8,
    /// The window's prices are further apart than the feed allows.
    Unsteady = 9,
    /// The feed already has a price for this ledger or a later one.
    NotNewer = 10,
}

#[contracttype]
enum Key {
    Count,
    Feed(u32),
    Trades(u32, u32),
    Price(u32),
}

#[contractevent(topics = ["priced"], data_format = "vec")]
struct Priced {
    #[topic]
    feed: u32,
    ledger: u32,
    price: i128,
    volume: i128,
}

const TTL: u32 = 30 * 17_280;
const MAX_WINDOW: u32 = 24;
const SCALE: i128 = 100_000_000_000_000;

#[contract]
pub struct Tape;

#[contractimpl]
impl Tape {
    /// Opens a feed and returns its number. Anyone may; nobody owns it.
    pub fn open(env: Env, terms: Terms) -> u32 {
        let sides = [terms.base.to_alloc_vec(), terms.quote.to_alloc_vec()];
        let whole = |b: &[u8]| {
            let mut r = xdr::R::new(b);
            skip::x_Asset(&mut r).is_ok() && r.done()
        };
        if !whole(&sides[0])
            || !whole(&sides[1])
            || sides[0] == sides[1]
            || terms.window == 0
            || terms.window > MAX_WINDOW
            || terms.min_volume <= 0
        {
            panic_with_error!(&env, Error::BadTerms);
        }
        let id: u32 = env.storage().instance().get(&Key::Count).unwrap_or(0) + 1;
        env.storage().instance().set(&Key::Count, &id);
        save(&env, &Key::Feed(id), &terms);
        id
    }

    pub fn feed(env: Env, id: u32) -> Terms {
        terms(&env, id)
    }

    pub fn count(env: Env) -> u32 {
        env.storage().instance().get(&Key::Count).unwrap_or(0)
    }

    /// Decimal places in every price.
    pub fn decimals(_env: Env) -> u32 {
        14
    }

    /// Adds up one certified ledger's trades for each feed. The answer is
    /// fixed by the ledger, so repeating a call changes nothing.
    pub fn record(env: Env, feeds: Vec<u32>, header: Bytes, results: Bytes) -> Vec<Trades> {
        let all: AVec<Terms> = feeds.iter().map(|id| terms(&env, id)).collect();
        let Some(first) = all.first() else { panic_with_error!(&env, Error::NoFeed) };
        if all.iter().any(|t| t.registry != first.registry) {
            panic_with_error!(&env, Error::MixedRegistries);
        }
        let raw = header.to_alloc_vec();
        let h = ledger::header(&raw).unwrap_or_else(|_| panic_with_error!(&env, Error::Malformed));
        let hash = env.crypto().sha256(&header).to_bytes();
        if RegistryClient::new(&env, &first.registry).header_hash(&h.seq) != Some(hash) {
            panic_with_error!(&env, Error::NotCertified);
        }
        if env.crypto().sha256(&results).to_array() != h.tx_set_result_hash {
            panic_with_error!(&env, Error::ResultsMismatch);
        }

        let sides: AVec<(AVec<u8>, AVec<u8>)> =
            all.iter().map(|t| (t.base.to_alloc_vec(), t.quote.to_alloc_vec())).collect();
        let pairs: AVec<Pair> = sides.iter().map(|(b, q)| Pair { base: b, quote: q }).collect();
        let mut totals = alloc::vec![Totals::default(); pairs.len()];
        trades::total(&results.to_alloc_vec(), &pairs, &mut totals)
            .unwrap_or_else(|_| panic_with_error!(&env, Error::Malformed));

        let mut out = Vec::new(&env);
        for (id, t) in feeds.iter().zip(totals) {
            let seen = Trades { close_time: h.close_time, base: t.base, quote: t.quote, fills: t.fills };
            save(&env, &Key::Trades(id, h.seq), &seen);
            out.push_back(seen);
        }
        out
    }

    /// What a recorded ledger traded, if it has been recorded.
    pub fn trades(env: Env, feed: u32, ledger: u32) -> Option<Trades> {
        env.storage().persistent().get(&Key::Trades(feed, ledger))
    }

    /// Prices the window ending at `ledger` without saving it. Fails if a
    /// ledger is missing, the market is too thin, or its prices disagree.
    pub fn quote(env: Env, feed: u32, ledger: u32) -> Price {
        quote(&env, feed, &terms(&env, feed), ledger)
    }

    /// Prices the window ending at `ledger` and makes it the feed's latest.
    /// Anyone may call it; the recorded trades decide.
    pub fn publish(env: Env, feed: u32, ledger: u32) -> Price {
        let t = terms(&env, feed);
        let last: Option<Price> = env.storage().persistent().get(&Key::Price(feed));
        if last.is_some_and(|p| p.ledger >= ledger) {
            panic_with_error!(&env, Error::NotNewer);
        }
        let p = quote(&env, feed, &t, ledger);
        save(&env, &Key::Price(feed), &p);
        Priced { feed, ledger, price: p.price, volume: p.volume }.publish(&env);
        p
    }

    /// The latest published price. Check `timestamp`: a price nobody has
    /// updated is still the last proven one, not the current one.
    pub fn price(env: Env, feed: u32) -> Option<Price> {
        env.storage().persistent().get(&Key::Price(feed))
    }
}

fn quote(env: &Env, feed: u32, t: &Terms, end: u32) -> Price {
    if end < t.window {
        panic_with_error!(env, Error::Gap);
    }
    // (average price, base volume) of each ledger that traded.
    let mut seen: AVec<(i128, i128)> = AVec::new();
    let (mut volume, mut fills, mut timestamp) = (0i128, 0u32, 0u64);
    for seq in end - t.window + 1..=end {
        let Some(l) = env.storage().persistent().get::<_, Trades>(&Key::Trades(feed, seq)) else {
            panic_with_error!(env, Error::Gap)
        };
        timestamp = l.close_time;
        volume += l.base;
        fills += l.fills;
        if l.base > 0 {
            seen.push((l.quote * SCALE / l.base, l.base));
        }
    }
    if volume < t.min_volume {
        panic_with_error!(env, Error::TooThin);
    }
    seen.sort_unstable();
    let (low, price, high) = (at(&seen, volume, 1), at(&seen, volume, 2), at(&seen, volume, 3));
    if (high - low) * 10_000 > price * i128::from(t.max_spread) {
        panic_with_error!(env, Error::Unsteady);
    }
    Price { price, timestamp, ledger: end, low, high, volume, fills }
}

/// The price below which `quarters` quarters of the volume traded.
fn at(sorted: &[(i128, i128)], volume: i128, quarters: i128) -> i128 {
    let mut below = 0;
    for (price, base) in sorted {
        below += base;
        if below * 4 >= volume * quarters {
            return *price;
        }
    }
    0
}

fn terms(env: &Env, id: u32) -> Terms {
    env.storage().persistent().get(&Key::Feed(id)).unwrap_or_else(|| panic_with_error!(env, Error::NoFeed))
}

fn save<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, v: &V) {
    env.storage().persistent().set(key, v);
    env.storage().persistent().extend_ttl(key, TTL, TTL);
}

#[cfg(test)]
mod test;
