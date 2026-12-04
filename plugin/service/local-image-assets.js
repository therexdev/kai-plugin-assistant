"use strict";
const fs = require("node:fs"), fsp = require("node:fs/promises"), path = require("node:path"), os = require("node:os"), crypto = require("node:crypto");
const { downloadFile } = require("./core/lib/download"), { extractZipAsync } = require("./core/lib/zip");
const catalog = require("./local-image-catalog.json");
const SHA = /^[a-f0-9]{64}$/;
function exists(file) { try { fs.lstatSync(file); return true; } catch (error) { if (error.code === "ENOENT") return false; throw error; } }
function regular(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw Error("A local image file is linked or unreadable; it has been preserved.");
  return stat;
}
function directory(dir) {
  for (let current = path.resolve(dir); ; current = path.dirname(current)) {
    let stat; try { stat = fs.lstatSync(current); } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) throw Error("Choose a real local image folder, without symbolic links.");
    if (path.dirname(current) === current) break;
  }
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}
async function sha256(file, signal) {
  const before = regular(file), hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) { signal?.throwIfAborted(); hash.update(chunk); }
  const after = regular(file);
  if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs || before.ino !== after.ino) throw Error("A local image file changed while being verified.");
  signal?.throwIfAborted(); return hash.digest("hex");
}
function versionAtLeast(actual, required) {
  const a = String(actual).split(".").map(Number), b = String(required).split(".").map(Number);
  for (let i = 0; i < 3; i++) { if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0); }
  return true;
}
function assetURL(raw) {
  const url = new URL(raw), host = url.hostname;
  if (url.protocol !== "https:" || url.username || url.password || url.port || raw.length > 16384 ||
    !(host === "github.com" || host.endsWith(".githubusercontent.com") || host === "huggingface.co" || host.endsWith(".hf.co") || host.endsWith(".huggingface.co"))) throw Error("The image download redirected outside its approved HTTPS hosts.");
  return url;
}
function createAssets(api, options = {}) {
  const pins = options.catalog || catalog, platform = options.platform || process.platform, arch = options.arch || process.arch;
  const root = directory(path.join(api.plugin.dataDir, "local-images")), runtimes = directory(path.join(root, "runtimes")), downloads = directory(path.join(root, "downloads"));
  const checked = new Map();
  function modelsDir() {
    const selected = api.settings.get("local-images.modelDirectory", null);
    if (selected !== null && (typeof selected !== "string" || !path.isAbsolute(selected))) throw Error("The saved local image folder is unreadable; it has been preserved.");
    return directory(selected || path.join(root, "models"));
  }
  function model(id) { const value = pins.models.find(row => row.id === id); if (!value) throw Error("Choose a listed local image model."); return value; }
  function build(backend = "auto") {
    if (!["auto", "cpu", "vulkan", "metal"].includes(backend)) throw Error("Choose an available local image backend.");
    const selected = backend === "auto" ? platform === "win32" ? "vulkan" : platform === "darwin" ? "metal" : "cpu" : backend;
    const key = `${platform}-${arch}-${selected}`, value = pins.builds[key];
    if (!value) throw Error("Local image testing currently supports Windows x64 and Apple Silicon Macs with macOS 26 or later.");
    const darwin = Number(os.release().split(".")[0]);
    const macVersion = options.macVersion || String(darwin >= 25 ? darwin + 1 : darwin - 9);
    if (value.minMacOS && !versionAtLeast(macVersion, value.minMacOS)) throw Error(`This verified image engine requires macOS ${value.minMacOS} or later.`);
    return { key, ...value };
  }
  const modelPath = component => path.join(modelsDir(), component.sha256 + "-" + component.filename);
  async function verify(file, pin, signal) {
    if (!SHA.test(pin.sha256) || !Number.isSafeInteger(pin.sizeBytes) || pin.sizeBytes <= 0) throw Error("An image artifact has no reviewed integrity pin.");
    const stat = regular(file), stamp = [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(":");
    if (stat.size !== pin.sizeBytes) throw Error("A local image file has the wrong size. Use Download / repair to replace it.");
    if (checked.get(file) !== stamp) {
      if (await sha256(file, signal) !== pin.sha256) throw Error("A local image file failed verification. Use Download / repair to replace it.");
      checked.set(file, stamp);
    }
    signal?.throwIfAborted(); return file;
  }
  function statBytes(file) { try { return regular(file).size; } catch (error) { if (error.code === "ENOENT") return 0; throw error; } }
  function inventory(dir) {
    const stat = fs.lstatSync(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error("The image engine folder is linked or unreadable; it has been preserved.");
    const files = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) throw Error("The image engine contains an unexpected link.");
      if (entry.isDirectory()) files.push(...inventory(file)); else { regular(file); files.push(file); }
    }
    return files;
  }
  async function verifyRuntime(selected, dir, signal) {
    const actual = inventory(dir).map(file => path.relative(dir, file).split(path.sep).join("/")).sort();
    const expected = Object.keys(selected.files).sort();
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw Error("The local image engine contains missing or unverified files. Use Download / repair.");
    for (const name of expected) await verify(path.join(dir, name), selected.files[name], signal);
    return path.join(dir, selected.binPath);
  }
  async function fetchArtifact(raw, init) {
    const fetchImpl = options.fetch || fetch;
    let url = assetURL(raw);
    for (let redirects = 0; redirects <= 6; redirects++) {
      init.signal?.throwIfAborted();
      if (api.network.status().privacyMode === "local-only") throw Error("Model downloads need a network connection. Installed models generate locally in Local-Only mode.");
      const response = await fetchImpl(url.href, { ...init, redirect: "manual" });
      if (response.status < 300 || response.status >= 400) return response;
      const location = response.headers.get("location"); await response.body?.cancel();
      if (!location) throw Error("The image mirror returned an unreadable redirect.");
      url = assetURL(new URL(location, url).href);
    }
    throw Error("The image download redirected too many times.");
  }
  async function ensureFile(pin, target, signal, progress) {
    if (exists(target)) { try { return await verify(target, pin, signal); } catch (error) { signal?.throwIfAborted(); if (/linked|preserved/.test(error.message)) throw error; } }
    const part = target + ".part";
    if (exists(part)) {
      const stat = regular(part);
      if (stat.size > pin.sizeBytes) await fsp.rm(part);
      else if (stat.size === pin.sizeBytes) {
        if (await sha256(part, signal) === pin.sha256) { await fsp.rename(part, target); return verify(target, pin, signal); }
        await fsp.rm(part);
      }
    }
    const free = fs.statfsSync(path.dirname(target));
    if (Number(free.bavail) * Number(free.bsize) < pin.sizeBytes - statBytes(part) + 64 * 1024 * 1024) throw Error("Free more disk space before downloading or repairing local image files.");
    await downloadFile(pin.url, target, { sha256: pin.sha256, sizeBytes: pin.sizeBytes, signal, fetchImpl: fetchArtifact, onProgress: value => {
      if (api.network.status().privacyMode === "local-only") throw Error("Model download stopped in Local-Only mode.");
      progress(value);
    } });
    return verify(target, pin, signal);
  }
  function summary() {
    let backends = [], unavailable = null;
    for (const backend of ["vulkan", "metal", "cpu"]) { try { const row = build(backend); backends.push({ id: backend, label: row.label }); } catch (error) { unavailable ||= error.message; } }
    return { engine: pins.engine, version: pins.version, supported: backends.length > 0, backends, unavailable, modelDirectory: modelsDir(), models: pins.models.map(row => ({
      id: row.id, label: row.label, license: row.license, licenseUrl: row.licenseUrl, steps: row.steps, maxSteps: row.maxSteps,
      sizeBytes: row.components.reduce((sum, component) => sum + component.sizeBytes, 0),
      installed: row.components.every(component => statBytes(modelPath(component)) === component.sizeBytes),
      downloadedBytes: row.components.reduce((sum, component) => sum + Math.min(component.sizeBytes, statBytes(modelPath(component)) || statBytes(modelPath(component) + ".part")), 0),
    })) };
  }
  function plan(id, backend) {
    const selected = build(backend), row = model(id), free = fs.statfsSync(modelsDir()), runtimeFree = fs.statfsSync(root);
    const missing = row.components.reduce((sum, c) => sum + Math.max(0, c.sizeBytes - (statBytes(modelPath(c)) || statBytes(modelPath(c) + ".part"))), 0);
    if (Number(free.bavail) * Number(free.bsize) < missing + 256 * 1024 * 1024) throw Error("Free more disk space in the local image model folder before downloading.");
    const unpacked = Object.values(selected.files).reduce((sum, c) => sum + c.sizeBytes, 0);
    if (Number(runtimeFree.bavail) * Number(runtimeFree.bsize) < selected.sizeBytes + unpacked + 256 * 1024 * 1024) throw Error("Free more disk space in your KAI profile before setting up the image engine.");
    return { selected, row, bytes: missing + selected.sizeBytes };
  }
  async function setup(id, backend, signal, progress, probeEngine) {
    const { selected, row } = plan(id, backend), final = path.join(runtimes, selected.key + "-" + pins.version);
    let engine;
    if (exists(final)) { try { engine = await verifyRuntime(selected, final, signal); } catch (error) { signal?.throwIfAborted(); if (/link/.test(error.message)) throw error; } }
    if (!engine) {
      const archive = path.join(downloads, selected.sha256 + ".zip");
      await ensureFile(selected, archive, signal, p => progress({ phase: "download", label: "Image engine", ...p }));
      const stage = directory(path.join(runtimes, "stage-" + crypto.randomUUID()));
      try {
        progress({ phase: "extract", label: "Preparing image engine" });
        await extractZipAsync(archive, stage); signal?.throwIfAborted();
        await verifyRuntime(selected, stage, signal);
        if (exists(final)) await fsp.rm(final, { recursive: true });
        await fsp.rename(stage, final);
      } finally { await fsp.rm(stage, { recursive: true, force: true }); }
      engine = await verifyRuntime(selected, final, signal);
    }
    if (platform !== "win32") await fsp.chmod(engine, 0o700);
    signal?.throwIfAborted();
    if (probeEngine) await probeEngine(engine, final, signal, selected.key);
    for (let index = 0; index < row.components.length; index++) {
      const component = row.components[index];
      progress({ phase: "verify", label: component.filename, index: index + 1, count: row.components.length });
      await ensureFile(component, modelPath(component), signal, p => progress({ phase: "download", label: component.filename, index: index + 1, count: row.components.length, ...p }));
    }
    return { engine, backend: selected.key };
  }
  async function ready(id, backend, signal, progress) {
    const selected = build(backend), row = model(id), dir = path.join(runtimes, selected.key + "-" + pins.version);
    progress({ phase: "verify", label: "Verifying local engine and model files" });
    const engine = await verifyRuntime(selected, dir, signal), files = {};
    for (const component of row.components) files[component.role] = await verify(modelPath(component), component, signal);
    return { engine, engineDirectory: dir, backend: selected.key, model: row, files, version: pins.version };
  }
  return { root, model, build, summary, plan, setup, ready, modelsDir, verify };
}
module.exports = { createAssets, sha256, regular, directory, assetURL, versionAtLeast };
