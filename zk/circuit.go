// The header-chain circuit.
//
// A Stellar ledger header is 436 bytes of XDR whose bytes 4..36 are the hash of
// the ledger before it. A ledger's hash is SHA-256 of its header. So N
// consecutive headers form a hash chain, and knowing the newest hash fixes all
// the others.
//
// The circuit proves, for secret headers h_0 (oldest) .. h_{N-1} (newest):
//
//	SHA-256(h_i) = h_{i+1}[4..36]          for every i < N-1
//	Anchor       = SHA-256(h_{N-1})        the newest ledger, already certified
//	Before       = h_0[4..36]              the hash of the ledger before the batch
//	Root         = Poseidon2 Merkle root of leaf_i = C(hi(H_i), lo(H_i))
//
// where H_i = SHA-256(h_i), hi and lo are its big-endian 128-bit halves, and
// C(l, r) = P(l, r)[1] + r is the Poseidon2 compression (width 2, 6 full and
// 50 partial rounds over BN254's scalar field). The registry checks the proof
// against a certified anchor; it then knows every hash in the batch through
// Root, and the hash before the batch, which anchors the next batch back.
package main

import (
	"math/big"

	"github.com/consensys/gnark/frontend"
	"github.com/consensys/gnark/std/hash/sha2"
	"github.com/consensys/gnark/std/math/uints"
	"github.com/consensys/gnark/std/permutation/poseidon2"
)

const (
	HeaderLen = 436
	// Batch is the number of headers in one proof. A power of two, for the tree.
	Batch = 8
	Depth = 3
)

type ChainCircuit struct {
	AnchorHi, AnchorLo frontend.Variable `gnark:",public"`
	BeforeHi, BeforeLo frontend.Variable `gnark:",public"`
	Root               frontend.Variable `gnark:",public"`
	Headers            [Batch][HeaderLen]uints.U8
}

// limbs packs 16 bytes, big-endian, into one field element.
func limb(api frontend.API, bytes []uints.U8) frontend.Variable {
	acc := frontend.Variable(0)
	for _, b := range bytes {
		acc = api.Add(api.Mul(acc, 256), b.Val)
	}
	return acc
}

func compress(api frontend.API, p *poseidon2.Permutation, l, r frontend.Variable) frontend.Variable {
	s := []frontend.Variable{l, r}
	if err := p.Permutation(s); err != nil {
		panic(err)
	}
	return api.Add(s[1], r)
}

func (c *ChainCircuit) Define(api frontend.API) error {
	perm, err := poseidon2.NewPoseidon2FromParameters(api, 2, 6, 50)
	if err != nil {
		return err
	}
	bf, err := uints.NewBytes(api)
	if err != nil {
		return err
	}
	leaves := make([]frontend.Variable, Batch)
	var last []uints.U8
	for i := 0; i < Batch; i++ {
		h, err := sha2.New(api)
		if err != nil {
			return err
		}
		h.Write(c.Headers[i][:])
		sum := h.Sum()
		if i > 0 {
			// This header names the previous one's hash as its predecessor.
			for k := 0; k < 32; k++ {
				bf.AssertIsEqual(c.Headers[i][4+k], last[k])
			}
		}
		last = sum
		leaves[i] = compress(api, perm, limb(api, sum[:16]), limb(api, sum[16:]))
	}
	api.AssertIsEqual(c.AnchorHi, limb(api, last[:16]))
	api.AssertIsEqual(c.AnchorLo, limb(api, last[16:]))
	api.AssertIsEqual(c.BeforeHi, limb(api, c.Headers[0][4:20]))
	api.AssertIsEqual(c.BeforeLo, limb(api, c.Headers[0][20:36]))

	level := leaves
	for len(level) > 1 {
		next := make([]frontend.Variable, len(level)/2)
		for j := range next {
			next[j] = compress(api, perm, level[2*j], level[2*j+1])
		}
		level = next
	}
	api.AssertIsEqual(c.Root, level[0])
	return nil
}

// Witness fills the circuit from raw headers, oldest first.
func Witness(headers [][]byte) (*ChainCircuit, Publics) {
	var w ChainCircuit
	for i, h := range headers {
		for k, b := range h {
			w.Headers[i][k] = uints.NewU8(b)
		}
	}
	pub := ComputePublics(headers)
	w.AnchorHi, w.AnchorLo = pub.AnchorHi, pub.AnchorLo
	w.BeforeHi, w.BeforeLo = pub.BeforeHi, pub.BeforeLo
	w.Root = pub.Root
	return &w, pub
}

type Publics struct {
	AnchorHi, AnchorLo, BeforeHi, BeforeLo, Root *big.Int
}
