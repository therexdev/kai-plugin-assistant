"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), os = require("node:os"), { spawn } = require("node:child_process");
const { createLocalImages } = require("../plugin/service/local-images"), { runEngine, probeEngine } = require("../plugin/service/local-image-process");
const { validatePNG } = require("../plugin/service/local-image-png");
const cli = path.join(__dirname, "fixtures/local-image-cli.js");
const delay = () => new Promise(resolve => setTimeout(resolve, 10));
async function until(check) { const start = Date.now(); while (!await check()) { if (Date.now() - start > 10000) throw Error("Test operation timed out"); await delay(); } }
function fixture(t) {
  const dataDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "kai-local-image-"))), saved = new Map(), calls = [];
  let privacy = "local-only", available = true, release = false, childClosed = false;
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const model = { id: "test-model", label: "Test model", license: "test fixture", components: [], steps: 4, maxSteps: 4, cfgScale: 1, sampling: "euler" };
  const assets = { root: dataDir, model: id => { assert.equal(id, model.id); return model; }, build: () => ({}), modelsDir: () => dataDir,
    summary: () => ({ supported: true, backends: [], models: [{ ...model, installed: true }], modelDirectory: dataDir }),
    ready: async () => ({ engine: "verified-test-engine", files: { diffusion: "model", llm: "encoder", vae: "vae" }, backend: "test-cpu" }) };
  const api = { plugin: { dataDir }, signal: new AbortController().signal, settings: { get: (k, v) => saved.get(k) ?? v, set: (k, v) => saved.set(k, v) },
    desktop: { isVisible: () => true, confirm: async () => true }, network: { status: () => ({ privacyMode: privacy }), fetch: () => { throw Error("Unexpected network"); } },
    wallet: { authorize: () => { throw Error("Unexpected credit call"); } },
    secrets: { isEncryptionAvailable: () => available, encryptString: s => Buffer.from(Buffer.from(s).map(n => n ^ 0xa1)), decryptString: b => Buffer.from(b.map(n => n ^ 0xa1)).toString() },
    runtime: { withLocalTask: async (_options, fn, signal) => { calls.push("lease"); try { return await fn(signal); } finally { release = true; calls.push("released"); } } } };
  const controller = new AbortController();
  const options = { assets, runEngine: (engine, args, opts) => {
    calls.push(args);
    return runEngine(engine, args, { ...opts, spawnImpl: (_engine, argv, config) => {
      const child = spawn(process.execPath, [cli, ...argv], config); child.once("close", () => { childClosed = true; }); return child;
    } });
  } };
  return { api, options, calls, dataDir, controller, model, setPrivacy: p => privacy = p, setAvailable: b => available = b, released: () => release, childClosed: () => childClosed };
}
const request = prompt => ({ action: "generate", model: "test-model", backend: "cpu", prompt, size: 512, seed: 19 });
async function finish(service) { let snapshot; await until(async () => { snapshot = await service.call({ action: "status" }); return !snapshot.operation?.active; }); return snapshot; }

