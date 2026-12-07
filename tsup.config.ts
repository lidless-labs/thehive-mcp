import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/mcp-bin.ts", "src/cli.ts"],
  format: ["esm"],
  target: "node20",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  dts: true,
  // Bundle the pinned Git dependency so consumers never need its prepare script.
  noExternal: ["@lidless-labs/effect-operator-kit"],
  banner: {
    js: "#!/usr/bin/env node",
  },
});
