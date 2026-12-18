import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

/**
 * #801: Node 20 is no longer supported. The package engine range, the CI
 * matrix, the contributor docs and the Action runtime must all agree.
 */
const ROOT = path.join(__dirname, "..", "..");
const read = (file: string): string => fs.readFileSync(path.join(ROOT, file), "utf8");

const ENGINE_RANGE = "^22.12.0 || ^24.0.0 || >=26.0.0";

const pkg = JSON.parse(read("package.json")) as { engines?: { node?: string } };
const lock = JSON.parse(read("package-lock.json")) as { packages: Record<string, { engines?: { node?: string } }> };
const ci = parse(read(".github/workflows/ci.yml")) as {
  jobs: Record<string, { strategy?: { matrix?: { "node-version"?: unknown[] } } }>;
};
const action = parse(read("action.yml")) as { runs?: { using?: string } };

/** Lowest major a range admits, read from its first comparator. */
function lowestMajor(range: string): number {
  const match = /(\d+)\./.exec(range);
  if (!match) throw new Error(`no version in range ${range}`);
  return Number(match[1]);
}

describe("Node support policy (#801)", () => {
  it("declares Node 22.12+ / 24 as the supported engine range, in package.json and the lockfile", () => {
    expect(pkg.engines?.node).toBe(ENGINE_RANGE);
    expect(lock.packages[""]?.engines?.node).toBe(ENGINE_RANGE);
    expect(lowestMajor(ENGINE_RANGE)).toBe(22);
  });

  it("tests exactly the supported majors in CI, and no longer Node 20", () => {
    const matrices = Object.values(ci.jobs)
      .map((job) => job.strategy?.matrix?.["node-version"])
      .filter((versions): versions is unknown[] => Array.isArray(versions));
    expect(matrices.length).toBeGreaterThan(0);
    for (const versions of matrices) {
      expect(versions).toEqual([22, 24]);
      expect(versions).not.toContain(20);
    }
  });

  it("keeps the Action runtime on Node 24 (out of scope for #801)", () => {
    expect(action.runs?.using).toBe("node24");
  });

  it("documents the new minimum in CONTRIBUTING.md without the old Node 20 floor", () => {
    const contributing = read("CONTRIBUTING.md");
    expect(contributing).toContain(ENGINE_RANGE);
    expect(contributing).toContain("Node 20 is no longer supported");
    expect(contributing).not.toContain("engines.node >= 20");
    expect(contributing).not.toContain("Node 20 or later");
  });
});
