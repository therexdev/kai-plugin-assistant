"use strict";
const { spawn } = require("node:child_process");
const { nativeLibraryEnv } = require("./core/lib/native-library-env");

// Only the native controller supplies the verified executable and argument array.
// Always wait for close (pipes closed and child reaped), including on cancellation.
function runEngine(engine, args, { signal, cwd, onProgress = () => {}, capture = false, spawnImpl = spawn, killDelayMs = 10000 } = {}) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    let child, killTimer, failure, output = "", tail = "", settled = false;
    const abort = () => {
      if (settled || !child) return;
      try { child.kill("SIGTERM"); } catch {}
      killTimer ||= setTimeout(() => { try { child.kill("SIGKILL"); } catch {} }, killDelayMs);
      killTimer.unref?.();
    };
    try {
      child = spawnImpl(engine, args, { cwd, env: nativeLibraryEnv(), shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) { reject(error); return; }
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    const receive = chunk => {
      const text = chunk.toString("utf8");
      if (capture) output = (output + text).slice(-256 * 1024);
      tail = (tail + text).slice(-4096);
      for (const match of tail.matchAll(/(?:^|[\s|])([0-9]{1,3})\s*\/\s*([0-9]{1,3})(?=[\s|]|$)/g)) {
        const step = Number(match[1]), total = Number(match[2]);
        if (step <= total && total > 0 && total <= 100) onProgress({ step, total });
      }
      // Do not forward model logs: they can contain prompts and local file names.
      const lastLine = Math.max(tail.lastIndexOf("\n"), tail.lastIndexOf("\r"));
      if (lastLine >= 0) tail = tail.slice(lastLine + 1);
    };
    child.stdout?.on("data", receive); child.stderr?.on("data", receive);
    child.once("error", error => { failure = error; });
    child.once("close", (code, exitSignal) => {
      settled = true; clearTimeout(killTimer); signal?.removeEventListener("abort", abort);
      if (signal?.aborted) reject(signal.reason || new DOMException("Local image stopped", "AbortError"));
      else if (failure) reject(Error(`The local image engine could not start (${failure.code || "unavailable"}). Use Download / repair, or choose CPU on Windows.`));
      else if (code !== 0) reject(Error(`The local image engine exited (${exitSignal || code}). Try 512 × 512, or choose CPU on Windows and check your graphics driver.`));
      else resolve(output);
    });
  });
}
async function probeEngine(engine, cwd, signal, options = {}) {
  const check = AbortSignal.any([signal || new AbortController().signal, AbortSignal.timeout(30000)]);
  const help = await runEngine(engine, ["--help"], { ...options, cwd, signal: check, capture: true });
  for (const flag of ["--diffusion-model", "--llm", "--vae", "--prompt-file", "--backend", "--disable-image-metadata", "--vae-tiling"]) {
    if (!help.includes(flag)) throw Error("The installed image engine does not support this model setup. Use Download / repair.");
  }
  const output = await runEngine(engine, ["--list-devices"], { ...options, cwd, signal: check, capture: true });
  const devices = output.split(/\r?\n/).map(line => line.split("\t")).filter(row => row.length === 2).map(([name, description]) => ({ name, description }));
  if (!devices.some(device => device.name.toLowerCase() === "cpu")) throw Error("The image engine could not load its compute libraries. Use Download / repair before downloading model weights.");
  return devices;
}
module.exports = { runEngine, probeEngine };
