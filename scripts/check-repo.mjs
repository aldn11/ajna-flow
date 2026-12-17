import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");

function fail(message) {
  console.error(`check-repo failed: ${message}`);
  process.exit(1);
}

// 1. Verify version parity across package.json, src-tauri/Cargo.toml, and src-tauri/tauri.conf.json
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const tauriConf = JSON.parse(readFileSync(resolve(root, "src-tauri/tauri.conf.json"), "utf8"));
const cargoToml = readFileSync(resolve(root, "src-tauri/Cargo.toml"), "utf8");
const cargoVersionMatch = cargoToml.match(/^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m);

if (!cargoVersionMatch) {
  fail("could not parse [package].version from src-tauri/Cargo.toml");
}

const versions = {
  "package.json": pkg.version,
  "src-tauri/Cargo.toml": cargoVersionMatch[1],
  "src-tauri/tauri.conf.json": tauriConf.version,
};

const uniqueVersions = new Set(Object.values(versions));
if (uniqueVersions.size !== 1) {
  fail(`manifest version mismatch: ${JSON.stringify(versions)}`);
}

// 2. Ensure internal docs are never tracked or staged in Git
const INTERNAL_PATTERNS = [
  /^GLOSSARY\.md$/,
  /^GLOSSARY-MAP\.md$/,
  /^AGENTS\.md$/,
  /^CLAUDE\.md$/,
  /^docs\//,
];

function listGitPaths(args) {
  const out = execFileSync("git", args, { cwd: root, encoding: "utf8" });
  return out
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

const tracked = listGitPaths(["ls-files"]);
const staged = listGitPaths(["diff", "--cached", "--name-only"]);
const checked = new Set([...tracked, ...staged]);

const forbidden = [...checked].filter((filePath) =>
  INTERNAL_PATTERNS.some((pattern) => pattern.test(filePath)),
);

if (forbidden.length > 0) {
  fail(`internal documentation must never be tracked or staged: ${forbidden.join(", ")}`);
}

console.log(`check-repo passed (version=${pkg.version}, internal docs excluded).`);
