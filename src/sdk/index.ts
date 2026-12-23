// The npm package `hindsight-stellar`: everything an app needs to prove
// Stellar history to a contract, and to use the contracts built on it.

export {
  archivedLedger,
  contractId,
  deployment,
  explorer,
  findTx,
  latestLedger,
  NotYetArchived,
  registryId,
  testWallet,
  type FoundTx,
  type Sent,
  type WalletName,
} from "../core/chain.ts";
export {
  callPreimage,
  certifyLedger,
  ensureArchived,
  proveCall,
  proveTransaction,
  txProof,
  type Certification,
  type Proved,
  type ProvenCall,
  type ProvenTx,
  type Step,
} from "../core/hindsight.ts";
export {
  findPayment,
  fromStroops,
  getInvoice,
  getReceipt,
  openInvoice,
  payLink,
  rescueInvoice,
  settleInvoice,
  toStroops,
  type Invoice,
  type InvoiceAsset,
  type Receipt,
} from "../core/checkout.ts";
export {
  feedCount,
  formatPrice,
  getFeed,
  getPrice,
  getTrades,
  lastBusyEnd,
  openFeed,
  publishPrice,
  updatePrice,
  quotePrice,
  recordWindow,
  type Feed,
  type LedgerTrades,
  type Price,
} from "../core/tape.ts";
export { claimPromise, getPromise, keepPromise, makePromise, promiseCount, type PaymentPromise } from "../core/pledge.ts";
export { NETWORKS, type Network, type NetworkName } from "../core/networks.ts";
export { checkpointOf } from "../core/proof.ts";
export { transactionFacts, type TransactionFacts } from "./facts.ts";
