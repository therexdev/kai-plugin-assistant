"use strict";
const zlib = require("node:zlib");
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const table = Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
// Decode a bounded, non-interlaced RGB/RGBA PNG before displaying or saving it.
// A file name, process exit code or PNG signature alone is not success.
function validatePNG(bytes, expectedSize) {
  const bad = () => { throw Error("The local engine did not produce a complete image of the requested size."); };
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_IMAGE_BYTES || bytes.length < 57 || !bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) bad();
  let offset = 8, width, height, channels, ended = false, closedData = false;
  const data = [];
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset), end = offset + 12 + length;
    if (end > bytes.length) bad();
    const type = bytes.toString("ascii", offset + 4, offset + 8), body = bytes.subarray(offset + 8, end - 4);
    if (!/^[A-Za-z]{4}$/.test(type) || crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) bad();
    if (offset === 8 && type !== "IHDR") bad();
    if (type === "IHDR") {
      if (width || length !== 13) bad();
      width = body.readUInt32BE(0); height = body.readUInt32BE(4);
      channels = body[9] === 2 ? 3 : body[9] === 6 ? 4 : 0;
      if (width !== expectedSize || height !== expectedSize || width > 1024 || body[8] !== 8 || !channels || body[10] || body[11] || body[12]) bad();
    } else if (type === "IDAT") {
      if (closedData) bad();
      data.push(body);
    } else if (type === "IEND") {
      if (length || !data.length || end !== bytes.length) bad();
      ended = true; break;
    } else {
      if (data.length) closedData = true;
      if ((type.charCodeAt(0) & 32) === 0 && type !== "PLTE" || ["acTL", "fcTL", "fdAT"].includes(type)) bad();
    }
    offset = end;
  }
  if (!ended) bad();
  const stride = width * channels + 1, size = height * stride;
  let raster; try { raster = zlib.inflateSync(Buffer.concat(data), { maxOutputLength: size }); } catch { bad(); }
  if (raster.length !== size) bad();
  for (let row = 0; row < height; row++) if (raster[row * stride] > 4) bad();
  return bytes;
}
module.exports = { validatePNG, MAX_IMAGE_BYTES, crc32 };
