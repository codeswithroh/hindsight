//! Tests against real network data: whole history archive files from
//! mainnet and testnet (see testdata/README.md). Every transaction in a
//! mainnet ledger is proven and compared with an independent decoder.

extern crate std;


use std::vec::Vec as SVec;

use soroban_sdk::{testutils::Address as _, Address, Bytes, Env, Vec};
use stellar_xdr as x;
use stellar_xdr::{Limits, ReadXdr, WriteXdr};

use crate::testkit::*;
use crate::{Error, Memo, TxProof, TxSet, Vote};

fn ce(e: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(e as u32)
}


#[test]
fn certifies_a_mainnet_ledger_from_tier1_signatures() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, t) = setup(&env, MAINNET_TOML, PUBLIC);
    let m = mainnet();
    let votes = votes(&env, &m.scp, 64791360, &members(&t));
    assert!(votes.len() >= 14, "{} votes", votes.len());
    std::println!("mainnet tx set for 64791360: {} bytes, {} votes", m.next_set.len(), votes.len());

    let owner = Address::generate(&env);
    env.cost_estimate().budget().reset_default();
    env.cost_estimate().budget().reset_unlimited();
    stage_all(&client, &owner, &env, &m.next_set, 100_000);
    let header = header_bytes(&env, &m.headers, 64791359);
    env.cost_estimate().budget().reset_tracker();
    let c = client.certify(&header, &votes, &TxSet::Staged(owner));
    std::println!("certify (staged): {} instructions", env.cost_estimate().budget().cpu_instruction_cost());
    assert_eq!(c.ledger, 64791359);
    assert_eq!(client.header_hash(&64791359), Some(c.hash.clone()));
    assert_eq!(client.newest(), 64791359);
    let expected = m.headers.iter().find(|h| h.header.ledger_seq == 64791359).unwrap().hash.0;
    assert_eq!(c.hash.to_array(), expected);
}

#[test]
fn inline_and_staged_sets_agree() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, t) = setup(&env, MAINNET_TOML, PUBLIC);
    let m = mainnet();
    let votes = votes(&env, &m.scp, 64791360, &members(&t));
    let header = header_bytes(&env, &m.headers, 64791359);
    let inline = client.certify(&header, &votes, &TxSet::Inline(Bytes::from_slice(&env, &m.next_set)));
    for chunk in [1_000usize, 64 * 997, 131_071] {
        let owner = Address::generate(&env);
        stage_all(&client, &owner, &env, &m.next_set, chunk);
        assert_eq!(client.certify(&header, &votes, &TxSet::Staged(owner)), inline);
    }
}

