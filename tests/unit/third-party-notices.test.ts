import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as ts from "typescript";
import { afterAll, describe, expect, it } from "vitest";
import * as thirdPartyNoticesModule from "../../scripts/third-party-notices.mjs";
import { inventoryKeys } from "../../scripts/third-party-notices.mjs";

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const SCRIPT_PATH = path.join(REPO_ROOT, "scripts", "third-party-notices.mjs");
const NOTICES_PATH = path.join(REPO_ROOT, "THIRD_PARTY_NOTICES.txt");
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "third-party-notices-test-"));

afterAll(() => {
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
});

function regenerate(name: string): string {
  const outputPath = path.join(TMP_DIR, `${name}.txt`);
  execFileSync(process.execPath, [SCRIPT_PATH, "--output", outputPath], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 50 * 1024 * 1024,
    timeout: 120_000,
  });
  return fs.readFileSync(outputPath, "utf8");
}

function inventory(text: string): string[] {
  return [...text.matchAll(/^NOTICES-PACKAGE: (.+)$/gm)].map((match) => match[1]!);
}

function counts(values: readonly string[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const value of values) {
    result.set(value, (result.get(value) ?? 0) + 1);
  }
  return result;
}

function differences(committed: readonly string[], fresh: readonly string[]): string[] {
  const expected = counts(committed);
  const actual = counts(fresh);
  const keys = new Set([...expected.keys(), ...actual.keys()]);
  const result: string[] = [];
  for (const key of [...keys].sort()) {
    const expectedCount = expected.get(key) ?? 0;
    const actualCount = actual.get(key) ?? 0;
    if (expectedCount !== actualCount) {
      result.push(`${key}: committed=${String(expectedCount)} fresh=${String(actualCount)}`);
    }
  }
  return result;
}

describe("THIRD_PARTY_NOTICES.txt", () => {
  it("lists exactly the install copies that enter a fresh bundle", () => {
    const committed = fs.readFileSync(NOTICES_PATH, "utf8");
    const fresh = regenerate("fresh");
    const diff = differences(inventory(committed), inventory(fresh));
    expect(diff, diff.join("\n")).toEqual([]);
    expect(inventory(committed).length).toBeGreaterThan(0);
  });

  it("regenerates byte-identical output", () => {
    expect(regenerate("first")).toBe(regenerate("second"));
  });

  it("keeps unresolved copies visible with a repository URL", () => {
    const text = fs.readFileSync(NOTICES_PATH, "utf8");
    const blocks = text.split(/^NOTICES-PACKAGE: /m).slice(1);
    const flagged = blocks.filter((block) => /^FLAGS: .*NEEDS MAINTAINER REVIEW/m.test(block));
    expect(flagged.length).toBeGreaterThan(0);
    for (const block of flagged) {
      expect(block).toMatch(/^REPOSITORY: (?!\(no repository URL declared\))/m);
      expect(block).toMatch(/^FLAGS: .*NEEDS MAINTAINER REVIEW/m);
    }
  });
});

