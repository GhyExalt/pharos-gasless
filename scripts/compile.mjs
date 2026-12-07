import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import solc from "solc";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = ["contracts/ISponsor.sol", "contracts/QuotaPolicySponsor.sol"];
const input = {
  language: "Solidity",
  sources: Object.fromEntries(
    files.map((f) => [f, { content: readFileSync(join(root, f), "utf8") }]),
  ),
  settings: {
    optimizer: { enabled: true, runs: 200 },
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"] } },
  },
};
const output = JSON.parse(solc.compile(JSON.stringify(input)));
const errors = (output.errors ?? []).filter((e) => e.severity === "error");
for (const e of output.errors ?? []) console.error(e.formattedMessage);
if (errors.length) process.exit(1);
mkdirSync(join(root, "build"), { recursive: true });
for (const [file, contracts] of Object.entries(output.contracts)) {
  for (const [name, artifact] of Object.entries(contracts)) {
    writeFileSync(join(root, "build", `${name}.json`), JSON.stringify({ file, ...artifact }, null, 2));
    console.log(name, "bytecode bytes", artifact.evm.bytecode.object.length / 2);
  }
}