#[test]
fn proves_every_transaction_in_a_mainnet_ledger() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, t) = setup(&env, MAINNET_TOML, PUBLIC);
    let m = mainnet();
    let header = header_bytes(&env, &m.headers, 64791359);
    client.certify(&header, &votes(&env, &m.scp, 64791360, &members(&t)), &TxSet::Inline(Bytes::from_slice(&env, &m.next_set)));

    let results: x::TransactionHistoryResultEntry = bare(include_bytes!("../testdata/mainnet/results-64791359.xdr.gz"));
    let txs: x::TransactionHistoryEntry = bare(include_bytes!("../testdata/mainnet/transactions-64791359.xdr.gz"));
    let results_xdr = Bytes::from_slice(&env, &results.tx_result_set.to_xdr(Limits::none()).unwrap());
    let x::TransactionHistoryEntryExt::V1(x::GeneralizedTransactionSet::V1(set)) = &txs.ext else { panic!() };
    let network = sha(PUBLIC.as_bytes());

    let mut envelopes = SVec::new();
    for phase in set.phases.iter() {
        match phase {
            x::TransactionPhase::V0(cs) => {
                for x::TxSetComponent::TxsetCompTxsMaybeDiscountedFee(c) in cs.iter() {
                    envelopes.extend(c.txs.iter().cloned());
                }
            }
            x::TransactionPhase::V1(p) => {
                for stage in p.execution_stages.iter() {
                    for cluster in stage.0.iter() {
                        envelopes.extend(cluster.0.iter().cloned());
                    }
                }
            }
        }
    }
    assert!(envelopes.len() > 50, "{} envelopes", envelopes.len());

    let (mut ok, mut failed, mut payments) = (0, 0, 0);
    for e in &envelopes {
        let hash = e.hash(network).unwrap();
        let reference = results.tx_result_set.results.iter().find(|r| r.transaction_hash.0 == hash).unwrap();
        let success = matches!(
            &reference.result.result,
            x::TransactionResultResult::TxSuccess(_)
        ) || matches!(&reference.result.result, x::TransactionResultResult::TxFeeBumpInnerSuccess(i)
                if matches!(i.result.result, x::InnerTransactionResultResult::TxSuccess(_)));

        let proof = TxProof {
            header: header.clone(),
            results: results_xdr.clone(),
            envelope: Bytes::from_slice(&env, &e.to_xdr(Limits::none()).unwrap()),
        };
        let p = client.prove_tx(&proof);
        assert_eq!(p.hash.to_array(), hash);
        assert_eq!(p.ledger, 64791359);
        assert_eq!(p.success, success);
        assert_eq!(p.fee_charged, reference.result.fee_charged);
        if success { ok += 1 } else { failed += 1 }

        // Payments, checked against stellar-xdr's decoding of the same envelope.
        let tx = match e {
            x::TransactionEnvelope::Tx(v1) => v1.tx.clone(),
            x::TransactionEnvelope::TxFeeBump(fb) => {
                let x::FeeBumpTransactionInnerTx::Tx(inner) = &fb.tx.inner_tx;
                inner.tx.clone()
            }
            x::TransactionEnvelope::TxV0(_) => continue,
        };
        let expected: SVec<(u32, i64)> = tx
            .operations
            .iter()
            .enumerate()
            .filter_map(|(i, op)| match &op.body {
                x::OperationBody::Payment(pay) => Some((i as u32, pay.amount)),
                x::OperationBody::PathPaymentStrictReceive(pay) => Some((i as u32, pay.dest_amount)),
                _ => None,
            })
            .collect();
        let got: SVec<(u32, i64)> = p.payments.iter().map(|p| (p.op, p.amount)).collect();
        assert_eq!(got, expected);
        assert_eq!(p.operations as usize, tx.operations.len());
        payments += got.len();
        if let x::Memo::Text(s) = &tx.memo {
            assert_eq!(p.memo, Memo::Text(Bytes::from_slice(&env, s.as_slice())));
        }
    }
    std::println!("proved {} transactions ({ok} succeeded, {failed} failed), {payments} payments", envelopes.len());
    assert!(ok > 0 && failed > 0, "fixture should hold both outcomes");
}

#[test]
fn certifies_testnet_ledgers_across_a_checkpoint_boundary() {
    let env = Env::default();
    let (client, t) = setup(&env, TESTNET_TOML, TESTNET);
    let headers: SVec<x::LedgerHeaderHistoryEntry> = frames(include_bytes!("../testdata/testnet/ledger-004d19ff.xdr.gz"));
    let scp_a: SVec<x::ScpHistoryEntry> = frames(include_bytes!("../testdata/testnet/scp-004d19ff.xdr.gz"));
    let scp_b: SVec<x::ScpHistoryEntry> = frames(include_bytes!("../testdata/testnet/scp-004d1a3f.xdr.gz"));
    let sets_a: SVec<x::TransactionHistoryEntry> =
        frames(include_bytes!("../testdata/testnet/transactions-004d19ff.xdr.gz"));
    let sets_b: SVec<x::TransactionHistoryEntry> =
        frames(include_bytes!("../testdata/testnet/transactions-5052928.xdr.gz"));
    let trusted = members(&t);

    // The checkpoint's last ledger, certified by the next checkpoint's first.
    let set = tx_set_bytes(sets_b.iter().find(|s| s.ledger_seq == 5052928).unwrap());
    let c = client.certify(
        &header_bytes(&env, &headers, 5052927),
        &votes(&env, &scp_b, 5052928, &trusted),
        &TxSet::Inline(Bytes::from_slice(&env, &set)),
    );
    assert_eq!(c.ledger, 5052927);

    // Every other ledger of the checkpoint that has a successor in the files.
    let mut n = 1;
    for h in headers.iter().filter(|h| h.header.ledger_seq < 5052927) {
        let seq = h.header.ledger_seq;
        let Some(set) = sets_a.iter().find(|s| s.ledger_seq == seq + 1) else { continue };
        let v = votes(&env, &scp_a, seq + 1, &trusted);
        if v.is_empty() {
            continue;
        }
        let c = client.certify(&header_bytes(&env, &headers, seq), &v, &TxSet::Inline(Bytes::from_slice(&env, &tx_set_bytes(set))));
        assert_eq!(c.hash.to_array(), h.hash.0);
        n += 1;
    }
    std::println!("certified {n} testnet ledgers");
    assert!(n > 30);
}

