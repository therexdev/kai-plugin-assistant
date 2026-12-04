"use strict";
(() => {
  const $ = id => document.getElementById(id), dialog = $("image-dialog"), source = $("image-source");
  const model = $("local-image-model"), backend = $("local-image-backend"), size = $("local-image-size"), steps = $("local-image-steps"), seed = $("local-image-seed"), prompt = $("local-image-prompt");
  const status = $("local-image-status"), setup = $("local-image-setup"), generate = $("local-image-generate"), cancel = $("local-image-cancel"), folder = $("local-image-folder"), meter = $("local-image-progress");
  const text = (node, value) => window.KaiI18n?.setText ? window.KaiI18n.setText(node, value) : node.textContent = value;
  const literal = (node, value) => window.KaiI18n?.setText ? window.KaiI18n.setText(node, window.KaiI18n.literal(value)) : node.textContent = value;
  const call = input => window.kai.call("assistant.localImages", input);
  const translate = value => window.KaiI18n?.t(value) || value;
  window.KaiI18n?.registerStatic(dialog);
  let snapshot, polling = false, submitting = false, lastId = null, timer;
  const preferences = () => { try { return JSON.parse(localStorage.getItem("kai.local-image-options") || "{}"); } catch { return {}; } };
  const saved = preferences();
  if (["512", "768", "1024"].includes(saved.size)) size.value = saved.size;
  function remember() { try { localStorage.setItem("kai.local-image-options", JSON.stringify({ model: model.value, backend: backend.value, size: size.value })); } catch {} }
  function fill(select, rows, wanted) {
    const existing = select.value;
    if (JSON.stringify([...select.options].map(o => [o.value, o.textContent])) !== JSON.stringify(rows.map(row => [row.id, row.label]))) {
      select.replaceChildren(...rows.map(row => { const option = document.createElement("option"); option.value = row.id; literal(option, row.label); return option; }));
    }
    select.value = rows.some(row => row.id === existing) ? existing : rows.some(row => row.id === wanted) ? wanted : rows[0]?.id || "";
  }
  function controls() {
    const busy = submitting || snapshot?.operation?.active, row = snapshot?.models.find(item => item.id === model.value);
    const usable = !!snapshot?.supported && !!snapshot?.coreCompatible;
    for (const control of [model, backend, size, steps, seed, prompt, folder]) control.disabled = !!busy;
    backend.disabled = !!busy || !snapshot?.supported;
    setup.disabled = !!busy || !usable;
    generate.disabled = !!busy || !usable || !row?.installed || !prompt.value.trim();
    cancel.hidden = !snapshot?.operation?.active;
    cancel.disabled = snapshot?.operation?.phase === "Stopping";
    if (row) {
      steps.max = String(row.maxSteps);
      literal($("local-image-model-info"), `${(row.sizeBytes / 1e9).toFixed(2)} GB · ${row.license} · ${row.installed ? translate("Downloaded; verified before use") : (row.downloadedBytes / 1e9).toFixed(2) + " GB"}`);
    }
  }
  function render(value) {
    snapshot = value;
    fill(model, value.models, saved.model); fill(backend, value.backends, saved.backend);
    if (!model.dataset.initialized) { const row = value.models.find(row => row.id === model.value); if (row) steps.value = row.steps; model.dataset.initialized = "true"; }
    literal($("local-image-folder-path"), value.modelDirectory);
    const operation = value.operation, p = operation?.progress;
    if (!value.coreCompatible) text(status, "Update KAI Core to the local image testing build first.");
    else if (!value.supported) literal(status, value.unavailable || "Local image testing is unavailable on this platform.");
    else if (operation?.error) literal(status, operation.error);
    else if (operation) {
      let detail = translate(operation.phase);
      if (p?.label) detail += " · " + p.label;
      if (p?.done != null) detail += ` · ${(p.done / 1e9).toFixed(2)} / ${(p.total / 1e9).toFixed(2)} GB`;
      if (p?.step != null) detail += ` · ${p.step} / ${p.total}`;
      literal(status, detail);
    } else text(status, "Download a model and its image engine to begin.");
    meter.hidden = !operation?.active;
    const done = p?.phase === "render" ? p.step : p?.done, total = p?.total;
    if (Number.isFinite(done) && Number.isFinite(total) && total > 0) { meter.max = total; meter.value = done; } else meter.removeAttribute("value");
    if (value.last && value.last.id !== lastId) {
      const image = value.last; lastId = image.id;
      const preview = $("local-image-preview"), download = $("local-image-save"), result = $("local-image-result");
      preview.src = image.dataUri; preview.alt = image.prompt; preview.hidden = false;
      download.href = image.dataUri; download.download = `kai-local-${image.id}.png`; download.hidden = false;
      literal(result, `${image.modelLabel} · ${image.size} × ${image.size} · Seed ${image.seed} · ${(image.elapsedMs / 1000).toFixed(1)} s · 0 credits` + (!image.saved ? " · Save image to keep it after closing KAI" : " · Latest image saved")); result.hidden = false;
    }
    controls();
  }
  async function refresh() {
    if (polling || source.value !== "local" || !dialog.open) return;
    polling = true;
    try { render(await call({ action: "status", lastId })); } catch (error) { literal(status, error.message); }
    finally { polling = false; }
  }
  function schedule() {
    clearTimeout(timer);
    if (dialog.open && source.value === "local") timer = setTimeout(async () => { await refresh(); schedule(); }, 800);
  }
  async function show() {
    const local = source.value === "local"; $("local-image-panel").hidden = !local; $("image-network-panel").hidden = local;
    if (local) { await refresh(); schedule(); } else clearTimeout(timer);
  }
  async function action(input) {
    if (submitting) return;
    submitting = true; controls();
    try { await call(input); remember(); await refresh(); }
    catch (error) { literal(status, error.message); }
    finally { submitting = false; controls(); schedule(); }
  }
  $("image-open").addEventListener("click", show); source.addEventListener("change", show);
  dialog.addEventListener("close", () => clearTimeout(timer));
  model.addEventListener("change", () => { const row = snapshot?.models.find(row => row.id === model.value); if (row) steps.value = row.steps; remember(); controls(); });
  backend.addEventListener("change", () => { remember(); controls(); }); size.addEventListener("change", remember); prompt.addEventListener("input", controls);
  setup.addEventListener("click", () => action({ action: "setup", model: model.value, backend: backend.value }));
  folder.addEventListener("click", () => action({ action: "chooseFolder" })); cancel.addEventListener("click", () => action({ action: "cancel" }));
  $("local-image-form").addEventListener("submit", event => {
    event.preventDefault(); if (generate.disabled) return;
    void action({ action: "generate", model: model.value, backend: backend.value, prompt: prompt.value, size: Number(size.value), steps: Number(steps.value), seed: seed.value === "" ? null : Number(seed.value) });
  });
})();
