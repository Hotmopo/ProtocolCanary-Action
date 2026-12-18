import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

/**
 * #802: the release job runs the same quality gates as pull-request CI,
 * all before anything is stamped, tagged, attested or published.
 */
const WORKFLOWS = path.join(__dirname, "..", "..", ".github", "workflows");

interface Step {
  name?: string;
  run?: string;
  uses?: string;
}
type Workflow = { jobs: Record<string, { steps?: Step[]; "timeout-minutes"?: number }> };

const release = parse(fs.readFileSync(path.join(WORKFLOWS, "release.yml"), "utf8")) as Workflow;
const ci = parse(fs.readFileSync(path.join(WORKFLOWS, "ci.yml"), "utf8")) as Workflow;
const steps = release.jobs.release?.steps ?? [];
const runIndex = (command: string): number => steps.findIndex((step) => step.run?.trim() === command);

const REQUIRED = [
  "npm run audit",
  "npm run check:licenses",
  "npm run check:root",
  "npm run typecheck",
  "npm run lint",
  "npm run test:coverage",
  "npm run build",
];

describe("release quality gates (#802)", () => {
  it("runs every required gate exactly once, after npm ci", () => {
    const install = runIndex("npm ci");
    expect(install).toBeGreaterThanOrEqual(0);
    for (const command of REQUIRED) {
      expect(steps.filter((step) => step.run?.trim() === command), command).toHaveLength(1);
      expect(runIndex(command), `${command} must follow npm ci`).toBeGreaterThan(install);
    }
  });

  it("replaces the plain npm test with the coverage run, so the suite is not run twice", () => {
    expect(runIndex("npm test")).toBe(-1);
  });

  it("finishes every gate before anything is stamped, attested or published", () => {
    const lastGate = Math.max(...REQUIRED.map(runIndex));
    const firstPublishing = steps.findIndex(
      (step) =>
        /Stamp the reusable workflow|Attest build provenance|Create GitHub Release|Move floating major tag/.test(
          step.name ?? "",
        ),
    );
    expect(firstPublishing).toBeGreaterThan(0);
    expect(lastGate).toBeLessThan(firstPublishing);
  });

  it("runs every npm gate pull-request CI runs, and each is a real package.json script", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(WORKFLOWS, "..", "..", "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    for (const command of REQUIRED) {
      expect(pkg.scripts, command).toHaveProperty(command.replace(/^npm run /, ""));
    }
    const ciGates = new Set(
      Object.values(ci.jobs)
        .flatMap((job) => job.steps ?? [])
        .flatMap((step) => [...(step.run ?? "").matchAll(/npm run ([\w:]+)/g)].map((m) => `npm run ${m[1]}`)),
    );
    expect(ciGates.size).toBeGreaterThan(0);
    for (const gate of ciGates) {
      expect(REQUIRED, `release.yml does not run ${gate}, which ci.yml runs`).toContain(gate);
    }
  });

  it("gives the release job at least as long as CI's test job", () => {
    const ciTest = Math.max(...Object.values(ci.jobs).map((job) => job["timeout-minutes"] ?? 0));
    expect(release.jobs.release?.["timeout-minutes"]).toBeGreaterThanOrEqual(ciTest);
  });
});