test("installed local generation works in Local-Only, uses no credits, saves an encrypted validated image and cleans prompt files", async t => {
  const f = fixture(t), service = createLocalImages(f.api, f.options); t.after(() => service.dispose());
  await service.call(request("Private local prompt")); const out = await finish(service);
  assert.equal(out.operation.error, null); assert.equal(out.last.local, true); assert.equal(out.last.credits, 0); assert.equal(out.last.seed, 19);
  validatePNG(Buffer.from(out.last.dataUri.slice(22), "base64"), 512);
  const argv = f.calls.find(Array.isArray); assert.ok(argv.includes("--prompt-file")); assert.ok(argv.includes("--disable-image-metadata")); assert.equal(argv.join(" ").includes("Private local prompt"), false);
  assert.ok(f.childClosed()); assert.ok(f.released()); assert.deepEqual(fs.readdirSync(path.join(f.dataDir, "runs")), []);
  assert.equal(fs.readFileSync(path.join(f.dataDir, "local-image.enc"), "utf8").includes("Private local prompt"), false);
  const restored = createLocalImages(f.api, f.options); assert.equal((await restored.call({ action: "status" })).last.prompt, "Private local prompt");
  assert.equal((await restored.call({ action: "status", lastId: out.last.id })).last, null);
});
test("cancellation holds Core's resource lease until the child has actually exited", async t => {
  const f = fixture(t), service = createLocalImages(f.api, f.options); t.after(() => service.dispose());
  await service.call(request("wait for cancellation"));
  await until(async () => (await service.call({ action: "status" })).operation?.progress?.step === 1);
  await service.call({ action: "cancel" }); assert.equal(f.released(), false);
  const out = await finish(service); assert.equal(out.operation.phase, "Stopped"); assert.ok(f.childClosed()); assert.ok(f.released()); assert.equal(out.last, null);
});
test("failed processes and incomplete PNGs never replace a previous successful image", async t => {
  const f = fixture(t), service = createLocalImages(f.api, f.options); t.after(() => service.dispose());
  await service.call(request("first image")); const first = (await finish(service)).last;
  for (const prompt of ["invalid image", "fail process"]) {
    await service.call(request(prompt)); const out = await finish(service);
    assert.equal(out.operation.phase, "Failed"); assert.equal(out.last.id, first.id); assert.equal(out.last.prompt, "first image");
  }
});
test("privacy changes leave installed local rendering running; disposal cancels and reaps it", async t => {
  const f = fixture(t), service = createLocalImages(f.api, f.options);
  await service.call(request("wait for cancellation")); await until(() => f.calls.some(Array.isArray));
  await service.privacyChanged("local-only"); assert.equal(f.released(), false);
  await service.dispose(); assert.ok(f.childClosed()); assert.ok(f.released());
});
test("download and input checks run before spawning or touching credit accounts", async t => {
  const f = fixture(t), service = createLocalImages(f.api, f.options);
  await assert.rejects(service.call({ action: "setup", model: "test-model" }), /Switch/);
  for (const input of [{ size: 320 }, { steps: 5 }, { seed: -1 }, { seed: 1.5 }, { prompt: "\0" }]) await assert.rejects(service.call({ ...request("hello"), ...input }));
  assert.equal(f.calls.length, 0);
  delete f.api.runtime.withLocalTask; await assert.rejects(service.call(request("hello")), /Update KAI Core/);
});
test("unreadable image state is preserved and missing protected storage uses session-only results", async t => {
  const f = fixture(t), file = path.join(f.dataDir, "local-image.enc"), bad = Buffer.from("unreadable existing image");
  fs.writeFileSync(file, bad); await assert.rejects(createLocalImages(f.api, f.options).call({ action: "status" }), /preserved/); assert.deepEqual(fs.readFileSync(file), bad);
  fs.unlinkSync(file); f.setAvailable(false); const service = createLocalImages(f.api, f.options); t.after(() => service.dispose());
  await service.call(request("session result")); const out = await finish(service); assert.equal(out.sessionOnly, true); assert.ok(out.last); assert.equal(fs.existsSync(file), false);
});
test("engine startup probe checks the actual child help output before large downloads", async () => {
  await probeEngine("fixture", os.tmpdir(), undefined, { spawnImpl: (_engine, args, config) => spawn(process.execPath, [cli, ...args], config) });
  await assert.rejects(probeEngine("fixture", os.tmpdir(), undefined, { spawnImpl: (_engine, _args, config) => spawn(process.execPath, ["-e", "console.log('wrong engine')"], config) }), /does not support/);
});
test("setup detects missing GPUs before downloading weights and recognizes Metal's MTL device names", async t => {
  const f = fixture(t); f.setPrivacy("local-first"); let downloaded = false, selected = "win32-x64-vulkan";
  f.options.assets.plan = () => ({ selected: { sizeBytes: 1 } });
  f.options.assets.setup = async (_id, _backend, signal, _progress, probe) => { await probe("fixture", f.dataDir, signal, selected); downloaded = true; };
  f.options.probeEngine = async () => [{ name: "CPU", description: "CPU" }];
  const service = createLocalImages(f.api, f.options); t.after(() => service.dispose());
  await service.call({ action: "setup", model: "test-model", backend: "vulkan" });
  assert.match((await finish(service)).operation.error, /Choose CPU/); assert.equal(downloaded, false);
  selected = "darwin-arm64-metal"; f.options.probeEngine = async () => [{ name: "CPU" }, { name: "MTL0", description: "Apple M4" }];
  await service.call({ action: "setup", model: "test-model", backend: "metal" });
  assert.equal((await finish(service)).operation.error, null); assert.equal(downloaded, true);
});
