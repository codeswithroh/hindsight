//! Ledger headers, SCP statements and transaction result sets.

use crate::skip;
use crate::xdr::{span, E, R};

/// The fields of a `LedgerHeader` Hindsight uses.
pub struct Header {
    pub previous: [u8; 32],
    pub close_time: u64,
    pub tx_set_result_hash: [u8; 32],
    pub seq: u32,
}

/// Reads a whole `LedgerHeader`; the bytes must hold exactly one.
pub fn header(b: &[u8]) -> Result<Header, E> {
    let mut whole = R::new(b);
    skip::x_LedgerHeader(&mut whole)?;
    if !whole.done() {
        return Err(E::TooLong);
    }
    let mut r = R::new(b);
    r.skip(4)?; // ledgerVersion
    let previous = r.hash()?;
    let value = r.p;
    r.skip(32)?; // scpValue.txSetHash
    let close_time = r.u64()?;
    r.p = value;
    skip::x_StellarValue(&mut r)?;
    let tx_set_result_hash = r.hash()?;
    r.skip(32)?; // bucketListHash
    let seq = r.u32()?;
    Ok(Header { previous, close_time, tx_set_result_hash, seq })
}

/// An `SCPStatement` with an EXTERNALIZE pledge.
pub struct Externalize<'a> {
    pub node: [u8; 32],
    pub slot: u64,
    /// The externalized `StellarValue`, as XDR.
    pub value: &'a [u8],
}

const SCP_ST_EXTERNALIZE: u32 = 2;

/// Reads a whole `SCPStatement`; anything but EXTERNALIZE is rejected.
pub fn externalize(b: &[u8]) -> Result<Externalize<'_>, E> {
    let mut whole = R::new(b);
    skip::x_SCPStatement(&mut whole)?;
    if !whole.done() {
        return Err(E::TooLong);
    }
    let mut r = R::new(b);
    if r.u32()? != 0 {
        return Err(E::Discriminant); // PUBLIC_KEY_TYPE_ED25519
    }
    let node = r.hash()?;
    let slot = r.u64()?;
    if r.u32()? != SCP_ST_EXTERNALIZE {
        return Err(E::Discriminant);
    }
    r.skip(4)?; // commit.counter
    let value = r.var(u32::MAX)?;
    let mut v = R::new(value);
    skip::x_StellarValue(&mut v)?;
    if !v.done() {
        return Err(E::TooLong);
    }
    Ok(Externalize { node, slot, value })
}

/// What a result set says about one transaction.
pub struct Outcome<'a> {
    /// txSUCCESS, or txFEE_BUMP_INNER_SUCCESS with a successful inner transaction.
    pub success: bool,
    pub fee_charged: i64,
    /// The whole `TransactionResult`, for callers that read operation results.
    pub result: &'a [u8],
}

const TX_SUCCESS: i32 = 0;
const TX_FEE_BUMP_INNER_SUCCESS: i32 = 1;

/// Finds `tx_hash` in a `TransactionResultSet`. The whole set is walked, so
/// the bytes must be one well-formed set.
pub fn find_result<'a>(b: &'a [u8], tx_hash: &[u8; 32]) -> Result<Option<Outcome<'a>>, E> {
    let mut r = R::new(b);
    let mut found = None;
    for _ in 0..r.count(u32::MAX)? {
        let hash = r.hash()?;
        let result = span(&mut r, skip::x_TransactionResult)?;
        if &hash == tx_hash && found.is_none() {
            found = Some(outcome(result)?);
        }
    }
    if !r.done() {
        return Err(E::TooLong);
    }
    Ok(found)
}

fn outcome(result: &[u8]) -> Result<Outcome<'_>, E> {
    let mut r = R::new(result);
    let fee_charged = r.i64()?;
    let code = r.u32()? as i32;
    let success = match code {
        TX_SUCCESS => true,
        TX_FEE_BUMP_INNER_SUCCESS => {
            r.skip(32)?; // inner transaction hash
            r.skip(8)?; // inner feeCharged
            r.u32()? as i32 == TX_SUCCESS
        }
        _ => false,
    };
    Ok(Outcome { success, fee_charged, result })
}

