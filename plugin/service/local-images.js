"use strict";
const fs = require("node:fs"), fsp = require("node:fs/promises"), path = require("node:path"), os = require("node:os"), crypto = require("node:crypto");
const { createAssets, directory, regular } = require("./local-image-assets");
const { runEngine, probeEngine } = require("./local-image-process");
const { validatePNG, MAX_IMAGE_BYTES } = require("./local-image-png");

function generation(input, model) {
  if (typeof input.prompt !== "string" || !input.prompt.trim() || input.prompt.length > 4000 || input.prompt.includes("\0")) throw Error("Describe your image in 1–4,000 characters.");
  const size = input.size ?? 512, steps = input.steps ?? model.steps;
  if (![512, 768, 1024].includes(size)) throw Error("Choose 512, 768 or 1024 pixels.");
  if (!Number.isInteger(steps) || steps < 1 || steps > model.maxSteps) throw Error(`Choose between 1 and ${model.maxSteps} steps.`);
  const seed = input.seed === "" || input.seed == null ? crypto.randomInt(0x80000000) : input.seed;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0x7fffffff) throw Error("Use a seed from 0 to 2147483647, or leave it empty.");
  return { prompt: input.prompt.trim(), size, steps, seed };
}

function createLocalImages(api, options = {}) {
  let assets, job = null, loaded = false, last = null, disposed = false, reviewing = false, savedHash = null;
  const file = path.join(api.plugin.dataDir, "local-image.enc");
  const protectedStorage = () => api.secrets.isEncryptionAvailable() && api.secrets.getSelectedStorageBackend?.() !== "basic_text";
  const getAssets = () => assets ||= options.assets || createAssets(api, options.assetsOptions);
  function load() {
    if (loaded) return;
    let present; try { present = fs.lstatSync(file); } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (present) {
      if (!protectedStorage()) throw Error("Unlock protected storage to recover your saved local image. The saved file has been preserved.");
      try {
        if (regular(file).size > 16 * 1024 * 1024) throw Error();
        const encrypted = fs.readFileSync(file), value = JSON.parse(api.secrets.decryptString(encrypted));
        const image = value?.last;
        if (value?.schema !== 1 || !image || typeof image.prompt !== "string" || typeof image.dataUri !== "string" || !image.dataUri.startsWith("data:image/png;base64,")) throw Error();
        validatePNG(Buffer.from(image.dataUri.slice(22), "base64"), image.size);
        last = image;
        savedHash = crypto.createHash("sha256").update(encrypted).digest("hex");
      } catch { throw Error("Saved local image data is unreadable; it has been preserved."); }
    }
    loaded = true;
  }
  async function save(image) {
    if (!protectedStorage()) return false;
    const bytes = api.secrets.encryptString(JSON.stringify({ schema: 1, last: image }));
    const temp = file + "." + crypto.randomUUID() + ".tmp";
    try {
      const fd = await fsp.open(temp, "wx", 0o600);
      try { await fd.writeFile(bytes); await fd.sync(); } finally { await fd.close(); }
      let present; try { present = fs.lstatSync(file); } catch (error) { if (error.code !== "ENOENT") throw error; }
      if (present) {
        if (regular(file).size > 16 * 1024 * 1024 || crypto.createHash("sha256").update(await fsp.readFile(file)).digest("hex") !== savedHash) throw Error("Saved image data changed; it has been preserved.");
      } else if (savedHash !== null) throw Error("Saved image data changed; it has been preserved.");
      await fsp.rename(temp, file);
      savedHash = crypto.createHash("sha256").update(bytes).digest("hex");
    } finally { await fsp.rm(temp, { force: true }); }
    return true;
  }
  function visible() {
    if (!api.desktop.isVisible()) throw Error("Open Assistant to start local image generation or change its setup.");
    if (disposed) throw Error("Assistant is closing.");
  }
  function compatible() {
    if (typeof api.runtime?.withLocalTask !== "function") throw Error("Update KAI Core to the local image testing build before setting up local images.");
  }
  function idle() { if (reviewing || job?.active) throw Error("Finish or stop the current local image operation first."); }
  const progress = (current, value) => { if (job === current) current.progress = value; };
  function start(type, run) {
    const current = { id: crypto.randomUUID(), type, active: true, phase: type === "setup" ? "Preparing download" : "Checking local files", progress: null, error: null, controller: new AbortController() };
    job = current;
    const signal = AbortSignal.any([current.controller.signal, ...(api.signal ? [api.signal] : [])]);
    current.done = Promise.resolve().then(() => run(current, signal)).then(() => {
      signal.throwIfAborted(); current.phase = type === "setup" ? "Local model ready" : "Image ready";
    }).catch(error => {
      current.phase = signal.aborted ? "Stopped" : "Failed";
      current.error = signal.aborted ? null : error.code === "ENOENT" ? "Some local image files are missing. Use Download / repair first." : String(error.message || "Local image operation failed.").slice(0, 600);
    }).finally(() => { current.active = false; current.progress = null; });
    return { started: true, id: current.id };
  }
  const snapshot = seen => ({ ...getAssets().summary(), coreCompatible: typeof api.runtime?.withLocalTask === "function", sessionOnly: !protectedStorage(), last: last?.id === seen ? null : last,
    operation: job ? { id: job.id, type: job.type, active: job.active, phase: job.phase, progress: job.progress, error: job.error } : null });

  async function call(input = {}, signal) {
    load(); signal?.throwIfAborted();
    if (disposed) throw Error("Assistant is closing.");
    if (input.action === "status") return snapshot(input.lastId);
    if (input.action === "cancel") {
      if (job?.active) { job.phase = "Stopping"; job.controller.abort(new DOMException("Local image stopped", "AbortError")); }
      return { stopping: !!job?.active };
    }
    visible(); idle(); compatible();
    if (input.action === "chooseFolder") {
      reviewing = true;
      try {
        const electron = options.electron;
        const host = electron?.BrowserWindow.fromId(api.desktop.hostWindowId());
        if (!host || !electron.dialog?.showOpenDialog) throw Error("The local folder picker is unavailable.");
        const result = await electron.dialog.showOpenDialog(host, { title: "Choose local image model storage", defaultPath: getAssets().modelsDir(), properties: ["openDirectory", "createDirectory"] });
        signal?.throwIfAborted(); if (result.canceled) return { canceled: true };
        visible();
        if (!Array.isArray(result.filePaths) || result.filePaths.length !== 1 || !path.isAbsolute(result.filePaths[0])) throw Error("Choose a local folder.");
        const selected = path.join(result.filePaths[0], "KAI-Local-Image-Models"), pluginRoot = path.resolve(api.plugin.root || __dirname);
        const relative = path.relative(pluginRoot, selected);
        if (!relative || !relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative)) throw Error("Choose a data folder outside installed plugin code.");
        directory(selected); api.settings.set("local-images.modelDirectory", selected);
        return { modelDirectory: selected };
      } finally { reviewing = false; }
    }
    const id = input.model, backend = input.backend || "auto", local = getAssets();
    const model = local.model(id); local.build(backend);
    if (input.action === "setup") {
      if (api.network.status().privacyMode === "local-only") throw Error("Switch to Local-First or Network to download models. Once installed, generation works in Local-Only mode.");
      const plan = local.plan(id, backend);
      const total = model.components.reduce((sum, component) => sum + component.sizeBytes, 0) + plan.selected.sizeBytes;
      reviewing = true;
      try {
        const allowed = await api.desktop.confirm("Download local image model?", `${model.label}\n${model.license}\n\nUp to ${(total / 1e9).toFixed(2)} GB from GitHub and Hugging Face.\nModels: ${local.modelsDir()}\n\nGeneration runs on this computer and uses no KAI credits. Downloads can be stopped and resumed. Keep this computer awake while rendering.`);
        signal?.throwIfAborted(); visible();
        if (!allowed) return { canceled: true };
        return start("setup", async (current, taskSignal) => {
          await local.setup(id, backend, taskSignal, value => { current.phase = value.phase === "download" ? "Downloading" : "Preparing files"; progress(current, value); },
            async (engine, cwd, probeSignal, buildKey) => {
              const devices = await (options.probeEngine || probeEngine)(engine, cwd, probeSignal), compute = buildKey.split("-").at(-1);
              const available = devices.some(device => compute === "metal" ? /^(?:mtl|metal)/i.test(device.name) : device.name.toLowerCase().startsWith(compute));
              if (compute !== "cpu" && !available) throw Error(`${compute === "vulkan" ? "Vulkan" : "Metal"} is unavailable on this computer. ${compute === "vulkan" ? "Choose CPU, or update your graphics driver, then use Download / repair." : "Check Metal support and your macOS version before downloading models."}`);
            });
        });
      } finally { reviewing = false; }
    }
    if (input.action !== "generate") throw Error("Choose a local image action.");
    const settings = generation(input, model);
    return start("generate", async (current, taskSignal) => {
      const ready = await local.ready(id, backend, taskSignal, value => progress(current, value));
      taskSignal.throwIfAborted(); current.phase = "Waiting for current Core work";
      await api.runtime.withLocalTask({ name: "Local image generation" }, async leaseSignal => {
        const activeSignal = AbortSignal.any([taskSignal, leaseSignal]); activeSignal.throwIfAborted();
        const runs = directory(path.join(local.root, "runs")), working = await fsp.mkdtemp(path.join(runs, "image-"));
        await fsp.chmod(working, 0o700);
        try {
          const promptFile = path.join(working, "prompt.txt"), output = path.join(working, "output.png");
          await fsp.writeFile(promptFile, settings.prompt, { flag: "wx", mode: 0o600 });
          const compute = ready.backend.split("-").at(-1);
          if (!["cpu", "vulkan", "metal"].includes(compute)) throw Error("The local compute selection is unavailable.");
          const args = ["--diffusion-model", ready.files.diffusion, "--llm", ready.files.llm, "--vae", ready.files.vae,
            "--prompt-file", promptFile, "--output", output, "--width", String(settings.size), "--height", String(settings.size),
            "--steps", String(settings.steps), "--seed", String(settings.seed), "--cfg-scale", String(model.cfgScale),
            "--sampling-method", model.sampling, "--threads", String(Math.min(8, os.availableParallelism?.() || os.cpus().length || 1)),
            "--offload-to-cpu", "--mmap", "--vae-tiling", "--disable-image-metadata", "--backend", `diffusion=${compute},te=cpu,vae=cpu`];
          current.phase = "Generating locally"; current.progress = null;
          const started = Date.now();
          await (options.runEngine || runEngine)(ready.engine, args, { signal: activeSignal, cwd: working,
            onProgress: value => progress(current, { phase: "render", ...value }) });
          activeSignal.throwIfAborted();
          if (regular(output).size > MAX_IMAGE_BYTES) throw Error("The local image output is too large.");
          const bytes = validatePNG(await fsp.readFile(output), settings.size);
          const image = { id: crypto.randomUUID(), ...settings, model: model.id, modelLabel: model.label, backend: ready.backend,
            elapsedMs: Date.now() - started, createdAt: new Date().toISOString(), local: true, credits: 0, saved: protectedStorage(), dataUri: "data:image/png;base64," + bytes.toString("base64") };
          // Keep the generated result available to Save even if protected storage fails.
          try { image.saved = await save(image); }
          catch { image.saved = false; last = image; throw Error("Your image is ready, but automatic saving failed. Use Save image to keep it."); }
          last = image;
        } finally { await fsp.rm(working, { recursive: true, force: true }); }
      }, taskSignal);
    });
  }
  return { call,
    async privacyChanged(mode) { if (mode === "local-only" && job?.active && job.type === "setup") { job.controller.abort(new DOMException("Download stopped in Local-Only mode", "AbortError")); await job.done; } },
    async dispose() { disposed = true; if (job?.active) { job.controller.abort(new DOMException("Assistant is closing", "AbortError")); await job.done; } },
  };
}
module.exports = { createLocalImages, generation };
