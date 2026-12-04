"use strict";
// Test-only child process, never installed as an image engine.
const fs = require("node:fs"), zlib = require("node:zlib");
const { crc32 } = require("../../plugin/service/local-image-png");
const args = process.argv.slice(2), value = name => args[args.indexOf(name) + 1];
if (args.includes("--list-devices")) {
  console.log("CPU\tFixture CPU device");
} else if (args.includes("--help")) {
  console.log("--diffusion-model --llm --vae --prompt-file --backend --disable-image-metadata --vae-tiling");
} else {
  const prompt = fs.readFileSync(value("--prompt-file"), "utf8"), output = value("--output");
  if (prompt === "wait for cancellation") {
    process.on("SIGTERM", () => setTimeout(() => process.exit(0), 150));
    process.stdout.write("1 / 4\n"); setInterval(() => {}, 1000);
  } else if (prompt === "fail process") process.exitCode = 7;
  else if (prompt === "invalid image") fs.writeFileSync(output, Buffer.from("89504e470d0a1a0a", "hex"));
  else {
    const size = Number(value("--width"));
    function chunk(type, data) {
      const name = Buffer.from(type), out = Buffer.alloc(data.length + 12);
      out.writeUInt32BE(data.length); name.copy(out, 4); data.copy(out, 8); out.writeUInt32BE(crc32(Buffer.concat([name, data])), data.length + 8); return out;
    }
    const header = Buffer.alloc(13); header.writeUInt32BE(size); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 2;
    fs.writeFileSync(output, Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(Buffer.alloc(size * (size * 3 + 1)))), chunk("IEND", Buffer.alloc(0))]));
    console.log("4 / 4\nPrivate prompt: " + prompt);
  }
}
