// The smallest byte strings the picture checks treat as real images.
const u32 = (n, le) => {
  const b = Buffer.alloc(4);
  if (le) b.writeUInt32LE(n);
  else b.writeUInt32BE(n);
  return b;
};

export const chunk = (id, data) => Buffer.concat([Buffer.from(id), u32(data.length, true), data, Buffer.alloc(data.length % 2)]);

export const webp = (...extra) => {
  const body = Buffer.concat([Buffer.from("WEBP"), chunk("VP8 ", Buffer.from("data")), ...extra]);
  return Buffer.concat([Buffer.from("RIFF"), u32(body.length, true), body]);
};

const pngChunk = ([type, data]) => Buffer.concat([u32(Buffer.byteLength(data)), Buffer.from(type), Buffer.from(data), u32(0)]);

export const png = (...extra) =>
  Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), ...[["IHDR", "0000000000000"], ...extra, ["IEND", ""]].map(pngChunk)]);

export const segment = (marker, data) => {
  const b = Buffer.alloc(4);
  b.writeUInt16BE(0xff00 | marker);
  b.writeUInt16BE(Buffer.byteLength(data) + 2, 2);
  return Buffer.concat([b, Buffer.from(data)]);
};

export const jpeg = (...extra) =>
  Buffer.concat([Buffer.from("ffd8", "hex"), ...extra, segment(0xdb, "q"), segment(0xda, "s"), Buffer.from("scanffd9")]);
