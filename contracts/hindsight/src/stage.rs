//! SHA-256 over several transactions.
//!
//! A mainnet transaction set is usually 150–400 KB, more than one Soroban
//! transaction may carry (132 KB). The set is sent in chunks; between chunks
//! the contract keeps the SHA-256 chaining state, the byte count and any
//! partial block, and finishes the hash when the set is used.

use alloc::vec::Vec;
use sha2::digest::generic_array::GenericArray;

const IV: [u32; 8] = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];

pub struct Sha {
    pub state: [u32; 8],
    pub len: u64,
    pub tail: Vec<u8>,
}

impl Sha {
    pub fn new() -> Self {
        Sha { state: IV, len: 0, tail: Vec::new() }
    }

    pub fn update(&mut self, mut data: &[u8]) {
        self.len += data.len() as u64;
        if !self.tail.is_empty() {
            let need = 64 - self.tail.len();
            let take = need.min(data.len());
            self.tail.extend_from_slice(&data[..take]);
            data = &data[take..];
            if self.tail.len() < 64 {
                return;
            }
            let block = core::mem::take(&mut self.tail);
            sha2::compress256(&mut self.state, &[*GenericArray::from_slice(&block)]);
        }
        let whole = data.len() / 64 * 64;
        for block in data[..whole].chunks_exact(64) {
            sha2::compress256(&mut self.state, &[*GenericArray::from_slice(block)]);
        }
        self.tail.extend_from_slice(&data[whole..]);
    }

    pub fn finish(mut self) -> [u8; 32] {
        let bits = self.len.wrapping_mul(8);
        let mut pad = Vec::with_capacity(72);
        pad.push(0x80);
        while (self.tail.len() + pad.len()) % 64 != 56 {
            pad.push(0);
        }
        pad.extend_from_slice(&bits.to_be_bytes());
        let len = self.len;
        self.update(&pad);
        self.len = len;
        debug_assert!(self.tail.is_empty());
        let mut out = [0u8; 32];
        for (i, w) in self.state.iter().enumerate() {
            out[i * 4..i * 4 + 4].copy_from_slice(&w.to_be_bytes());
        }
        out
    }

    /// State as bytes: eight words, then the byte count, then the partial block.
    pub fn save(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(40 + self.tail.len());
        for w in self.state {
            out.extend_from_slice(&w.to_be_bytes());
        }
        out.extend_from_slice(&self.len.to_be_bytes());
        out.extend_from_slice(&self.tail);
        out
    }

    pub fn load(b: &[u8]) -> Option<Self> {
        if b.len() < 40 || b.len() >= 40 + 64 {
            return None;
        }
        let mut state = [0u32; 8];
        for (i, w) in state.iter_mut().enumerate() {
            *w = u32::from_be_bytes(b[i * 4..i * 4 + 4].try_into().ok()?);
        }
        let len = u64::from_be_bytes(b[32..40].try_into().ok()?);
        Some(Sha { state, len, tail: b[40..].to_vec() })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    #[test]
    fn matches_sha256_for_any_chunking() {
        let data: Vec<u8> = (0..5000u32).map(|i| (i * 31 % 251) as u8).collect();
        for n in [0usize, 1, 55, 56, 63, 64, 65, 127, 128, 1000, 4999, 5000] {
            for chunk in [1usize, 7, 63, 64, 65, 1000] {
                let mut s = Sha::new();
                for c in data[..n].chunks(chunk) {
                    let saved = s.save();
                    s = Sha::load(&saved).unwrap();
                    s.update(c);
                }
                assert_eq!(s.finish().as_slice(), Sha256::digest(&data[..n]).as_slice(), "n={n} chunk={chunk}");
            }
        }
    }
}
