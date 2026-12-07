# Pharos Gasless — native sponsored transactions (type 0x53)

Reusable SDK + custom quota policy sponsor for Pharos Atlantic Testnet
(chain ID 688689), built for the Build Gasless developer challenge
(Track 2: Custom Policy Contract, with Track 1 integration tooling).

## What is here

- `contracts/ISponsor.sol` — exact `PaymentContext` (8 fields), `ISponsor`
  (`willPay`, selector/interface ID `0x1e0cf379`, **non-view**), and the
  `SponsorRegistry` subset used on Atlantic.
- `contracts/QuotaPolicySponsor.sol` — contract payer with ERC-165,
  per-sender + global period quotas, per-tx reservation cap, max gas price,
  optional sender/target allowlists, pause switch, and registry funding
  helpers (`fund()` → `lockFor(this)`, withdraw/claim, sweep).
- `src/sponsored-tx.mjs` — type-0x53 RLP encoder/decoder, sender digest +
  signing, EOA payer digest + 65-byte `payerData` (`r||s||yParity`),
  `PaymentContext` ABI encoding.
- `src/cli.mjs` — read-only CLI: registry preflight, tx inspection,
  `willPay` simulation, raw-tx decode. It never broadcasts.
- `test/` — encoder tests plus a live on-chain vector that re-encodes to the
  exact Atlantic transaction hash.

## Mechanics (verified)

Source: official `PharosNetwork/pharos-proposal`,
`proposals/sponsored_transaction.md`, cross-checked against live Atlantic
transactions and `eth_call` simulations on 2026-12-07.

- Envelope: `0x53 || rlp([chain_id, nonce, max_priority_fee_per_gas,
  max_fee_per_gas, gas_limit, to, value, data, access_list, payer,
  payer_data, y_parity, r, s])` (14 fields; fee/nonce/gas fields uint64).
- Sender digest: `keccak256(0x53 || rlp(first 11 fields))`. Sender stays
  origin/caller, supplies `value`, nonce increments once if accepted.
- EOA payer: `payer_data` is 65 bytes `r||s||y_parity` over
  `keccak256(0x53 || 0x00 || rlp([chain_id, sender, nonce,
  max_priority_fee_per_gas, max_fee_per_gas, gas_limit]))`.
- Contract payer: node calls `willPay(PaymentContext)` non-statically at
  depth 1 with `msg.sender == sender`, zero value. `calls` has exactly one
  entry (zero address target for contract creation). Authorization succeeds
  only on success + canonical ABI `true` (32 bytes). Accepted authorization
  state/logs persist even if the body reverts or runs out of gas; the payer
  still owes gas. Policy must therefore reserve `gasLimit * maxFeePerGas`
  upfront — `gasUsed` is unknown inside `willPay`.
- Funding: payer gas comes from the `SponsorRegistry` locked vault, not the
  payer's ordinary balance. Atlantic registry:
  `0x6971878d08a820dcd2ac83a879752788ade4f6c5`
  (`lock()`, `lockFor(address)`, `lockedBalanceOf(address)`,
  `maxGasPriceOf(address)`, `setMaxGasPrice(uint256)`,
  `withdrawalOf(address)`, `withdraw(uint256)`, `claim()`).
  Vault must have no pending withdrawal and locked balance at/above the
  chain water level; `max_fee_per_gas` must not exceed the vault
  `max_gasprice`. Top-ups / max-gas-price increases in block N take effect
  from block N+1. Settlement is block-level:
  `gas_used * effective_gas_price` from locked balance.
- Before `lock()`/`lockFor(payer)` accepts a deposit for a contract payer,
  the registry probes ERC-165 (30k gas staticcalls):
  `supportsInterface(0x01ffc9a7) == true`,
  `supportsInterface(0xffffffff) == false`,
  `supportsInterface(0x1e0cf379) == true`. EOA payers skip detection.
- There is no `setSponsor`/`getSponsor` user-activation call in the
  proposal or in the observed sender history: the payer is named per
  transaction in the envelope. "Activation" is funding the payer vault
  (and, for contract payers, passing the ERC-165 probe).

Live evidence (Atlantic, 2026-12-07):

- Core sponsor `0x78e4F60a08118F57b63f063bAC296cC38a4adA66`, warm sponsor
  `0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356`; both report
  `registry() = 0x6971878d08a820dcd2ac83a879752788ade4f6c5`.
- Type-0x53 success: `0xb5901368b444bd9ef84daf6625571ad92e657330682c7284f3fa440b3ca32fe6`
  (block 31731334); receipt carries a nonstandard `payer` field.
- `willPay` simulation: core sponsor is target-gated (`true` only for its
  sponsored target); warm sponsor returned `true` for arbitrary senders in
  `eth_call` even with extreme fee/gas fields, so its quota enforcement
  could not be discriminated by simulation alone.
