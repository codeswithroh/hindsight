// Prints a trust set as the JSON the Stellar CLI takes for the constructor.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { StrKey } from "@stellar/stellar-sdk";
const [file, passphrase] = process.argv.slice(2);
const t = JSON.parse(readFileSync(file, "utf8"));
const hex = (b) => Buffer.from(b).toString("hex");
console.log(JSON.stringify({
  network_id: createHash("sha256").update(passphrase).digest("hex"),
  threshold: t.threshold,
  orgs: t.orgs.map((o) => ({ name: o.name, threshold: o.threshold, validators: o.validators.map((v) => hex(StrKey.decodeEd25519PublicKey(v))) })),
}));
