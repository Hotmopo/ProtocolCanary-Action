export const BUILD_OPTIONS = {
  entryPoints: ["src/main.ts"],
  outfile: "dist/index.js",
  bundle: true,
  platform: "node",
  // Match the Action runtime (action.yml: node24) and supported engines/CI matrix.
  target: "node24",
  format: "cjs",
  minify: true,
  sourcemap: true,
  legalComments: "linked",
  preserveSymlinks: true,
};