#[test]
fn ancestors_follow_the_hash_chain() {
    let env = Env::default();
    let (client, t) = setup(&env, MAINNET_TOML, PUBLIC);
    let m = mainnet();
    let header = header_bytes(&env, &m.headers, 64791359);
    client.certify(&header, &votes(&env, &m.scp, 64791360, &members(&t)), &TxSet::Inline(Bytes::from_slice(&env, &m.next_set)));

    let mut chain = Vec::new(&env);
    for seq in (64791296..=64791359).rev() {
        chain.push_back(header_bytes(&env, &m.headers, seq));
    }
    let c = client.certify_ancestors(&chain);
    assert_eq!(c.ledger, 64791296);
    assert_eq!(c.hash.to_array(), m.headers.iter().find(|h| h.header.ledger_seq == 64791296).unwrap().hash.0);

    // A gap breaks the chain.
    let mut gap = Vec::new(&env);
    gap.push_back(header_bytes(&env, &m.headers, 64791359));
    gap.push_back(header_bytes(&env, &m.headers, 64791357));
    assert_eq!(client.try_certify_ancestors(&gap), Err(Ok(ce(Error::BrokenChain))));
}

#[test]
fn rejects_forgeries() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, t) = setup(&env, MAINNET_TOML, PUBLIC);
    let m = mainnet();
    let trusted = members(&t);
    let all = votes(&env, &m.scp, 64791360, &trusted);
    let header = header_bytes(&env, &m.headers, 64791359);
    let set = TxSet::Inline(Bytes::from_slice(&env, &m.next_set));

    // A header with one byte changed is not the one ledger N+1 names.
    let mut forged = header.clone();
    let last = forged.len() - 9;
    forged.set(last, forged.get(last).unwrap() ^ 1);
    assert_eq!(client.try_certify(&forged, &all, &set), Err(Ok(ce(Error::HeaderNotCommitted))));

    // Six organizations are one short of tier-1's seven.
    let mut by_org: SVec<Vote> = SVec::new();
    let mut orgs_used = 0;
    for org in t.orgs.iter() {
        if orgs_used == 6 {
            break;
        }
        let keys: SVec<[u8; 32]> = org.validators.iter().map(|v| v.to_array()).collect();
        let picked: SVec<Vote> = all
            .iter()
            .filter(|v| {
                let st: x::ScpStatement = x::ScpStatement::from_xdr(v.statement.to_alloc_vec(), Limits::none()).unwrap();
                let x::NodeId(x::PublicKey::PublicKeyTypeEd25519(x::Uint256(k))) = st.node_id;
                keys.contains(&k)
            })
            .collect();
        if picked.len() as u32 >= org.threshold {
            by_org.extend(picked);
            orgs_used += 1;
        }
    }
    let short: Vec<Vote> = Vec::from_slice(&env, &by_org);
    assert_eq!(client.try_certify(&header, &short, &set), Err(Ok(ce(Error::NoQuorum))));

    // The same signatures do not count for another network.
    let (testnet_client, _) = setup(&env, MAINNET_TOML, TESTNET);
    assert!(testnet_client.try_certify(&header, &all, &set).is_err());

    // A set that is not ledger N+1's.
    let mut other = m.next_set.clone();
    let end = other.len() - 1;
    other[end] ^= 1;
    assert_eq!(
        client.try_certify(&header, &all, &TxSet::Inline(Bytes::from_slice(&env, &other))),
        Err(Ok(ce(Error::TxSetMismatch)))
    );

    // Votes for the wrong slot.
    let scp_n: SVec<x::ScpHistoryEntry> = frames(include_bytes!("../testdata/mainnet/scp-03dca33f.xdr.gz"));
    let earlier = votes(&env, &scp_n, 64791359, &trusted);
    assert!(!earlier.is_empty());
    assert_eq!(client.try_certify(&header, &earlier, &set), Err(Ok(ce(Error::WrongSlot))));

    // A proof against a header that was never certified.
    let results: x::TransactionHistoryResultEntry = bare(include_bytes!("../testdata/mainnet/results-64791359.xdr.gz"));
    let proof = TxProof {
        header: header.clone(),
        results: Bytes::from_slice(&env, &results.tx_result_set.to_xdr(Limits::none()).unwrap()),
        envelope: Bytes::new(&env),
    };
    assert_eq!(client.try_prove_tx(&proof), Err(Ok(ce(Error::NotCertified))));

    // After certification, a tampered result set is refused.
    client.certify(&header, &all, &set);
    let mut bad = proof.clone();
    let i = bad.results.len() - 5;
    bad.results.set(i, bad.results.get(i).unwrap() ^ 1);
    assert_eq!(client.try_prove_tx(&bad), Err(Ok(ce(Error::ResultsMismatch))));
}

