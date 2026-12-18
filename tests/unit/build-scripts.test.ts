import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BUILD_OPTIONS } from "../../scripts/build-options.mjs";
import { BuildError, readSizeBudget, runBuild, validateBuildMetafile } from "../../scripts/build.mjs";

const REPO_ROOT = path.resolve(__dirname, "../..");
const SCRIPT = path.join(REPO_ROOT, "scripts", "build.mjs");

const tempDirs: string[] = [];

function makeProject(options: { guard?: unknown; guardText?: string; guardMissing?: boolean } = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "build-scripts-test-"));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.mkdirSync(path.join(dir, "dist"), { recursive: true });
  fs.mkdirSync(path.join(dir, "tests", "fixtures"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "main.ts"), "export const answer = 42;\nconsole.log(answer);\n");
  fs.copyFileSync(SCRIPT, path.join(dir, "scripts", "build.mjs"));
  fs.copyFileSync(path.join(REPO_ROOT, "scripts", "build-options.mjs"), path.join(dir, "scripts", "build-options.mjs"));
  fs.copyFileSync(path.join(REPO_ROOT, "scripts", "is-direct-execution.mjs"), path.join(dir, "scripts", "is-direct-execution.mjs"));
  if (!options.guardMissing) {
    const guardPath = path.join(dir, "tests", "fixtures", "bundle-guard.json");
    const text = options.guardText ?? JSON.stringify(options.guard ?? { sizeBudgetBytes: 10_000_000 });
    fs.writeFileSync(guardPath, text);
  }
  const link = path.join(dir, "node_modules");
  fs.symlinkSync(path.join(REPO_ROOT, "node_modules"), link, process.platform === "win32" ? "junction" : "dir");
  return dir;
}

