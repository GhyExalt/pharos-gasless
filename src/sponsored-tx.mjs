import { ethers } from "ethers";

export const TX_TYPE = 0x53;
export const ATLANTIC_CHAIN_ID = 688689n;
export const SPONSOR_REGISTRY = "0x6971878d08a820dcd2ac83a879752788ade4f6c5";
export const WILL_PAY_SELECTOR = "0x1e0cf379";

const UINT64_MAX = (1n << 64n) - 1n;

function uint64(name, value) {
  const v = BigInt(value);
  if (v < 0n || v > UINT64_MAX) throw new RangeError(`${name} must fit uint64`);
  return v;
}

function big(value) {
  return value === "0x" || value === "" ? 0n : BigInt(value);
}

function scalar(value) {
  const v = BigInt(value);
  return v === 0n ? "0x" : ethers.toBeHex(v);
}

function addressOrEmpty(value) {
  if (value === null || value === undefined || value === "0x") return "0x";
  return ethers.getAddress(value);
}

function normalizeAccessList(accessList = []) {
  return accessList.map((entry) => [
    ethers.getAddress(entry.address),
    [...(entry.storageKeys ?? [])],
  ]);
}

export function normalizeTx(tx) {
  const payer = ethers.getAddress(tx.payer);
  if (payer === ethers.ZeroAddress) throw new Error("payer must be non-zero");
  const maxFeePerGas = uint64("maxFeePerGas", tx.maxFeePerGas);
  const maxPriorityFeePerGas = uint64("maxPriorityFeePerGas", tx.maxPriorityFeePerGas ?? 0);
  if (maxPriorityFeePerGas > maxFeePerGas) {
    throw new Error("maxPriorityFeePerGas exceeds maxFeePerGas");
  }
  return {
    chainId: uint64("chainId", tx.chainId),
    nonce: uint64("nonce", tx.nonce),
    maxPriorityFeePerGas,
    maxFeePerGas,
    gasLimit: uint64("gasLimit", tx.gasLimit),
    to: addressOrEmpty(tx.to),
    value: BigInt(tx.value ?? 0),
    data: tx.data ?? "0x",
    accessList: normalizeAccessList(tx.accessList),
    payer,
    payerData: tx.payerData ?? "0x",
  };
}

function unsignedFields(tx) {
  const t = normalizeTx(tx);
  return [
    scalar(t.chainId),
    scalar(t.nonce),
    scalar(t.maxPriorityFeePerGas),
    scalar(t.maxFeePerGas),
    scalar(t.gasLimit),
    t.to,
    scalar(t.value),
    t.data,
    t.accessList,
    t.payer,
    t.payerData,
  ];
}

export function senderDigest(tx) {
  return ethers.keccak256(ethers.concat(["0x53", ethers.encodeRlp(unsignedFields(tx))]));
}

export function payerDigest(tx, sender) {
  const t = normalizeTx(tx);
  const fields = [
    scalar(t.chainId),
    ethers.getAddress(sender),
    scalar(t.nonce),
    scalar(t.maxPriorityFeePerGas),
    scalar(t.maxFeePerGas),
    scalar(t.gasLimit),
  ];
  return ethers.keccak256(ethers.concat(["0x5300", ethers.encodeRlp(fields)]));
}

function splitSignature(signature) {
  const sig = ethers.Signature.from(signature);
  return { yParity: sig.yParity, r: sig.r, s: sig.s };
}

/** Sign as sender. The wallet key never leaves the caller's process. */
export async function signSender(tx, wallet) {
  const digest = senderDigest(tx);
  const signature = wallet.signingKey.sign(digest);
  return encodeSignedTx(tx, signature);
}

export function encodeSignedTx(tx, signature) {
  const { yParity, r, s } = splitSignature(signature);
  const fields = [...unsignedFields(tx), scalar(yParity), scalar(BigInt(r)), scalar(BigInt(s))];
  return ethers.concat(["0x53", ethers.encodeRlp(fields)]);
}

/** EOA payer authorization: payerData = r || s || yParity (65 bytes). */
export function signEoaPayer(tx, sender, wallet) {
  const sig = wallet.signingKey.sign(payerDigest(tx, sender));
  return ethers.concat([sig.r, sig.s, ethers.toBeHex(sig.yParity, 1)]);
}

export function decodeSignedTx(raw) {
  const bytes = ethers.getBytes(raw);
  if (bytes[0] !== TX_TYPE) throw new Error("not a type-0x53 transaction");
  const fields = ethers.decodeRlp(ethers.hexlify(bytes.slice(1)));
  if (!Array.isArray(fields) || fields.length !== 14) {
    throw new Error(`expected 14 fields, got ${fields.length}`);
  }
  const [
    chainId,
    nonce,
    maxPriorityFeePerGas,
    maxFeePerGas,
    gasLimit,
    to,
    value,
    data,
    accessList,
    payer,
    payerData,
    yParity,
    r,
    s,
  ] = fields;
  const tx = {
    chainId: big(chainId),
    nonce: big(nonce),
    maxPriorityFeePerGas: big(maxPriorityFeePerGas),
    maxFeePerGas: big(maxFeePerGas),
    gasLimit: big(gasLimit),
    to: to === "0x" ? null : ethers.getAddress(to),
    value: big(value),
    data,
    accessList: accessList.map(([address, storageKeys]) => ({
      address: ethers.getAddress(address),
      storageKeys,
    })),
    payer: ethers.getAddress(payer),
    payerData,
  };
  const signature = {
    yParity: Number(big(yParity)),
    r: ethers.zeroPadValue(r, 32),
    s: ethers.zeroPadValue(s, 32),
  };
  const sender = ethers.recoverAddress(senderDigest(tx), {
    ...signature,
    v: signature.yParity + 27,
  });
  return { ...tx, ...signature, sender, hash: ethers.keccak256(raw) };
}

export const paymentContextAbi = [
  "function willPay((uint256 chainId,address sender,uint64 nonce,uint64 gasLimit,uint256 maxFeePerGas,uint256 maxPriorityFeePerGas,(address to,uint256 value,bytes data)[] calls,bytes payerData) ctx) returns (bool)",
];

export function paymentContext(tx, sender) {
  const t = normalizeTx(tx);
  return [
    t.chainId,
    ethers.getAddress(sender),
    t.nonce,
    t.gasLimit,
    t.maxFeePerGas,
    t.maxPriorityFeePerGas,
    [[t.to === "0x" ? ethers.ZeroAddress : t.to, t.value, t.data]],
    t.payerData,
  ];
}

export function encodeWillPay(tx, sender) {
  return new ethers.Interface(paymentContextAbi).encodeFunctionData("willPay", [
    paymentContext(tx, sender),
  ]);
}