- Field-semantics conflict: a non-official starter kit (same author as the
  proposal draft) claims slots 4-6 are `(contextFlags, gasLimit,
  maxFeePerGas)` instead of the proposal's `(gasLimit, maxFeePerGas,
  maxPriorityFeePerGas)`. ABI types and selector are identical, and live
  sponsor simulations did not discriminate. `QuotaPolicySponsor` therefore
  normalizes: if slot6 > slot5 (impossible for a valid proposal-layout
  context, where priority <= maxFee), it reinterprets under the starter
  layout, keeping quota reservations correct under either semantics.
- The `0x6F00...02` / `0x6F00...03` addresses have no code, balance, or
  history on Atlantic and are **not** the registry used by live sponsors.
- Warm sponsor is a FaucetSponsor (period 86,400s, quota 0.01 PHRS/period);
  its logs show remaining quota decreasing by exactly
  `gasLimit * maxFeePerGas` per sponsored tx, confirming upfront
  reservation. Core sponsor is a TargetedSponsor (target allowlist).
  Registry emits `Locked(address,uint256,uint256)` and
  `MaxGasPriceSet(address,uint256)`; registry balance was 2,000.25 PHRS.
  In `eth_call`, warm `willPay` returns true iff context sender equals
  caller, regardless of fee/gas fields — simulation alone cannot prove
  quota enforcement; on-chain logs do.

## Run

```bash
npm install
npm run compile   # solc -> build/
npm test          # 11 tests, incl. on-chain hash vector

export HTTPS_PROXY=http://127.0.0.1:18080   # if direct RPC egress is blocked
node src/cli.mjs preflight <payerAddress>
node src/cli.mjs simulate-willpay <payerContract> <sender> <target>
node src/cli.mjs inspect <txHash>
```

## On-chain evidence (Atlantic Testnet, 2026-12-07)

Explorer base: https://atlantic.pharosscan.xyz

### 1. Successful gasless transaction from a 0-PHRS user

Account A `0x59Ba6fE87eea8DBA9a876fA76c1aD6C8D37f80D3` held exactly
0 PHRS. A never-funded account is rejected by the node with
`INVALID_ACCOUNT_ADDRESS`, so A was activated once (C sent 0.0001 PHRS,
[tx](https://atlantic.pharosscan.xyz/tx/0xda6da632044f2d06a7e749e23fc9189d0ccb390a718c639072212a39cb2eb338);
A returned 0.000079 PHRS paying exactly 21,000 gas at 1 gwei,
[tx](https://atlantic.pharosscan.xyz/tx/0xbc73de26a67c9b0e78fd1fa6de21ef321cbb1ee558005a6525008c7793c9970b)),
ending at exactly 0 PHRS, nonce 1.

Then a native sponsored type-0x53 transaction from A, naming the warm
FaucetSponsor `0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356` as payer,
landed successfully:

- Tx: https://atlantic.pharosscan.xyz/tx/0x7f9b0055212889cdd540fb1db1447d04dc5d8b8faf3164985537b8f6cf9b7e84
- Block 34095652, status 1, type `0x53`, receipt `payer` = warm sponsor,
  gasUsed 58,730, effectiveGasPrice 1 gwei, value 0.
- A after: **0 PHRS**, nonce 2 — gas was paid by the sponsor, not A.

### 2. Custom quota policy contract (Track 2)

`QuotaPolicySponsor` deployed at
`0xed7d5c014e37504659c1e6f2c058bb0028acb2ec`
([deploy tx](https://atlantic.pharosscan.xyz/tx/0xe59e47d8fd0e11194f45736fe40d5b72d113f494e783a6fe5280b807ba59c220),
block 34094695). Sender/target allowlists enabled (A + policy itself),
registry `maxGasPrice` 1 gwei, quotas: per-tx 0.0001 PHRS,
per-sender and global 0.00012 PHRS/day. Locked vault balance 0.641 PHRS
(top-ups +0.05
[tx](https://atlantic.pharosscan.xyz/tx/0xa33b0697303dab67591dfb53b40b68fd6f992699188c2c356c9de9a09db00dfa),
+0.045
[tx](https://atlantic.pharosscan.xyz/tx/0x9f439f3fffaac008330e76bd65185f9cead5e7ce8e2bd13ae40641ccb5abee89),
+0.5
[tx](https://atlantic.pharosscan.xyz/tx/0x21b288e0f3be0c55fdd888a84fad68a2874c903ec068f678a09ab33bf5d14ee2)).

Boundary verification via `willPay` simulation (`eth_call`, same
PaymentContext shape the node uses):

| Sender | Role | willPay |
|---|---|---|
| A `0x59Ba...80D3` | allowlisted, within quota | `true` |
| C `0x60C3...A437` | unauthorized (not allowlisted) | `false` |

Broadcasting a sponsored tx naming the custom policy is currently
rejected by the node with `TX_SPONSOR_BELOW_WATER_LEVEL` (see below),
which masks the policy decision at broadcast time; the simulation above
is the boundary evidence for the custom policy, and the landed warm-
sponsor tx is the end-to-end gasless proof.

### 3. Water-level finding (inference, labelled as such)

Proposal formula `W = M * G * P`. Live bounds: 0.641 PHRS locked at
P = 1 gwei still fails `TX_SPONSOR_BELOW_WATER_LEVEL`; official warm/core
sponsors lock ~1,000 PHRS each at P = 20 gwei and land sponsored txs.
ChainConfig shows `consensus.max_block_txs_size = 1000`,
`chain.gas_price = 1 gwei`, `sponsor.enabled = true`, no sponsor M/G keys.
Consistent fit (**inference, not directly confirmed**): M = 1000,
G = 50,000,000, so W = 50 PHRS at P = 1 gwei. EOA payers use the same
registry vault/water level (verified: B as EOA payer was rejected the
same way), so there is no faucet-scale route to landing a custom-policy
sponsored tx today; ~50 PHRS locked would be needed if the inference
holds.

## Safety

Nothing in this repo broadcasts, deploys, or holds keys. The CLI is
read-only. Signing helpers take keys from the caller at runtime.
