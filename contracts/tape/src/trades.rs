//! Every classic trade in a ledger's `TransactionResultSet`.
//!
//! A trade shows up as a claim atom in the result of the operation that took
//! it: an offer or a liquidity pool gave up one asset and received another.
//! Each fill is listed exactly once, under the taker's operation.

use crate::skip;
use crate::xdr::{span, E, R};

/// What one ledger traded of a base asset against a quote asset.
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct Totals {
    pub base: i128,
    pub quote: i128,
    pub fills: u32,
}

/// A pair, each side as the asset's XDR.
pub struct Pair<'a> {
    pub base: &'a [u8],
    pub quote: &'a [u8],
}

const TX_SUCCESS: i32 = 0;
const TX_FEE_BUMP_INNER_SUCCESS: i32 = 1;

/// Adds up the fills of each pair over a whole result set. The bytes must be
/// exactly one well-formed set, so no transaction can be left out.
pub fn total(b: &[u8], pairs: &[Pair], out: &mut [Totals]) -> Result<(), E> {
    let mut r = R::new(b);
    for _ in 0..r.count(u32::MAX)? {
        r.skip(32)?; // transaction hash
        let start = r.p;
        r.skip(8)?; // feeCharged
        let mut code = r.u32()? as i32;
        if code == TX_FEE_BUMP_INNER_SUCCESS {
            r.skip(32 + 8)?; // inner hash and feeCharged
            code = r.u32()? as i32;
        }
        // A failed transaction can list operations that succeeded before it
        // was rolled back. Those trades never happened.
        if code == TX_SUCCESS {
            for _ in 0..r.count(u32::MAX)? {
                operation(&mut r, pairs, out)?;
            }
        }
        r.p = start;
        skip::x_TransactionResult(&mut r)?;
    }
    if !r.done() {
        return Err(E::TooLong);
    }
    Ok(())
}

const PATH_PAYMENT_STRICT_RECEIVE: u32 = 2;
const MANAGE_SELL_OFFER: u32 = 3;
const CREATE_PASSIVE_SELL_OFFER: u32 = 4;
const MANAGE_BUY_OFFER: u32 = 12;
const PATH_PAYMENT_STRICT_SEND: u32 = 13;

/// Reads one `OperationResult`, adding its claim atoms.
fn operation(r: &mut R, pairs: &[Pair], out: &mut [Totals]) -> Result<(), E> {
    let start = r.p;
    // All five results put their claim atoms first when they succeed.
    if r.u32()? == 0
        && matches!(
            r.u32()?,
            PATH_PAYMENT_STRICT_RECEIVE
                | MANAGE_SELL_OFFER
                | CREATE_PASSIVE_SELL_OFFER
                | MANAGE_BUY_OFFER
                | PATH_PAYMENT_STRICT_SEND
        )
        && r.u32()? == 0
    {
        for _ in 0..r.count(u32::MAX)? {
            claim(r, pairs, out)?;
        }
    }
    r.p = start;
    skip::x_OperationResult(r)
}

/// Reads one `ClaimAtom`.
fn claim(r: &mut R, pairs: &[Pair], out: &mut [Totals]) -> Result<(), E> {
    match r.u32()? {
        0 => r.skip(32 + 8)?,     // V0: seller key, offerID
        1 => r.skip(4 + 32 + 8)?, // order book: seller account, offerID
        2 => r.skip(32)?,         // liquidity pool ID
        _ => return Err(E::Discriminant),
    }
    let sold = span(r, skip::x_Asset)?;
    let sold_amount = r.i64()? as i128;
    let bought = span(r, skip::x_Asset)?;
    let bought_amount = r.i64()? as i128;
    for (p, t) in pairs.iter().zip(out.iter_mut()) {
        let (base, quote) = if sold == p.base && bought == p.quote {
            (sold_amount, bought_amount)
        } else if sold == p.quote && bought == p.base {
            (bought_amount, sold_amount)
        } else {
            continue;
        };
        t.base += base;
        t.quote += quote;
        t.fills += 1;
    }
    Ok(())
}