const testBuildOptions = {
  ...BUILD_OPTIONS,
  sourcemap: false,
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("BUILD_OPTIONS", () => {
  it("pins the Action bundle target, platform, format, and bundling", () => {
    expect(BUILD_OPTIONS.entryPoints).toEqual(["src/main.ts"]);
    expect(BUILD_OPTIONS.outfile).toBe("dist/index.js");
    expect(BUILD_OPTIONS.bundle).toBe(true);
    expect(BUILD_OPTIONS.platform).toBe("node");
    expect(BUILD_OPTIONS.target).toBe("node24");
    expect(BUILD_OPTIONS.format).toBe("cjs");
  });
});

describe("build runner", () => {
  it("importing the module alone does not run the build", async () => {
    const dir = makeProject();
    const outfile = path.join(dir, "dist", "index.js");
    await import("../../scripts/build.mjs");
    expect(fs.existsSync(outfile)).toBe(false);
  });

  it("succeeds when the bundle is within the size budget", async () => {
    const dir = makeProject({ guard: { sizeBudgetBytes: 10_000_000 } });
    const result = await runBuild({
      cwd: dir,
      buildOptions: testBuildOptions,
      guardPath: path.join(dir, "tests", "fixtures", "bundle-guard.json"),
      log: { log: () => {}, error: () => {} },
    });
    expect(fs.existsSync(result.bundlePath)).toBe(true);
    expect(result.bundleBytes).toBeGreaterThan(0);
    expect(result.bundleBytes).toBeLessThanOrEqual(result.budgetBytes);
  });

  it("fails when the bundle exceeds the budget", async () => {
    const dir = makeProject({ guard: { sizeBudgetBytes: 1 } });
    await expect(
      runBuild({
        cwd: dir,
        buildOptions: testBuildOptions,
        guardPath: path.join(dir, "tests", "fixtures", "bundle-guard.json"),
        log: { log: () => {}, error: () => {} },
      }),
    ).rejects.toThrow(/budget exceeded/i);
  });

  it("fails clearly when bundle-guard.json is missing", async () => {
    const dir = makeProject({ guardMissing: true });
    await expect(
      runBuild({
        cwd: dir,
        buildOptions: testBuildOptions,
        guardPath: path.join(dir, "tests", "fixtures", "bundle-guard.json"),
        log: { log: () => {}, error: () => {} },
      }),
    ).rejects.toThrow(BuildError);
    await expect(
      runBuild({
        cwd: dir,
        buildOptions: testBuildOptions,
        guardPath: path.join(dir, "tests", "fixtures", "bundle-guard.json"),
        log: { log: () => {}, error: () => {} },
      }),
    ).rejects.toThrow(/bundle-guard\.json not found/i);
  });

  it.each([
    ["missing", {}],
    ["zero", { sizeBudgetBytes: 0 }],
    ["negative", { sizeBudgetBytes: -10 }],
    ["non-numeric string", { sizeBudgetBytes: "1000" }],
    ["null", { sizeBudgetBytes: null }],
  ])("rejects an invalid sizeBudgetBytes value (%s)", (_name, guard) => {
    const dir = makeProject({ guard });
    expect(() => readSizeBudget(path.join(dir, "tests", "fixtures", "bundle-guard.json"))).toThrow(
      /sizeBudgetBytes must be a positive finite number/,
    );
  });

  it("rejects a non-finite sizeBudgetBytes value", () => {
    const dir = makeProject({ guardText: '{"sizeBudgetBytes": Infinity}' });
    expect(() => readSizeBudget(path.join(dir, "tests", "fixtures", "bundle-guard.json"))).toThrow(
      /invalid bundle-guard\.json/,
    );
  });

  it("rejects invalid JSON in bundle-guard.json", () => {
    const dir = makeProject({ guardText: "{ not json" });
    expect(() => readSizeBudget(path.join(dir, "tests", "fixtures", "bundle-guard.json"))).toThrow(
      /invalid bundle-guard\.json/,
    );
  });

  it("direct CLI execution runs the build and exits 0 within budget", () => {
    const dir = makeProject({ guard: { sizeBudgetBytes: 10_000_000 } });
    const result = spawnSync(process.execPath, [path.join(dir, "scripts", "build.mjs")], {
      cwd: dir,
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    expect(fs.existsSync(path.join(dir, "dist", "index.js"))).toBe(true);
    expect(result.stdout).toContain("Built dist/index.js");
  });

  it("direct CLI execution exits non-zero when the guard file is missing", () => {
    const dir = makeProject({ guardMissing: true });
    const result = spawnSync(process.execPath, [path.join(dir, "scripts", "build.mjs")], {
      cwd: dir,
      encoding: "utf8",
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("bundle-guard.json not found");
  });

  it("direct CLI execution exits non-zero when over budget", () => {
    const dir = makeProject({ guard: { sizeBudgetBytes: 1 } });
    const result = spawnSync(process.execPath, [path.join(dir, "scripts", "build.mjs")], {
      cwd: dir,
      encoding: "utf8",
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("budget exceeded");
  });
});

describe("esbuild metafile validation (#807)", () => {
  const options = { entryPoints: ["src/main.ts"], outfile: "dist/index.js", sourcemap: true };

  function projectWithBundle(contents = "module.exports = 1;\n"): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "build-metafile-test-"));
    tempDirs.push(dir);
    fs.mkdirSync(path.join(dir, "dist"));
    fs.writeFileSync(path.join(dir, "dist", "index.js"), contents);
    return dir;
  }

  function metafile(outputs: Record<string, { entryPoint?: string }>) {
    return { inputs: {}, outputs };
  }

  const valid = {
    "dist/index.js.LEGAL.txt": {},
    "dist/index.js.map": {},
    "dist/index.js": { entryPoint: "src/main.ts" },
  };

  it("accepts the metafile shape the real build produces, in any key order", () => {
    const dir = projectWithBundle();
    expect(validateBuildMetafile(metafile(valid), options, dir)).toEqual({
      outfile: "dist/index.js",
      entryPoint: "src/main.ts",
      outputs: ["dist/index.js", "dist/index.js.LEGAL.txt", "dist/index.js.map"],
    });
    const reversed = Object.fromEntries(Object.entries(valid).reverse());
    expect(() => validateBuildMetafile(metafile(reversed), options, dir)).not.toThrow();
  });

  it.each([
    ["no metafile", undefined, /no metafile/],
    ["no outputs map", { inputs: {} }, /no "outputs" map/],
    ["a missing outfile", metafile({ "dist/index.js.map": {} }), /exactly one JavaScript output "dist\/index\.js", got \[\]/],
    ["an extra JavaScript chunk", metafile({ ...valid, "dist/chunk-abc.js": {} }), /exactly one JavaScript output/],
    ["an unrelated non-JS output", metafile({ ...valid, "dist/other.txt": {} }), /unexpected output file\(s\) \["dist\/other\.txt"\]/],
    ["a missing source map", metafile({ "dist/index.js": { entryPoint: "src/main.ts" } }), /lists no "dist\/index\.js\.map"/],
    ["the wrong entry point", metafile({ ...valid, "dist/index.js": { entryPoint: "src/other.ts" } }), /built from "src\/other\.ts", expected entry point "src\/main\.ts"/],
    ["no entry point", metafile({ ...valid, "dist/index.js": {} }), /built from undefined/],
  ])("fails with an actionable BuildError for %s", (_label, meta, pattern) => {
    const dir = projectWithBundle();
    expect(() => validateBuildMetafile(meta, options, dir)).toThrow(BuildError);
    expect(() => validateBuildMetafile(meta, options, dir)).toThrow(pattern);
  });

  it("fails when the metafile lists the bundle but it is missing or empty on disk", () => {
    const missing = fs.mkdtempSync(path.join(os.tmpdir(), "build-metafile-test-"));
    tempDirs.push(missing);
    expect(() => validateBuildMetafile(metafile(valid), options, missing)).toThrow(/is missing/);
    const empty = projectWithBundle("");
    expect(() => validateBuildMetafile(metafile(valid), options, empty)).toThrow(/is empty or not a regular file/);
  });

  it("rejects build options that do not name exactly one entry point and an outfile", () => {
    const dir = projectWithBundle();
    expect(() => validateBuildMetafile(metafile(valid), { ...options, entryPoints: ["a.ts", "b.ts"] }, dir)).toThrow(
      /exactly one string entry point/,
    );
    expect(() => validateBuildMetafile(metafile(valid), { ...options, outfile: "" }, dir)).toThrow(/non-empty "outfile"/);
  });

  it("runBuild asks esbuild for a metafile and fails before the size check when it is wrong", async () => {
    const dir = makeProject({ guard: { sizeBudgetBytes: 10_000_000 } });
    const calls: Record<string, unknown>[] = [];
    const log = { log: vi.fn(), error: vi.fn() };
    await expect(
      runBuild({
        cwd: dir,
        buildOptions: testBuildOptions,
        guardPath: path.join(dir, "tests", "fixtures", "bundle-guard.json"),
        log,
        esbuild: async (opts) => {
          calls.push(opts);
          return { metafile: metafile({ "dist/wrong.js": { entryPoint: "src/main.ts" } }) };
        },
      }),
    ).rejects.toThrow(/exactly one JavaScript output "dist\/index\.js"/);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ metafile: true, absWorkingDir: dir });
    expect(log.log).not.toHaveBeenCalled();
  });

  it("a real build passes the metafile checks end to end", async () => {
    const dir = makeProject({ guard: { sizeBudgetBytes: 10_000_000 } });
    const result = await runBuild({
      cwd: dir,
      buildOptions: { ...BUILD_OPTIONS },
      guardPath: path.join(dir, "tests", "fixtures", "bundle-guard.json"),
      log: { log: () => {}, error: () => {} },
    });
    expect(result.bundleBytes).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(dir, "dist", "index.js.map"))).toBe(true);
  });
});
