//! The registry checks a real Groth16 proof from `zk/bin/hindsight-zk prove`
//! over 8 consecutive testnet headers, then certifies each of them from its
//! Merkle path. Fixture: zk/testdata/proof-testnet.json.

extern crate std;

use serde_json::Value;
use soroban_sdk::{Bytes, BytesN, Env, Vec, U256};
use std::string::String;

use crate::testkit::*;
use crate::{Error, Groth16Proof, Key};

const FIXTURE: &str = include_str!("../../../zk/testdata/proof-testnet.json");

fn hex(s: &str) -> std::vec::Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}
fn n<const N: usize>(env: &Env, v: &Value) -> BytesN<N> {
    BytesN::from_array(env, &hex(v.as_str().unwrap()).try_into().unwrap())
}
fn fe(env: &Env, v: &Value) -> U256 {
    U256::from_be_bytes(env, &Bytes::from_slice(env, &hex(v.as_str().unwrap())))
}
fn ce(e: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(e as u32)
}

struct Fixture {
    end: u32,
    headers: std::vec::Vec<std::vec::Vec<u8>>,
    proof: Groth16Proof,
    root: U256,
    paths: std::vec::Vec<Vec<U256>>,
}

fn fixture(env: &Env) -> Fixture {
    let f: Value = serde_json::from_str(FIXTURE).unwrap();
    let p = &f["proof"];
    let proof = Groth16Proof {
        a: n(env, &p["a"]),
        b: n(env, &p["b"]),
        c: n(env, &p["c"]),
        commitment: n(env, &p["commitments"][0]),
        commitment_pok: n(env, &p["commitment_pok"]),
    };
    let paths = f["paths"]
        .as_array()
        .unwrap()
        .iter()
        .map(|path| {
            let mut v = Vec::new(env);
            for s in path.as_array().unwrap() {
                v.push_back(fe(env, s));
            }
            v
        })
        .collect();
    Fixture {
        end: f["end"].as_u64().unwrap() as u32,
        headers: f["headers"].as_array().unwrap().iter().map(|h| hex(h.as_str().unwrap())).collect(),
        proof,
        root: fe(env, &f["root"]),
        paths,
    }
}

fn anchored<'a>(env: &'a Env, f: &Fixture) -> crate::HindsightClient<'a> {
    let (client, _) = setup(env, TESTNET_TOML, TESTNET);
    let anchor = BytesN::from_array(env, &sha(f.headers.last().unwrap()));
    env.as_contract(&client.address, || env.storage().persistent().set(&Key::Header(f.end), &anchor));
    client
}

#[test]
fn certifies_eight_ledgers_from_one_proof() {
    let env = Env::default();
    env.mock_all_auths();
    let f = fixture(&env);
    let client = anchored(&env, &f);
    let before = BytesN::from_array(&env, &f.headers[0][4..36].try_into().unwrap());

    env.cost_estimate().budget().reset_default();
    let older = client.certify_batch(&f.end, &before, &f.root, &f.proof);
    std::println!(
        "certify_batch: {} instructions, {} bytes memory",
        env.cost_estimate().budget().cpu_instruction_cost(),
        env.cost_estimate().budget().memory_bytes_cost()
    );
    assert_eq!(older, f.end - 8);
    assert_eq!(client.header_hash(&older), Some(before));
    assert_eq!(client.batch_root(&f.end), Some(f.root.clone()));

    for (i, h) in f.headers.iter().enumerate() {
        env.cost_estimate().budget().reset_default();
        let c = client.certify_in_batch(&Bytes::from_slice(&env, h), &f.end, &f.paths[i]);
        if i == 0 {
            std::println!("certify_in_batch: {} instructions", env.cost_estimate().budget().cpu_instruction_cost());
        }
        assert_eq!(c.ledger, f.end - 7 + i as u32);
        assert_eq!(c.hash.to_array(), sha(h));
    }
}

#[test]
fn rejects_a_proof_for_other_inputs() {
    let env = Env::default();
    env.mock_all_auths();
    let f = fixture(&env);
    let client = anchored(&env, &f);
    let before = BytesN::from_array(&env, &f.headers[0][4..36].try_into().unwrap());
    // Claim a different ledger before the batch.
    let mut forged = before.to_array();
    forged[0] ^= 1;
    let r = client.try_certify_batch(&f.end, &BytesN::from_array(&env, &forged), &f.root, &f.proof);
    assert_eq!(r.err().unwrap().unwrap(), ce(Error::BadProof));
    // Claim a different root.
    let root = f.root.add(&U256::from_u32(&env, 1));
    let r = client.try_certify_batch(&f.end, &before, &root, &f.proof);
    assert_eq!(r.err().unwrap().unwrap(), ce(Error::BadProof));
    // A swapped proof point.
    let mut p = f.proof.clone();
    core::mem::swap(&mut p.a, &mut p.c);
    let r = client.try_certify_batch(&f.end, &before, &f.root, &p);
    assert_eq!(r.err().unwrap().unwrap(), ce(Error::BadProof));
    // Against an anchor that was never certified.
    let r = client.try_certify_batch(&(f.end + 64), &before, &f.root, &f.proof);
    assert_eq!(r.err().unwrap().unwrap(), ce(Error::NotCertified));
}

#[test]
fn rejects_a_header_off_its_path() {
    let env = Env::default();
    env.mock_all_auths();
    let f = fixture(&env);
    let client = anchored(&env, &f);
    let before = BytesN::from_array(&env, &f.headers[0][4..36].try_into().unwrap());
    client.certify_batch(&f.end, &before, &f.root, &f.proof);
    // Header 3 with header 4's path.
    let r = client.try_certify_in_batch(&Bytes::from_slice(&env, &f.headers[3]), &f.end, &f.paths[4]);
    assert_eq!(r.err().unwrap().unwrap(), ce(Error::NotInBatch));
    // A changed header.
    let mut h = f.headers[3].clone();
    h[100] ^= 1;
    let r = client.try_certify_in_batch(&Bytes::from_slice(&env, &h), &f.end, &f.paths[3]);
    assert!(r.is_err());
    let _ = String::new();
}
