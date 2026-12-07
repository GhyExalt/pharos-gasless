import assert from "node:assert/strict";
import test from "node:test";
import { decodeSignedTx, encodeSignedTx } from "../src/sponsored-tx.mjs";

// Live Atlantic type-0x53 example, block 31731334.
// Re-encoding the RPC fields must reproduce the on-chain hash exactly,
// proving field order, RLP encoding, and the sender digest.
test("on-chain type-0x53 vector reproduces hash and sender", () => {
  const tx = {
    chainId: 688689n,
    nonce: 0n,
    maxPriorityFeePerGas: 0n,
    maxFeePerGas: 20_000_000_000n,
    gasLimit: 200_000n,
    to: "0x3df046586e67937b2dc1cbbd376da36a23503bae",
    value: 0n,
    data: "0x",
    accessList: [],
    payer: "0x78e4F60a08118F57b63f063bAC296cC38a4adA66",
    payerData: "0x",
  };
  const raw = encodeSignedTx(tx, {
    yParity: 1,
    r: "0x11dd0788fda2b8563dfbad032c9d457678ab3c1691055e1c0b70e65b20804714",
    s: "0x31ce9e6a19af6487206d4a237573ab2c53d1bcdcbc02f364343e7319a2f182b8",
  });
  const decoded = decodeSignedTx(raw);
  assert.equal(
    decoded.hash,
    "0xb5901368b444bd9ef84daf6625571ad92e657330682c7284f3fa440b3ca32fe6",
  );
  assert.equal(decoded.sender, "0x3df046586E67937b2Dc1cBbd376dA36A23503BaE");
});
