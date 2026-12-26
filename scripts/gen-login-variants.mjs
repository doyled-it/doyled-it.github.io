// Builds the two alternate Cloudflare Access login images from the owner's
// transparent, dark stroke master (src/brand/cloudflare-login-400.png):
//   cloudflare-login-400-light.png   light stroke, transparent (dark login pages)
//   cloudflare-login-400-cream.png   dark stroke on a cream rounded backing
// Run: node scripts/gen-login-variants.mjs
import fs from "node:fs";
import { PNG } from "pngjs";

const dir = new URL("../src/brand/", import.meta.url);
const src = PNG.sync.read(fs.readFileSync(new URL("cloudflare-login-400.png", dir)));
const { width: w, height: h } = src;

const light = new PNG({ width: w, height: h });
for (let i = 0; i < w * h * 4; i += 4) {
  light.data[i] = 0xf2; light.data[i + 1] = 0xf2; light.data[i + 2] = 0xf2;
  light.data[i + 3] = src.data[i + 3];
}
fs.writeFileSync(new URL("cloudflare-login-400-light.png", dir), PNG.sync.write(light));

const cream = new PNG({ width: w, height: h });
const inset = 8, radius = 28, bg = [0xff, 0xfb, 0xe6];
const inside = (x, y) => {
  const cx = Math.min(Math.max(x, inset + radius), w - 1 - inset - radius);
  const cy = Math.min(Math.max(y, inset + radius), h - 1 - inset - radius);
  return x >= inset && x < w - inset && y >= inset && y < h - inset &&
    (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
};
for (let y = 0; y < h; y++) {
  for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (!inside(x, y)) continue;
    const a = src.data[i + 3] / 255;
    for (let c = 0; c < 3; c++) cream.data[i + c] = Math.round(src.data[i + c] * a + bg[c] * (1 - a));
    cream.data[i + 3] = 255;
  }
}
fs.writeFileSync(new URL("cloudflare-login-400-cream.png", dir), PNG.sync.write(cream));
