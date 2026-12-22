// hindsight-zk: proves Stellar header chains for the Hindsight registry.
//
//	hindsight-zk count                 constraints in the circuit
//	hindsight-zk setup <dir>           compile, run the Groth16 setup, write keys
//	hindsight-zk prove <dir> < in.json prove a batch; in.json is {"headers": [hex, ...]} oldest first
//	hindsight-zk params                Poseidon2 constants as JSON
package main

import (
	"bufio"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"time"

	"github.com/consensys/gnark-crypto/ecc"
	"github.com/consensys/gnark/backend/groth16"
	groth16bn254 "github.com/consensys/gnark/backend/groth16/bn254"
	"github.com/consensys/gnark/constraint"
	"github.com/consensys/gnark/frontend"
	"github.com/consensys/gnark/frontend/cs/r1cs"
	"github.com/consensys/gnark/logger"
	"github.com/rs/zerolog"
)

func must(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

func compile() constraint.ConstraintSystem {
	cs, err := frontend.Compile(ecc.BN254.ScalarField(), r1cs.NewBuilder, &ChainCircuit{})
	must(err)
	return cs
}

func main() {
	// gnark logs to stdout; stdout carries the proof.
	logger.Set(zerolog.New(zerolog.ConsoleWriter{Out: os.Stderr, TimeFormat: "15:04:05"}).With().Timestamp().Logger())
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: hindsight-zk count|setup|prove|params")
		os.Exit(2)
	}
	switch os.Args[1] {
	case "count":
		t := time.Now()
		cs := compile()
		fmt.Printf("%d constraints, %d public inputs, compiled in %s\n", cs.GetNbConstraints(), cs.GetNbPublicVariables()-1, time.Since(t))
	case "setup":
		setup(os.Args[2])
	case "prove":
		prove(os.Args[2])
	case "params":
		params()
	case "rust":
		rust(os.Args[2], os.Args[3])
	default:
		must(fmt.Errorf("unknown command %q", os.Args[1]))
	}
}

func setup(dir string) {
	must(os.MkdirAll(dir, 0o755))
	cs := compile()
	fmt.Fprintf(os.Stderr, "%d constraints\n", cs.GetNbConstraints())
	t := time.Now()
	pk, vk, err := groth16.Setup(cs)
	must(err)
	fmt.Fprintf(os.Stderr, "setup in %s\n", time.Since(t))
	for name, obj := range map[string]interface{}{"circuit.r1cs": cs, "proving.key": pk, "verifying.key": vk} {
		f, err := os.Create(filepath.Join(dir, name))
		must(err)
		bw := bufio.NewWriterSize(f, 1<<20)
		switch o := obj.(type) {
		case constraint.ConstraintSystem:
			_, err = o.WriteTo(bw)
		case groth16.ProvingKey:
			_, err = o.WriteRawTo(bw)
		case groth16.VerifyingKey:
			_, err = o.WriteRawTo(bw)
		}
		must(err)
		must(bw.Flush())
		must(f.Close())
	}
	out, err := json.MarshalIndent(vkJSON(vk), "", " ")
	must(err)
	must(os.WriteFile(filepath.Join(dir, "vk.json"), out, 0o644))
}

func load(dir string) (constraint.ConstraintSystem, groth16.ProvingKey, groth16.VerifyingKey) {
	cs := groth16.NewCS(ecc.BN254)
	pk := groth16.NewProvingKey(ecc.BN254)
	vk := groth16.NewVerifyingKey(ecc.BN254)
	read := func(name string, f func(*bufio.Reader) error) {
		file, err := os.Open(filepath.Join(dir, name))
		must(err)
		defer file.Close()
		must(f(bufio.NewReaderSize(file, 1<<20)))
	}
	read("circuit.r1cs", func(r *bufio.Reader) error { _, err := cs.ReadFrom(r); return err })
	read("proving.key", func(r *bufio.Reader) error { _, err := pk.UnsafeReadFrom(r); return err })
	read("verifying.key", func(r *bufio.Reader) error { _, err := vk.ReadFrom(r); return err })
	return cs, pk, vk
}

type input struct {
	End     uint32   `json:"end"`
	Headers []string `json:"headers"`
}

func prove(dir string) {
	var in input
	must(json.NewDecoder(os.Stdin).Decode(&in))
	headers := make([][]byte, len(in.Headers))
	for i, h := range in.Headers {
		b, err := hex.DecodeString(h)
		must(err)
		headers[i] = b
	}
	cs, pk, vk := load(dir)
	w, pub := Witness(headers)
	full, err := frontend.NewWitness(w, ecc.BN254.ScalarField())
	must(err)
	t := time.Now()
	proof, err := groth16.Prove(cs, pk, full)
	must(err)
	took := time.Since(t)
	public, err := full.Public()
	must(err)
	must(groth16.Verify(proof, vk, public))
	levels := Levels(headers)
	paths := make([][]string, len(headers))
	for i := range headers {
		for _, s := range Path(levels, i) {
			paths[i] = append(paths[i], fe(s))
		}
	}
	out := map[string]interface{}{
		"end":     in.End,
		"headers": in.Headers,
		"proof":   proofJSON(proof.(*groth16bn254.Proof)),
		"publics": []string{fe(pub.AnchorHi), fe(pub.AnchorLo), fe(pub.BeforeHi), fe(pub.BeforeLo), fe(pub.Root)},
		"root":    fe(pub.Root),
		"paths":   paths,
		"seconds": took.Seconds(),
	}
	must(json.NewEncoder(os.Stdout).Encode(out))
}

// fe is a field element as 32 big-endian bytes in hex.
func fe(b *big.Int) string {
	var buf [32]byte
	b.FillBytes(buf[:])
	return hex.EncodeToString(buf[:])
}
