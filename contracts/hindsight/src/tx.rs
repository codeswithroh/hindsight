//! Transaction envelopes: the hash the network gives them, and the payments
//! they make.

use alloc::vec::Vec;

use crate::skip;
use crate::xdr::{span, E, R};

const ENVELOPE_TYPE_TX_V0: u32 = 0;
const ENVELOPE_TYPE_TX: u32 = 2;
const ENVELOPE_TYPE_TX_FEE_BUMP: u32 = 5;

/// The bytes after `networkId` in a transaction's signature payload
/// (`TransactionSignaturePayload`), and the inner `Transaction` to read.
pub struct Envelope<'a> {
    /// Envelope type followed by the transaction being hashed. For V0
    /// envelopes this is the V1 form stellar-core hashes them as.
    pub tagged: Vec<u8>,
    /// The `Transaction` whose operations count. For a fee bump, the inner one.
    pub tx: &'a [u8],
    /// Set for V0 envelopes, whose `Transaction` must be read in V0 layout.
    pub v0: bool,
}

/// Reads a whole `TransactionEnvelope`.
pub fn envelope(b: &[u8]) -> Result<Envelope<'_>, E> {
    let mut whole = R::new(b);
    skip::x_TransactionEnvelope(&mut whole)?;
    if !whole.done() {
        return Err(E::TooLong);
    }
    let mut r = R::new(b);
    let kind = r.u32()?;
    let mut tagged = Vec::new();
    match kind {
        ENVELOPE_TYPE_TX => {
            let tx = span(&mut r, skip::x_Transaction)?;
            tagged.extend_from_slice(&ENVELOPE_TYPE_TX.to_be_bytes());
            tagged.extend_from_slice(tx);
            Ok(Envelope { tagged, tx, v0: false })
        }
        ENVELOPE_TYPE_TX_V0 => {
            let tx = span(&mut r, skip::x_TransactionV0)?;
            // A V0 transaction hashes as the V1 transaction it converts to:
            // the source key gains a KEY_TYPE_ED25519 tag, and the optional
            // time bounds already have the layout of Preconditions.
            tagged.extend_from_slice(&ENVELOPE_TYPE_TX.to_be_bytes());
            tagged.extend_from_slice(&0u32.to_be_bytes());
            tagged.extend_from_slice(tx);
            Ok(Envelope { tagged, tx, v0: true })
        }
        ENVELOPE_TYPE_TX_FEE_BUMP => {
            let outer = span(&mut r, skip::x_FeeBumpTransaction)?;
            tagged.extend_from_slice(&ENVELOPE_TYPE_TX_FEE_BUMP.to_be_bytes());
            tagged.extend_from_slice(outer);
            let mut i = R::new(outer);
            skip::x_MuxedAccount(&mut i)?; // feeSource
            i.skip(8)?; // fee
            if i.u32()? != ENVELOPE_TYPE_TX {
                return Err(E::Discriminant);
            }
            let tx = span(&mut i, skip::x_Transaction)?;
            Ok(Envelope { tagged, tx, v0: false })
        }
        _ => Err(E::Discriminant),
    }
}

/// An account as it appears in a transaction: the Ed25519 key, and the
/// muxed ID if the address was an M-address.
#[derive(Clone, Copy)]
pub struct Account {
    pub key: [u8; 32],
    pub id: Option<u64>,
}

fn muxed(r: &mut R) -> Result<Account, E> {
    match r.u32()? {
        0 => Ok(Account { key: r.hash()?, id: None }),
        0x100 => {
            let id = r.u64()?;
            Ok(Account { key: r.hash()?, id: Some(id) })
        }
        _ => Err(E::Discriminant),
    }
}

/// A classic asset: empty code for XLM, otherwise the code without its
/// trailing zero bytes and the issuer's key.
pub struct Asset<'a> {
    pub code: &'a [u8],
    pub issuer: Option<[u8; 32]>,
}

fn asset<'a>(r: &mut R<'a>) -> Result<Asset<'a>, E> {
    let len = match r.u32()? {
        0 => return Ok(Asset { code: &[], issuer: None }),
        1 => 4,
        2 => 12,
        _ => return Err(E::Discriminant),
    };
    let raw = r.fixed(len)?;
    let end = raw.iter().position(|b| *b == 0).unwrap_or(len);
    if r.u32()? != 0 {
        return Err(E::Discriminant);
    }
    Ok(Asset { code: &raw[..end], issuer: Some(r.hash()?) })
}

pub enum Memo<'a> {
    None,
    Text(&'a [u8]),
    Id(u64),
    Hash([u8; 32]),
    Return([u8; 32]),
}

fn memo<'a>(r: &mut R<'a>) -> Result<Memo<'a>, E> {
    Ok(match r.u32()? {
        0 => Memo::None,
        1 => Memo::Text(r.var(28)?),
        2 => Memo::Id(r.u64()?),
        3 => Memo::Hash(r.hash()?),
        4 => Memo::Return(r.hash()?),
        _ => return Err(E::Discriminant),
    })
}

/// A payment the transaction made: a PAYMENT, or a PATH_PAYMENT_STRICT_RECEIVE,
/// whose destination receives exactly `amount`.
pub struct Payment<'a> {
    pub op: u32,
    pub from: Account,
    pub to: Account,
    pub asset: Asset<'a>,
    pub amount: i64,
}

pub struct Body<'a> {
    pub source: Account,
    pub memo: Memo<'a>,
    pub payments: Vec<Payment<'a>>,
    pub operations: u32,
}

const PAYMENT: u32 = 1;
const PATH_PAYMENT_STRICT_RECEIVE: u32 = 2;

/// Reads the source, memo and payments of a `Transaction` (or `TransactionV0`).
pub fn body<'a>(tx: &'a [u8], v0: bool) -> Result<Body<'a>, E> {
    let mut r = R::new(tx);
    let source = if v0 { Account { key: r.hash()?, id: None } } else { muxed(&mut r)? };
    r.skip(4 + 8)?; // fee, seqNum
    if v0 {
        if r.bool()? {
            skip::x_TimeBounds(&mut r)?;
        }
    } else {
        skip::x_Preconditions(&mut r)?;
    }
    let memo = memo(&mut r)?;
    let operations = r.count(100)?;
    let mut payments = Vec::new();
    for op in 0..operations {
        let start = r.p;
        let from = if r.bool()? { muxed(&mut r)? } else { source };
        let kind = r.u32()?;
        match kind {
            PAYMENT => {
                let to = muxed(&mut r)?;
                let asset = asset(&mut r)?;
                let amount = r.i64()?;
                payments.push(Payment { op, from, to, asset, amount });
            }
            PATH_PAYMENT_STRICT_RECEIVE => {
                skip::x_Asset(&mut r)?; // sendAsset
                r.skip(8)?; // sendMax
                let to = muxed(&mut r)?;
                let asset = asset(&mut r)?;
                let amount = r.i64()?;
                for _ in 0..r.count(5)? {
                    skip::x_Asset(&mut r)?;
                }
                payments.push(Payment { op, from, to, asset, amount });
            }
            _ => {
                r.p = start;
                skip::x_Operation(&mut r)?;
            }
        }
    }
    Ok(Body { source, memo, payments, operations })
}
