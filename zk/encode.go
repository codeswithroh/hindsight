// Points and constants in the formats the Soroban contract reads: G1 as
// be(X)||be(Y), G2 as be(X.c1)||be(X.c0)||be(Y.c1)||be(Y.c0) (the Ethereum
// layout the BN254 host functions take), field elements as 32 big-endian bytes.
package main

import (
	"encoding/hex"
	"encoding/json"
	"os"

	"github.com/consensys/gnark-crypto/ecc/bn254"
	"github.com/consensys/gnark-crypto/ecc/bn254/fr"
	"github.com/consensys/gnark-crypto/ecc/bn254/fr/poseidon2"
	"github.com/consensys/gnark/backend/groth16"
	groth16bn254 "github.com/consensys/gnark/backend/groth16/bn254"
)

func g1(p bn254.G1Affine) string {
	x, y := p.X.Bytes(), p.Y.Bytes()
	return hex.EncodeToString(append(x[:], y[:]...))
}

func g2(p bn254.G2Affine) string {
	var out []byte
	for _, e := range [][32]byte{p.X.A1.Bytes(), p.X.A0.Bytes(), p.Y.A1.Bytes(), p.Y.A0.Bytes()} {
		out = append(out, e[:]...)
	}
	return hex.EncodeToString(out)
}

func proofJSON(p *groth16bn254.Proof) map[string]interface{} {
	out := map[string]interface{}{"a": g1(p.Ar), "b": g2(p.Bs), "c": g1(p.Krs)}
	var cs []string
	for _, c := range p.Commitments {
		cs = append(cs, g1(c))
	}
	out["commitments"] = cs
	out["commitment_pok"] = g1(p.CommitmentPok)
	return out
}

func vkJSON(v groth16.VerifyingKey) map[string]interface{} {
	vk := v.(*groth16bn254.VerifyingKey)
	var ic []string
	for _, k := range vk.G1.K {
		ic = append(ic, g1(k))
	}
	out := map[string]interface{}{
		"alpha":            g1(vk.G1.Alpha),
		"beta":             g2(vk.G2.Beta),
		"gamma":            g2(vk.G2.Gamma),
		"delta":            g2(vk.G2.Delta),
		"ic":               ic,
		"commitments":      len(vk.CommitmentKeys),
		"public_committed": vk.PublicAndCommitmentCommitted,
	}
	var keys []map[string]string
	for _, k := range vk.CommitmentKeys {
		keys = append(keys, map[string]string{"g": g2(k.G), "g_sigma_neg": g2(k.GSigmaNeg)})
	}
	out["commitment_keys"] = keys
	return out
}

func feHex(e fr.Element) string {
	b := e.Bytes()
	return hex.EncodeToString(b[:])
}

// params writes the Poseidon2 constants: round keys padded to the width, the
// internal diagonal minus one, and a test vector.
func params() {
	p := perm
	var rk [][]string
	pr := poseidon2.NewParameters(2, 6, 50)
	for _, round := range pr.RoundKeys {
		row := []string{}
		for i := 0; i < 2; i++ {
			if i < len(round) {
				row = append(row, feHex(round[i]))
			} else {
				row = append(row, feHex(fr.Element{}))
			}
		}
		rk = append(rk, row)
	}
	var one, two fr.Element
	one.SetUint64(1)
	two.SetUint64(2)
	x := []fr.Element{one, two}
	_ = p.Permutation(x)
	out := map[string]interface{}{
		"t": 2, "d": 5, "rounds_f": 6, "rounds_p": 50,
		"diag_m_1":     []string{feHex(one), feHex(two)},
		"round_keys":   rk,
		"test_in":      []string{feHex(one), feHex(two)},
		"test_out":     []string{feHex(x[0]), feHex(x[1])},
		"compress_1_2": feHex(Compress(one, two)),
	}
	must(json.NewEncoder(os.Stdout).Encode(out))
}
