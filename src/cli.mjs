#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { ethers } from "ethers";
import {
  ATLANTIC_CHAIN_ID,
  SPONSOR_REGISTRY,
  decodeSignedTx,
  encodeWillPay,
} from "./sponsored-tx.mjs";

const RPC = process.env.PHAROS_RPC ?? "https://atlantic.dplabs-internal.com";
const PROXY = process.env.HTTPS_PROXY ?? process.env.https_proxy;

function rpc(method, params) {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
  const args = ["-sS", "--max-time", "30"];
  if (PROXY) args.push("-x", PROXY);
  args.push("-H", "content-type: application/json", "--data-binary", body, RPC);
  const out = execFileSync("curl", args, { encoding: "utf8" });
  const json = JSON.parse(out);
  if (json.error) throw new Error(`${method}: ${JSON.stringify(json.error)}`);
  return json.result;
}

const registryAbi = [
  "function lockedBalanceOf(address payer) view returns (uint256)",
  "function maxGasPriceOf(address payer) view returns (uint256)",
  "function withdrawalOf(address payer) view returns (uint256 amount, uint256 unlockTime)",
];
const registry = new ethers.Interface(registryAbi);

function call(to, data, from) {
  return rpc("eth_call", [{ ...(from ? { from } : {}), to, data }, "latest"]);
}

function preflight(payer) {
  const locked = BigInt(
    call(SPONSOR_REGISTRY, registry.encodeFunctionData("lockedBalanceOf", [payer])),
  );
  const maxGasPrice = BigInt(
    call(SPONSOR_REGISTRY, registry.encodeFunctionData("maxGasPriceOf", [payer])),
  );
  const withdrawal = registry.decodeFunctionResult(
    "withdrawalOf",
    call(SPONSOR_REGISTRY, registry.encodeFunctionData("withdrawalOf", [payer])),
  );
  const code = rpc("eth_getCode", [payer, "latest"]);
  return {
    payer,
    payerKind: code === "0x" ? "EOA (ECDSA payerData)" : "contract (willPay)",
    lockedBalanceWei: locked.toString(),
    lockedBalancePHRS: ethers.formatEther(locked),
    maxGasPriceWei: maxGasPrice.toString(),
    pendingWithdrawalWei: withdrawal[0].toString(),
    withdrawalUnlockTime: withdrawal[1].toString(),
  };
}

function usage() {
  console.log(`Usage:
  node src/cli.mjs preflight <payerAddress>
  node src/cli.mjs inspect <txHash>
  node src/cli.mjs simulate-willpay <payerContract> <sender> <target> [gasLimit] [maxFeeGwei]

Environment: PHAROS_RPC, HTTPS_PROXY. This CLI never broadcasts.`);
}

const [command, ...args] = process.argv.slice(2);
try {
  if (command === "preflight") {
    console.log(JSON.stringify(preflight(ethers.getAddress(args[0])), null, 2));
  } else if (command === "inspect") {
    const tx = rpc("eth_getTransactionByHash", [args[0]]);
    const receipt = rpc("eth_getTransactionReceipt", [args[0]]);
    console.log(JSON.stringify({ tx, receipt }, null, 2));
  } else if (command === "simulate-willpay") {
    const [payer, sender, target, gasLimit = "200000", maxFeeGwei = "20"] = args;
    const tx = {
      chainId: ATLANTIC_CHAIN_ID,
      nonce: 0,
      maxPriorityFeePerGas: 0,
      maxFeePerGas: ethers.parseUnits(maxFeeGwei, "gwei"),
      gasLimit: BigInt(gasLimit),
      to: target,
      value: 0,
      data: "0x",
      payer,
      payerData: "0x",
    };
    const result = call(payer, encodeWillPay(tx, sender), sender);
    console.log(JSON.stringify({ payer, sender, target, willPay: BigInt(result) === 1n }, null, 2));
  } else if (command === "decode") {
    const decoded = decodeSignedTx(args[0]);
    console.log(
      JSON.stringify(decoded, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2),
    );
  } else {
    usage();
    process.exitCode = command ? 2 : 0;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
