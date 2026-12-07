# Submission proof — Pharos Atlantic Testnet (chain 688689)

Explorer: https://atlantic.pharosscan.xyz

## Accounts
- A (sponsored user, 0 PHRS): 0x59Ba6fE87eea8DBA9a876fA76c1aD6C8D37f80D3
- B (sponsor, funded): 0x920fD62E02074D5628C2856FA954f86a7599D352
- C (unauthorized, funded): 0x60C368fe7521B6aFf4d1Dd14098F7797c166A437
- Custom policy: 0xed7d5c014e37504659c1e6f2c058bb0028acb2ec
- Warm FaucetSponsor: 0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356

## Boundary 1 — successful gasless tx from 0-PHRS user
- Activation (never-funded accounts are rejected INVALID_ACCOUNT_ADDRESS):
  C->A 0.0001 PHRS tx 0xda6da632044f2d06a7e749e23fc9189d0ccb390a718c639072212a39cb2eb338;
  A->C return tx 0xbc73de26a67c9b0e78fd1fa6de21ef321cbb1ee558005a6525008c7793c9970b
  (A ends exactly 0 PHRS, nonce 1).
- Sponsored type-0x53 tx from A, payer = warm sponsor:
  https://atlantic.pharosscan.xyz/tx/0x7f9b0055212889cdd540fb1db1447d04dc5d8b8faf3164985537b8f6cf9b7e84
  Block 34095652, status 1, type 0x53, receipt payer = warm sponsor,
  gasUsed 58730, effectiveGasPrice 1 gwei. A after: 0 PHRS, nonce 2.

## Boundary 2 — custom policy authorization / unauthorized rejection
- QuotaPolicySponsor deploy tx
  0xe59e47d8fd0e11194f45736fe40d5b72d113f494e783a6fe5280b807ba59c220
  (block 34094695); allowlists A + policy; quotas per-tx 0.0001,
  per-sender/global 0.00012 PHRS/day; locked vault 0.641 PHRS
  (top-up txs 0xa33b0697303dab67591dfb53b40b68fd6f992699188c2c356c9de9a09db00dfa,
  0x9f439f3fffaac008330e76bd65185f9cead5e7ce8e2bd13ae40641ccb5abee89,
  0x21b288e0f3be0c55fdd888a84fad68a2874c903ec068f678a09ab33bf5d14ee2).
- willPay simulation: A (allowlisted) = true; C (unauthorized) = false.
- Broadcast naming the custom policy is rejected by the node with
  TX_SPONSOR_BELOW_WATER_LEVEL: water level W=M*G*P is inferred ~50 PHRS
  at P=1 gwei (inference from live bounds, not directly confirmed;
  official sponsors lock ~1,000 PHRS at P=20 gwei). EOA payers hit the
  same vault/water level.

## Account B control tx
- B set registry maxGasPrice 1 gwei:
  0x320f3b4b1e8b489ac4ad94b589a67b89140ff936e16a35ad4b9f8625c76e2dcf
