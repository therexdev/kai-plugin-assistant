"use strict";
// Author/CI check: download only the reviewed engine, never multi-GB weights.
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { createAssets } = require("../plugin/service/local-image-assets");
const { probeEngine } = require("../plugin/service/local-image-process");
const pins = require("../plugin/service/local-image-catalog.json");
async function main() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "kai-image-engine-smoke-")));
  try {
    const api = { plugin: { dataDir: root }, settings: { get: (_key, value) => value }, network: { status: () => ({ privacyMode: "local-first" }) } };
    const catalog = { ...pins, models: [{ ...pins.models[0], components: [] }] }, assets = createAssets(api, { catalog }), status = assets.summary();
    if (!status.supported) { console.log(JSON.stringify({ skipped: true, reason: status.unavailable, platform: process.platform, arch: process.arch })); return; }
    for (const backend of status.backends) {
      await assets.setup(catalog.models[0].id, backend.id, AbortSignal.timeout(180000), () => {}, probeEngine);
      console.log(JSON.stringify({ passed: true, platform: process.platform, arch: process.arch, backend: backend.id, version: pins.version, check: "Pinned binary loads, exposes required CLI flags and detects its CPU backend; no image weights or GPU render tested" }));
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
