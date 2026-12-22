//! A strict XDR reader over bytes the contract has already tied to a
//! certified ledger by hash. Generated `skip` functions step over whole
//! values; the readers below pick out the few fields Hindsight needs.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum E {
    /// Ran past the end of the input.
    Short,
    /// A bool or optional flag that is neither 0 nor 1.
    Bool,
    /// Padding that is not zero.
    Padding,
    /// A union discriminant or enum value the definition does not allow.
    Discriminant,
    /// A length above the definition's bound.
    TooLong,
}

pub struct R<'a> {
    b: &'a [u8],
    pub p: usize,
}

impl<'a> R<'a> {
    pub fn new(b: &'a [u8]) -> Self {
        R { b, p: 0 }
    }

    pub fn at(b: &'a [u8], p: usize) -> Self {
        R { b, p }
    }

    pub fn remaining(&self) -> usize {
        self.b.len() - self.p
    }

    pub fn done(&self) -> bool {
        self.p == self.b.len()
    }

    pub fn take(&mut self, n: usize) -> Result<&'a [u8], E> {
        let end = self.p.checked_add(n).ok_or(E::Short)?;
        let s = self.b.get(self.p..end).ok_or(E::Short)?;
        self.p = end;
        Ok(s)
    }

    pub fn skip(&mut self, n: usize) -> Result<(), E> {
        self.take(n).map(|_| ())
    }

    pub fn u32(&mut self) -> Result<u32, E> {
        let s = self.take(4)?;
        Ok(u32::from_be_bytes([s[0], s[1], s[2], s[3]]))
    }

    pub fn u64(&mut self) -> Result<u64, E> {
        let s = self.take(8)?;
        let mut a = [0u8; 8];
        a.copy_from_slice(s);
        Ok(u64::from_be_bytes(a))
    }

    pub fn i64(&mut self) -> Result<i64, E> {
        self.u64().map(|v| v as i64)
    }

    pub fn hash(&mut self) -> Result<[u8; 32], E> {
        let mut a = [0u8; 32];
        a.copy_from_slice(self.take(32)?);
        Ok(a)
    }

    pub fn bool(&mut self) -> Result<bool, E> {
        match self.u32()? {
            0 => Ok(false),
            1 => Ok(true),
            _ => Err(E::Bool),
        }
    }

    pub fn enumeration(&mut self, allowed: &[i32]) -> Result<i32, E> {
        let v = self.u32()? as i32;
        if allowed.contains(&v) {
            Ok(v)
        } else {
            Err(E::Discriminant)
        }
    }

    fn pad(&mut self, n: usize) -> Result<(), E> {
        let extra = (4 - n % 4) % 4;
        if self.take(extra)?.iter().any(|b| *b != 0) {
            return Err(E::Padding);
        }
        Ok(())
    }

    /// Fixed-length opaque, padded to a multiple of four.
    pub fn fixed(&mut self, n: usize) -> Result<&'a [u8], E> {
        let s = self.take(n)?;
        self.pad(n)?;
        Ok(s)
    }

    /// Variable-length opaque or string with an upper bound.
    pub fn var(&mut self, max: u32) -> Result<&'a [u8], E> {
        let n = self.u32()?;
        if n > max {
            return Err(E::TooLong);
        }
        self.fixed(n as usize)
    }

    /// Element count of a variable-length array.
    pub fn count(&mut self, max: u32) -> Result<u32, E> {
        let n = self.u32()?;
        if n > max {
            return Err(E::TooLong);
        }
        // Every XDR value takes at least four bytes, except void arms; a count
        // the remaining input cannot hold is rejected before looping.
        if n as usize > self.remaining() {
            return Err(E::Short);
        }
        Ok(n)
    }
}

/// Runs `f` and returns the bytes it consumed.
pub fn span<'a>(r: &mut R<'a>, f: impl FnOnce(&mut R<'a>) -> Result<(), E>) -> Result<&'a [u8], E> {
    let start = r.p;
    f(r)?;
    Ok(&r.b[start..r.p])
}
