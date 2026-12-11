import { build } from "esbuild";
import { mkdir, copyFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";

execFileSync(process.platform === "win32" ? "python" : "python3",
  ["-B", "scripts/migrations.py"], {stdio:"inherit"});
await mkdir("dist/server", {recursive:true});
await build({
  entryPoints:["src/worker.mjs"], bundle:true, outfile:"dist/server/index.js",
  format:"esm", target:"es2022", platform:"browser", loader:{".css":"text"}, sourcemap:false,
});
try {
  await mkdir("dist/.openai", {recursive:true});
  await copyFile(".openai/hosting.json","dist/.openai/hosting.json");
} catch (err) {
  if (err.code !== "ENOENT") throw err;
}