describe("scripts/third-party-notices.mjs CLI and types (#814)", () => {
  function runCli(args: string[]) {
    return spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      maxBuffer: 50 * 1024 * 1024,
      timeout: 120_000,
    });
  }

  it.each(["--help", "-h"])("%s prints usage and exits 0 without writing files", (flag) => {
    const result = runCli([flag]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Usage:");
    expect(result.stdout).toContain("--output");
    expect(result.stdout).toContain("--stdout");
    expect(result.stdout).toContain("--help");
    expect(result.stderr).toBe("");
  });

  it("--stdout writes deterministic notices to standard output", () => {
    const committed = fs.readFileSync(NOTICES_PATH, "utf8");
    const result = runCli(["--stdout"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("THIRD-PARTY LICENSE NOTICES");
    expect(inventoryKeys(result.stdout)).toEqual(inventoryKeys(committed));
    expect(result.stderr).toBe("");
  });

  it("writes notices to a valid --output file path", () => {
    const outFile = path.join(TMP_DIR, "nested", "notices.txt");
    const result = runCli(["--output", outFile]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`Wrote ${outFile}`);
    expect(fs.existsSync(outFile)).toBe(true);
    const written = fs.readFileSync(outFile, "utf8");
    expect(written).toContain("THIRD-PARTY LICENSE NOTICES");
    expect(inventoryKeys(written).length).toBeGreaterThan(0);
  });

  it("--check exits 0 when notices are current and 1 when stale without rewriting", () => {
    const result = runCli(["--check"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Third-party notices are up to date");
    expect(result.stderr).toBe("");

    const stale = path.join(TMP_DIR, "stale-notices.txt");
    fs.writeFileSync(stale, "stale\n", "utf8");
    const staleResult = runCli(["--check", stale]);
    expect(staleResult.status).toBe(1);
    expect(staleResult.stderr).toContain("out of date");
    expect(fs.readFileSync(stale, "utf8")).toBe("stale\n");
  });

  it("rejects missing or empty --output values with exit code 2", () => {
    const missing = runCli(["--output"]);
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain("Missing file path for --output");
    expect(missing.stderr).toContain("--help");

    const empty = runCli(["--output", "   "]);
    expect(empty.status).toBe(2);
    expect(empty.stderr).toContain("Missing file path for --output");
    expect(empty.stderr).toContain("--help");
  });

  it("rejects a directory target for --output with exit code 2", () => {
    const dirTarget = path.join(TMP_DIR, "existing-dir");
    fs.mkdirSync(dirTarget, { recursive: true });
    const result = runCli(["--output", dirTarget]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("directory");
    expect(result.stderr).toContain("--help");
  });

  it("rejects unknown flags and unexpected positional arguments with exit code 2 without overwriting existing files", () => {
    const sentinelFile = path.join(TMP_DIR, "sentinel.txt");
    fs.writeFileSync(sentinelFile, "keep-me-intact\n", "utf8");

    const unknownFlag = runCli(["--output", sentinelFile, "--bogus"]);
    expect(unknownFlag.status).toBe(2);
    expect(unknownFlag.stderr).toContain("Unknown option: --bogus");
    expect(unknownFlag.stderr).toContain("--help");
    expect(fs.readFileSync(sentinelFile, "utf8")).toBe("keep-me-intact\n");

    const unexpectedArg = runCli(["--output", sentinelFile, "extra-arg"]);
    expect(unexpectedArg.status).toBe(2);
    expect(unexpectedArg.stderr).toContain("Unexpected argument: extra-arg");
    expect(unexpectedArg.stderr).toContain("--help");
    expect(fs.readFileSync(sentinelFile, "utf8")).toBe("keep-me-intact\n");
  });

  it("typechecks with // @ts-check and matches third-party-notices.d.mts", () => {
    const compilerOptions: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      allowJs: true,
      checkJs: false,
      strict: true,
      noUncheckedIndexedAccess: true,
      exactOptionalPropertyTypes: true,
      skipLibCheck: true,
      types: ["node"],
      noEmit: true,
    };
    const mjsPath = SCRIPT_PATH;
    const dmtsPath = path.join(REPO_ROOT, "scripts", "third-party-notices.d.mts");
    const jsProgram = ts.createProgram([mjsPath], compilerOptions);
    const jsDiags = ts
      .getPreEmitDiagnostics(jsProgram)
      .filter((d) => d.file?.fileName === mjsPath)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
    expect(jsDiags).toEqual([]);

    const dtsProgram = ts.createProgram([dmtsPath], compilerOptions);
    const dtsDiags = ts
      .getPreEmitDiagnostics(dtsProgram)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
    expect(dtsDiags).toEqual([]);

    const jsChecker = jsProgram.getTypeChecker();
    const dtsChecker = dtsProgram.getTypeChecker();
    const jsSource = jsProgram.getSourceFile(mjsPath)!;
    const dtsSource = dtsProgram.getSourceFile(dmtsPath)!;
    const jsExports = jsChecker
      .getExportsOfModule(jsChecker.getSymbolAtLocation(jsSource)!)
      .filter((s) => (s.flags & ts.SymbolFlags.Value) !== 0)
      .map((s) => s.name)
      .sort();
    const dtsExports = dtsChecker
      .getExportsOfModule(dtsChecker.getSymbolAtLocation(dtsSource)!)
      .filter((s) => (s.flags & ts.SymbolFlags.Value) !== 0)
      .map((s) => s.name)
      .sort();
    const runtimeExports = Object.keys(thirdPartyNoticesModule).sort();

    expect(jsExports).toEqual(runtimeExports);
    expect(dtsExports).toEqual(runtimeExports);
  });
});