#[test]
fn proves_a_soroban_call_and_its_events() {
    let env = Env::default();
    let (client, t) = setup(&env, MAINNET_TOML, PUBLIC);
    let m = mainnet();
    let header = header_bytes(&env, &m.headers, 64791359);
    client.certify(&header, &votes(&env, &m.scp, 64791360, &members(&t)), &TxSet::Inline(Bytes::from_slice(&env, &m.next_set)));

    let results: x::TransactionHistoryResultEntry = bare(include_bytes!("../testdata/mainnet/results-64791359.xdr.gz"));
    let txs: x::TransactionHistoryEntry = bare(include_bytes!("../testdata/mainnet/transactions-64791359.xdr.gz"));
    let x::TransactionHistoryEntryExt::V1(x::GeneralizedTransactionSet::V1(set)) = &txs.ext else { panic!() };
    let network = sha(PUBLIC.as_bytes());
    let target = "764c39734ec4da0b537f8c5e43b20223274064f84705b18943b1c35512f8da48";
    let mut envelope = None;
    for phase in set.phases.iter() {
        if let x::TransactionPhase::V1(p) = phase {
            for e in p.execution_stages.iter().flat_map(|s| s.0.iter()).flat_map(|c| c.0.iter()) {
                let h = e.hash(network).unwrap();
                if h.iter().map(|b| std::format!("{b:02x}")).collect::<std::string::String>() == target {
                    envelope = Some(e.clone());
                }
            }
        }
    }
    let envelope = envelope.expect("transaction in fixture");

    let meta_b64 = include_str!("../testdata/mainnet/meta-764c3973.xdr.b64");
    let x::TransactionMeta::V4(meta) = x::TransactionMeta::from_xdr_base64(meta_b64.trim(), Limits::none()).unwrap() else {
        panic!("meta v4")
    };
    let pre = x::InvokeHostFunctionSuccessPreImage {
        return_value: meta.soroban_meta.as_ref().and_then(|s| s.return_value.clone()).unwrap_or(x::ScVal::Void),
        events: meta.operations[0].events.clone(),
    };
    let pre_xdr = pre.to_xdr(Limits::none()).unwrap();
    let proof = TxProof {
        header,
        results: Bytes::from_slice(&env, &results.tx_result_set.to_xdr(Limits::none()).unwrap()),
        envelope: Bytes::from_slice(&env, &envelope.to_xdr(Limits::none()).unwrap()),
    };
    let call = client.prove_call(&proof, &0, &Bytes::from_slice(&env, &pre_xdr));
    assert!(call.tx.success);
    assert_eq!(call.events.len() as usize, pre.events.len());
    for (got, want) in call.events.iter().zip(pre.events.iter()) {
        let x::ContractEventBody::V0(b) = &want.body;
        assert_eq!(got.data.to_alloc_vec(), b.data.to_xdr(Limits::none()).unwrap());
        assert_eq!(got.topics.len() as usize, b.topics.len());
    }
    std::println!("proved call with {} events", call.events.len());

    // A dropped event changes the commitment.
    let mut fewer = pre.clone();
    let mut evs = fewer.events.to_vec();
    evs.pop();
    fewer.events = evs.try_into().unwrap();
    let bad = Bytes::from_slice(&env, &fewer.to_xdr(Limits::none()).unwrap());
    assert_eq!(client.try_prove_call(&proof, &0, &bad), Err(Ok(ce(Error::CallMismatch))));
    // Operation 1 does not exist.
    assert_eq!(client.try_prove_call(&proof, &1, &Bytes::from_slice(&env, &pre_xdr)), Err(Ok(ce(Error::NotACall))));
}
