// The same computation outside the circuit: public inputs, Merkle paths, and
// the Poseidon2 constants the contract needs to recompute the tree.
package main

import (
	"crypto/sha256"
	"fmt"
	"math/big"

	"github.com/consensys/gnark-crypto/ecc/bn254/fr"
	"github.com/consensys/gnark-crypto/ecc/bn254/fr/poseidon2"
)

var perm = poseidon2.NewPermutation(2, 6, 50)

func Compress(l, r fr.Element) fr.Element {
	x := []fr.Element{l, r}
	if err := perm.Permutation(x); err != nil {
		panic(err)
	}
	var out fr.Element
	out.Add(&x[1], &r)
	return out
}

func halves(h []byte) (fr.Element, fr.Element) {
	var hi, lo fr.Element
	hi.SetBigInt(new(big.Int).SetBytes(h[:16]))
	lo.SetBigInt(new(big.Int).SetBytes(h[16:32]))
	return hi, lo
}

func bigOf(e fr.Element) *big.Int {
	var b big.Int
	e.BigInt(&b)
	return &b
}

// Leaf is the tree's leaf for a ledger hash.
func Leaf(hash []byte) fr.Element {
	hi, lo := halves(hash)
	return Compress(hi, lo)
}

// Levels returns every level of the tree, leaves first.
func Levels(headers [][]byte) [][]fr.Element {
	level := make([]fr.Element, len(headers))
	for i, h := range headers {
		sum := sha256.Sum256(h)
		level[i] = Leaf(sum[:])
	}
	out := [][]fr.Element{level}
	for len(level) > 1 {
		next := make([]fr.Element, len(level)/2)
		for j := range next {
			next[j] = Compress(level[2*j], level[2*j+1])
		}
		out = append(out, next)
		level = next
	}
	return out
}

// Path returns the siblings from leaf i up to the root.
func Path(levels [][]fr.Element, i int) []*big.Int {
	var out []*big.Int
	for _, level := range levels[:len(levels)-1] {
		out = append(out, bigOf(level[i^1]))
		i /= 2
	}
	return out
}

func ComputePublics(headers [][]byte) Publics {
	if len(headers) != Batch {
		panic(fmt.Sprintf("need %d headers, got %d", Batch, len(headers)))
	}
	for i, h := range headers {
		if len(h) != HeaderLen {
			panic(fmt.Sprintf("header %d is %d bytes, not %d", i, len(h), HeaderLen))
		}
		if i > 0 {
			prev := sha256.Sum256(headers[i-1])
			if string(prev[:]) != string(h[4:36]) {
				panic(fmt.Sprintf("header %d does not follow header %d", i, i-1))
			}
		}
	}
	anchor := sha256.Sum256(headers[Batch-1])
	levels := Levels(headers)
	return Publics{
		AnchorHi: new(big.Int).SetBytes(anchor[:16]),
		AnchorLo: new(big.Int).SetBytes(anchor[16:]),
		BeforeHi: new(big.Int).SetBytes(headers[0][4:20]),
		BeforeLo: new(big.Int).SetBytes(headers[0][20:36]),
		Root:     bigOf(levels[len(levels)-1][0]),
	}
}
