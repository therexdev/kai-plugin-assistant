"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), crypto = require("node:crypto");
const { createAssets, directory } = require("../plugin/service/local-image-assets"), { crc32 } = require("../plugin/service/local-image-png");
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
function zip(name, bytes) {
  const n = Buffer.from(name), local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22), crc = crc32(bytes);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14); local.writeUInt32LE(bytes.length, 18); local.writeUInt32LE(bytes.length, 22); local.writeUInt16LE(n.length, 26);
  central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt32LE(crc, 16); central.writeUInt32LE(bytes.length, 20); central.writeUInt32LE(bytes.length, 24); central.writeUInt16LE(n.length, 28);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(central.length + n.length, 12); end.writeUInt32LE(local.length + n.length + bytes.length, 16);
  return Buffer.concat([local, n, bytes, central, n, end]);
}
function fixture(t) {
  const dataDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "kai-local-assets-"))); t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const binary = Buffer.from("test-only-engine"), archive = zip("sd-cli", binary), weights = Buffer.from("test weights"), requests = [];
  const component = { role: "diffusion", filename: "fixture.gguf", url: "https://huggingface.co/test/resolve/pin/fixture.gguf", sizeBytes: weights.length, sha256: hash(weights) };
  const build = { label: "Test CPU", url: "https://github.com/test/releases/download/pin/fixture.zip", sizeBytes: archive.length, sha256: hash(archive), binPath: "sd-cli", files: { "sd-cli": { sizeBytes: binary.length, sha256: hash(binary) } } };
  const catalog = { engine: "fixture", version: "fixture-pin", models: [{ id: "test", label: "Test", components: [component] }], builds: { "linux-x64-cpu": build } };
  let privacy = "local-first", redirect = null, corrupt = false;
  const api = { plugin: { dataDir }, settings: { get: (_k, v) => v }, network: { status: () => ({ privacyMode: privacy }) } };
  const assets = createAssets(api, { catalog, platform: "linux", arch: "x64", fetch: async (url, init) => {
    requests.push({ url, range: init.headers.range });
    if (redirect) return new Response(null, { status: 302, headers: { location: redirect } });
    let body = url.includes("github.com") ? archive : weights;
    if (corrupt && !url.includes("github.com")) body = Buffer.alloc(weights.length);
    const start = Number(init.headers.range?.match(/bytes=(\d+)/)?.[1] || 0);
    return new Response(body.subarray(start), { status: start ? 206 : 200, headers: start ? { "content-range": `bytes ${start}-${body.length - 1}/${body.length}` } : {} });
  } });
  const modelFile = path.join(assets.modelsDir(), `${component.sha256}-${component.filename}`);
  return { assets, api, catalog, component, weights, requests, dataDir, modelFile, setPrivacy: v => privacy = v, setRedirect: v => redirect = v, setCorrupt: v => corrupt = v };
}
const setup = (f, probe) => f.assets.setup("test", "cpu", new AbortController().signal, () => {}, probe);
test("setup probes the verified engine before model downloads, resumes partials and generates offline from pinned files", async t => {
  const f = fixture(t); fs.writeFileSync(f.modelFile + ".part", f.weights.subarray(0, 4));
  let probed = false; await setup(f, async () => { assert.equal(f.requests.length, 1); probed = true; });
  assert.ok(probed); assert.equal(f.requests[1].range, "bytes=4-"); assert.deepEqual(fs.readFileSync(f.modelFile), f.weights);
  const count = f.requests.length; f.setPrivacy("local-only");
  const ready = await f.assets.ready("test", "cpu", undefined, () => {}); assert.equal(ready.files.diffusion, f.modelFile); assert.equal(f.requests.length, count);
  fs.writeFileSync(f.modelFile, Buffer.alloc(f.weights.length)); await assert.rejects(f.assets.ready("test", "cpu", undefined, () => {}), /verification/);
  f.setPrivacy("local-first"); await setup(f); assert.deepEqual(fs.readFileSync(f.modelFile), f.weights);
});
test("failed runtime probes stop setup before any large model request", async t => {
  const f = fixture(t); await assert.rejects(setup(f, async () => { throw Error("Unsupported OS runtime"); }), /Unsupported OS/);
  assert.equal(f.requests.length, 1); assert.equal(fs.existsSync(f.modelFile), false);
});
test("bad model bytes never become installed, and Local-Only blocks downloads before fetch", async t => {
  const f = fixture(t); f.setCorrupt(true); await assert.rejects(setup(f), /SHA-256/); assert.equal(fs.existsSync(f.modelFile), false);
  const count = f.requests.length; f.setPrivacy("local-only"); await assert.rejects(setup(f), /network connection/); assert.equal(f.requests.length, count);
});
test("redirects cannot access other hosts or non-HTTPS schemes", async t => {
  for (const location of ["http://huggingface.co/weights", "https://127.0.0.1/secret", "https://huggingface.co.evil.example/file", "https://user:pass@github.com/file"]) {
    const f = fixture(t); f.setRedirect(location); await assert.rejects(setup(f), /approved HTTPS/); assert.equal(f.requests.length, 1);
  }
});
test("extra native code and linked folders/files are refused without deleting the unexpected data", async t => {
  const f = fixture(t); await setup(f); const ready = await f.assets.ready("test", "cpu", undefined, () => {});
  const extra = path.join(ready.engineDirectory, "unexpected.dll"); fs.writeFileSync(extra, "not reviewed");
  await assert.rejects(f.assets.ready("test", "cpu", undefined, () => {}), /unverified/); assert.equal(fs.readFileSync(extra, "utf8"), "not reviewed");
  fs.unlinkSync(f.modelFile); const target = path.join(f.dataDir, "keep.bin"); fs.writeFileSync(target, "preserve"); fs.symlinkSync(target, f.modelFile);
  await assert.rejects(setup(f), /linked|preserved/); assert.ok(fs.lstatSync(f.modelFile).isSymbolicLink()); assert.equal(fs.readFileSync(target, "utf8"), "preserve");
  const link = path.join(f.dataDir, "linked"); fs.symlinkSync(path.dirname(target), link);
  assert.throws(() => directory(path.join(link, "new-folder")), /symbolic links/); assert.equal(fs.existsSync(path.join(f.dataDir, "new-folder")), false);
});
test("curated Mac builds enforce their actual OS minimum and unknown model/backend inputs are rejected", async t => {
  const f = fixture(t), pins = require("../plugin/service/local-image-catalog.json");
  const mac = createAssets(f.api, { catalog: pins, platform: "darwin", arch: "arm64", macVersion: "15.7" }); assert.equal(mac.summary().supported, false); assert.throws(() => mac.build("metal"), /macOS 26/);
  assert.throws(() => f.assets.model("../../arbitrary"), /listed/); assert.throws(() => f.assets.build("rpc"), /available/);
});
