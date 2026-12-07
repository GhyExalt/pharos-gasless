import assert from "node:assert/strict";
import test from "node:test";
import { ethers } from "ethers";
import {
  decodeSignedTx,
  encodeSignedTx,
  encodeWillPay,
  payerDigest,
  senderDigest,
  signEoaPayer,
  signSender,
} from "../src/sponsored-tx.mjs";

// Deterministic test-only keys (never use for funds).
const senderWallet = new ethers.Wallet(
  "0x1111111111111111111111111111111111111111111111111111111111111111",
);
const payerWallet = new ethers.Wallet(
  "0x2222222222222222222222222222222222222222222222222222222222222222",
);

function baseTx(overrides = {}) {
  return {
    chainId: 688689n,
    nonce: 7n,
    maxPriorityFeePerGas: 0n,
    maxFeePerGas: 20_000_000_000n,
    gasLimit: 200_000n,
    to: senderWallet.address,
    value: 0n,
    data: "0x",
    accessList: [],
    payer: payerWallet.address,
    payerData: "0x",
    ...overrides,
  };
}

test("willPay selector is 0x1e0cf379", () => {
  const data = encodeWillPay(baseTx(), senderWallet.address);
  assert.equal(data.slice(0, 10), "0x1e0cf379");
});

test("sender sign + decode round-trips and recovers sender", async () => {
  const raw = await signSender(baseTx(), senderWallet);
  assert.equal(raw.slice(0, 4), "0x53");
  const decoded = decodeSignedTx(raw);
  assert.equal(decoded.sender, senderWallet.address);
  assert.equal(decoded.payer, payerWallet.address);
  assert.equal(decoded.chainId, 688689n);
  assert.equal(decoded.nonce, 7n);
  assert.equal(decoded.gasLimit, 200_000n);
  assert.equal(decoded.hash, ethers.keccak256(raw));
});

test("EOA payerData is 65 bytes r||s||yParity and recovers payer", () => {
  const tx = baseTx();
  const payerData = signEoaPayer(tx, senderWallet.address, payerWallet);
  assert.equal(ethers.getBytes(payerData).length, 65);
  const r = payerData.slice(0, 66);
  const s = "0x" + payerData.slice(66, 130);
  const yParity = Number(BigInt("0x" + payerData.slice(130)));
  const recovered = ethers.recoverAddress(payerDigest(tx, senderWallet.address), {
    r,
    s,
    v: yParity + 27,
  });
  assert.equal(recovered, payerWallet.address);
});

test("sender and payer digests are domain-separated", () => {
  const tx = baseTx();
  assert.notEqual(senderDigest(tx), payerDigest(tx, senderWallet.address));
});

test("uint64 bounds enforced", () => {
  assert.throws(() => senderDigest(baseTx({ gasLimit: 1n << 64n })), /uint64/);
  assert.throws(() => senderDigest(baseTx({ nonce: -1n })), /uint64/);
});

test("priority fee above max fee rejected", () => {
  assert.throws(
    () => senderDigest(baseTx({ maxPriorityFeePerGas: 21_000_000_000n })),
    /exceeds/,
  );
});

test("zero payer rejected", () => {
  assert.throws(() => senderDigest(baseTx({ payer: ethers.ZeroAddress })), /non-zero/);
});

test("contract creation (empty to) encodes and decodes", async () => {
  const raw = await signSender(baseTx({ to: null, data: "0x6000" }), senderWallet);
  const decoded = decodeSignedTx(raw);
  assert.equal(decoded.to, null);
  assert.equal(decoded.sender, senderWallet.address);
});

test("access list round-trips", async () => {
  const raw = await signSender(
    baseTx({
      accessList: [
        {
          address: payerWallet.address,
          storageKeys: [ethers.zeroPadValue("0x01", 32)],
        },
      ],
    }),
    senderWallet,
  );
  const decoded = decodeSignedTx(raw);
  assert.equal(decoded.accessList[0].address, payerWallet.address);
  assert.equal(decoded.sender, senderWallet.address);
});

test("encodeSignedTx is deterministic for same signature", () => {
  const sig = senderWallet.signingKey.sign(senderDigest(baseTx()));
  assert.equal(encodeSignedTx(baseTx(), sig), encodeSignedTx(baseTx(), sig));
});
