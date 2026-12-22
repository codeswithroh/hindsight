//! Zero-knowledge header chains.
//!
//! A Groth16 proof over BN254 (circuit in `zk/circuit.go`) shows that 8
//! consecutive ledger headers hash into each other, ending at a certified
//! ledger. Its public inputs are the anchor's hash, the hash of the ledger
//! before the batch, and the Poseidon2 Merkle root of all 8 ledger hashes.
//! The registry checks the proof with the BN254 pairing host function, stores
//! the root, and certifies the ledger before the batch, so batches chain back
//! one proof at a time. A ledger inside a batch is then certified from its
//! header and a three-step Merkle path.
//!
//! Hashes enter the field as two big-endian 128-bit halves. The tree's
//! compression is C(l, r) = P(l, r)[1] + r, with P the Poseidon2 permutation of
//! width 2 (6 full rounds, 50 partial) that gnark-crypto defines for BN254.

use soroban_sdk::{
    contracttype,
    crypto::bn254::{Bn254Fr, Bn254G1Affine, Bn254G2Affine},
    vec, Bytes, BytesN, Env, Symbol, Vec, U256,
};

use crate::zk_consts::*;

pub const BATCH: u32 = 8;
pub const DEPTH: u32 = 3;

/// A Groth16 proof, points in the Ethereum encoding the host functions take.
/// `commitment` and `commitment_pok` are gnark's BSB22 commitment to the
/// circuit's lookup wires and its proof of knowledge.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Groth16Proof {
    pub a: BytesN<64>,
    pub b: BytesN<128>,
    pub c: BytesN<64>,
    pub commitment: BytesN<64>,
    pub commitment_pok: BytesN<64>,
}

fn u256(env: &Env, b: &[u8; 32]) -> U256 {
    U256::from_be_bytes(env, &Bytes::from_array(env, b))
}

/// The hi and lo 128-bit halves of a 32-byte hash, as field elements.
pub fn halves(env: &Env, h: &[u8; 32]) -> (U256, U256) {
    let mut hi = [0u8; 32];
    let mut lo = [0u8; 32];
    hi[16..].copy_from_slice(&h[..16]);
    lo[16..].copy_from_slice(&h[16..]);
    (u256(env, &hi), u256(env, &lo))
}

pub struct Poseidon2 {
    env: Env,
    diag: Vec<U256>,
    rc: Vec<Vec<U256>>,
}

impl Poseidon2 {
    pub fn new(env: &Env) -> Self {
        let mut rc = Vec::new(env);
        for round in P2_RC.iter() {
            rc.push_back(vec![env, u256(env, &round[0]), u256(env, &round[1])]);
        }
        Poseidon2 { env: env.clone(), diag: vec![env, U256::from_u32(env, 1), U256::from_u32(env, 2)], rc }
    }

    pub fn permute(&self, l: &U256, r: &U256) -> Vec<U256> {
        self.env.crypto_hazmat().poseidon2_permutation(
            &vec![&self.env, l.clone(), r.clone()],
            Symbol::new(&self.env, "BN254"),
            2,
            5,
            P2_ROUNDS_F,
            P2_ROUNDS_P,
            &self.diag,
            &self.rc,
        )
    }

    /// C(l, r) = P(l, r)[1] + r, reduced into the scalar field.
    pub fn compress(&self, l: &U256, r: &U256) -> U256 {
        let out = self.permute(l, r).get(1).unwrap();
        (Bn254Fr::from_u256(out) + Bn254Fr::from_u256(r.clone())).to_u256()
    }

    pub fn leaf(&self, hash: &[u8; 32]) -> U256 {
        let (hi, lo) = halves(&self.env, hash);
        self.compress(&hi, &lo)
    }

    /// The root reached from leaf `index` along `path`, siblings leaf-side first.
    pub fn root(&self, hash: &[u8; 32], index: u32, path: &Vec<U256>) -> U256 {
        let mut node = self.leaf(hash);
        let mut i = index;
        for sibling in path.iter() {
            node = if i & 1 == 0 { self.compress(&node, &sibling) } else { self.compress(&sibling, &node) };
            i >>= 1;
        }
        node
    }
}