/// Operation results of a successful transaction, each as its own XDR.
pub fn operation_results<'a>(result: &'a [u8], out: &mut alloc::vec::Vec<&'a [u8]>) -> Result<(), E> {
    let mut r = R::new(result);
    r.skip(8)?;
    match r.u32()? as i32 {
        TX_SUCCESS => {}
        TX_FEE_BUMP_INNER_SUCCESS => {
            r.skip(40)?;
            if r.u32()? as i32 != TX_SUCCESS {
                return Err(E::Discriminant);
            }
        }
        _ => return Err(E::Discriminant),
    }
    for _ in 0..r.count(u32::MAX)? {
        out.push(span(&mut r, skip::x_OperationResult)?);
    }
    Ok(())
}

/// A `StellarValue`'s transaction set hash, and for CAP-83 empty-tx-set
/// values the previous ledger hash it names directly.
pub struct Value {
    pub tx_set_hash: [u8; 32],
    pub empty_previous: Option<[u8; 32]>,
}

pub fn value(b: &[u8]) -> Result<Value, E> {
    let mut r = R::new(b);
    let tx_set_hash = r.hash()?;
    r.skip(8)?; // closeTime
    for _ in 0..r.count(6)? {
        r.var(128)?;
    }
    let empty_previous = match r.u32()? {
        0 | 1 | 3 => None,
        2 => {
            r.skip(32)?; // proposedValue.txSetHash
            Some(r.hash()?)
        }
        4 => {
            r.skip(8 + 32)?; // closeTimeMs, proposedValue.txSetHash
            Some(r.hash()?)
        }
        _ => return Err(E::Discriminant),
    };
    Ok(Value { tx_set_hash, empty_previous })
}

const OP_INNER: u32 = 0;
const INVOKE_HOST_FUNCTION: u32 = 24;
const INVOKE_HOST_FUNCTION_SUCCESS: u32 = 0;

/// The `InvokeHostFunctionSuccessPreImage` hash in a successful
/// INVOKE_HOST_FUNCTION operation result, or `None` for any other result.
pub fn invocation_hash(op_result: &[u8]) -> Result<Option<[u8; 32]>, E> {
    let mut r = R::new(op_result);
    if r.u32()? != OP_INNER || r.u32()? != INVOKE_HOST_FUNCTION || r.u32()? != INVOKE_HOST_FUNCTION_SUCCESS {
        return Ok(None);
    }
    Ok(Some(r.hash()?))
}

/// One contract event from an `InvokeHostFunctionSuccessPreImage`.
pub struct Event<'a> {
    pub contract: Option<[u8; 32]>,
    pub topics: alloc::vec::Vec<&'a [u8]>,
    pub data: &'a [u8],
}

/// Splits an `InvokeHostFunctionSuccessPreImage` into the return value and
/// events, each `SCVal` left as XDR.
pub fn preimage(b: &[u8]) -> Result<(&[u8], alloc::vec::Vec<Event<'_>>), E> {
    let mut r = R::new(b);
    let ret = span(&mut r, skip::x_SCVal)?;
    let mut events = alloc::vec::Vec::new();
    for _ in 0..r.count(u32::MAX)? {
        if r.u32()? != 0 {
            return Err(E::Discriminant); // ExtensionPoint
        }
        let contract = if r.bool()? { Some(r.hash()?) } else { None };
        r.enumeration(&[0, 1, 2])?; // SYSTEM, CONTRACT, DIAGNOSTIC
        if r.u32()? != 0 {
            return Err(E::Discriminant);
        }
        let mut topics = alloc::vec::Vec::new();
        for _ in 0..r.count(u32::MAX)? {
            topics.push(span(&mut r, skip::x_SCVal)?);
        }
        let data = span(&mut r, skip::x_SCVal)?;
        events.push(Event { contract, topics, data });
    }
    if !r.done() {
        return Err(E::TooLong);
    }
    Ok((ret, events))
}
