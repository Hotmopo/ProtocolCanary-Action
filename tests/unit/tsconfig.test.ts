import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import { BUILD_OPTIONS } from "../../scripts/build-options.mjs";

/**
 * #800: tsc only typechecks (`--noEmit`); esbuild produces dist/index.js.
 * TypeScript must therefore resolve imports the way the bundler does, while
 * keeping the package's CommonJS module semantics, and without the
 * deprecated Node10 resolution or a deprecation suppression.
 */
const ROOT = path.join(__dirname, "..", "..");
const tsconfig = JSON.parse(fs.readFileSync(path.join(ROOT, "tsconfig.json"), "utf8")) as {
  compilerOptions: Record<string, unknown>;
};
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as { type?: string };

describe("tsconfig module settings (#800)", () => {
  const options = tsconfig.compilerOptions;

  it("does not use the deprecated Node10 resolution or suppress deprecations", () => {
    expect(String(options.moduleResolution).toLowerCase()).not.toMatch(/^(node|node10)$/);
    expect(options).not.toHaveProperty("ignoreDeprecations");
  });

  it("resolves like the esbuild bundler that builds dist/", () => {
    expect(options.moduleResolution).toBe("Bundler");
    expect(BUILD_OPTIONS.bundle).toBe(true);
  });

  it("keeps CommonJS module semantics matching package.json and the bundle format", () => {
    expect(options.module).toBe("CommonJS");
    expect(pkg.type).toBe("commonjs");
    expect(BUILD_OPTIONS.format).toBe("cjs");
  });
});