/// RFC 9380 expand_message_xmd with SHA-256, 48 bytes out, reduced mod r:
/// gnark's hash to field for the commitment challenge.
fn hash_to_field(env: &Env, msg: &Bytes, dst: &[u8]) -> Bn254Fr {
    let mut dst_prime = Bytes::from_slice(env, dst);
    dst_prime.push_back(dst.len() as u8);
    let mut b0_in = Bytes::from_array(env, &[0u8; 64]);
    b0_in.append(msg);
    b0_in.extend_from_array(&[0, 48, 0]);
    b0_in.append(&dst_prime);
    let b0 = env.crypto().sha256(&b0_in).to_array();
    let mut b1_in = Bytes::from_array(env, &b0);
    b1_in.push_back(1);
    b1_in.append(&dst_prime);
    let b1 = env.crypto().sha256(&b1_in).to_array();
    let mut x = [0u8; 32];
    for i in 0..32 {
        x[i] = b0[i] ^ b1[i];
    }
    let mut b2_in = Bytes::from_array(env, &x);
    b2_in.push_back(2);
    b2_in.append(&dst_prime);
    let b2 = env.crypto().sha256(&b2_in).to_array();
    // The 48 bytes are b1 || b2[..16]: value = b1 * 2^128 + b2[..16].
    let mut hi = [0u8; 32];
    hi[16..].copy_from_slice(&b1[..16]);
    let mut lo = [0u8; 32];
    lo[..16].copy_from_slice(&b1[16..]);
    lo[16..].copy_from_slice(&b2[..16]);
    let two128 = Bn254Fr::from_u256(U256::from_u128(env, 1).shl(128));
    let two256 = two128.clone() * two128;
    Bn254Fr::from_u256(u256(env, &hi)) * two256 + Bn254Fr::from_u256(u256(env, &lo))
}


/// Checks a Groth16 proof for public inputs `publics` against the compiled-in
/// verifying key, gnark's way: the commitment's hash joins the inputs, the
/// commitment joins the input sum, and its proof of knowledge is checked.
pub fn verify(env: &Env, proof: &Groth16Proof, publics: &[U256]) -> bool {
    let bn = env.crypto().bn254();
    let g1 = |b: &[u8; 64]| Bn254G1Affine::from_array(env, b);
    let g2 = |b: &[u8; 128]| Bn254G2Affine::from_array(env, b);
    let mut inputs: alloc::vec::Vec<Bn254Fr> = publics.iter().map(|x| Bn254Fr::from_u256(x.clone())).collect();
    let commitment = Bn254G1Affine::from_bytes(proof.commitment.clone());

    if VK_COMMITMENTS == 1 {
        // The challenge covers the commitment and no public inputs.
        let pre = Bytes::from_array(env, &proof.commitment.to_array());
        inputs.push(hash_to_field(env, &pre, b"bsb22-commitment"));
        let ok = bn.pairing_check(
            vec![env, commitment.clone(), Bn254G1Affine::from_bytes(proof.commitment_pok.clone())],
            vec![env, g2(&VK_PEDERSEN_G_SIGMA_NEG_0), g2(&VK_PEDERSEN_G_0)],
        );
        if !ok {
            return false;
        }
    }
    if inputs.len() + 1 != VK_IC.len() {
        return false;
    }
    let mut sum = g1(&VK_IC[0]);
    for (i, x) in inputs.iter().enumerate() {
        sum = bn.g1_add(&sum, &bn.g1_mul(&g1(&VK_IC[i + 1]), x));
    }
    if VK_COMMITMENTS == 1 {
        sum = bn.g1_add(&sum, &commitment);
    }
    // e(-A, B) · e(α, β) · e(Σ, γ) · e(C, δ) = 1
    let a = -Bn254G1Affine::from_bytes(proof.a.clone());
    bn.pairing_check(
        vec![env, a, g1(&VK_ALPHA), sum, Bn254G1Affine::from_bytes(proof.c.clone())],
        vec![env, Bn254G2Affine::from_bytes(proof.b.clone()), g2(&VK_BETA), g2(&VK_GAMMA), g2(&VK_DELTA)],
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex32(env: &Env, h: &str) -> U256 {
        let mut b = [0u8; 32];
        for i in 0..32 {
            b[i] = u8::from_str_radix(&h[2 * i..2 * i + 2], 16).unwrap();
        }
        u256(env, &b)
    }

    /// The host's Poseidon2 with our constants equals gnark-crypto's
    /// (vectors from `hindsight-zk params`).
    #[test]
    fn poseidon2_matches_gnark() {
        let env = Env::default();
        env.cost_estimate().budget().reset_unlimited();
        let p = Poseidon2::new(&env);
        let one = U256::from_u32(&env, 1);
        let two = U256::from_u32(&env, 2);
        let out = p.permute(&one, &two);
        assert_eq!(out.get(0).unwrap(), hex32(&env, "02a5b5b81eaff3dfb6aa63c3f18e0e57dfa598062a78514dfa530a9f8d106bf3"));
        assert_eq!(out.get(1).unwrap(), hex32(&env, "02e7529d93e1a7ae526147c2ee72588aee90e6a7c3e361de6daa6be045c6f52e"));
        assert_eq!(p.compress(&one, &two), hex32(&env, "02e7529d93e1a7ae526147c2ee72588aee90e6a7c3e361de6daa6be045c6f530"));
    }
}
