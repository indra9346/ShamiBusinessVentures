import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { encode } from "uqr";
import { qrFromPixels } from "../src/lib/qr-photo.ts";

/** A QR drawn as RGBA pixels, `cell` px per module, optionally light on dark (a dark-mode screenshot). */
function picture(text: string, cell: number, inverted = false) {
  const { data } = encode(text, { ecc: "M", border: 4 });
  const size = data.length * cell;
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dark = data[Math.floor(y / cell)]![Math.floor(x / cell)]! !== inverted;
      const at = (y * size + x) * 4;
      rgba[at] = rgba[at + 1] = rgba[at + 2] = dark ? 20 : 240;
      rgba[at + 3] = 255;
    }
  }
  return { rgba, size };
}

test("a photo of an invoice QR is read, dark on light and light on dark", () => {
  const link = "https://grainbazar.com/slip?c=CLKINV1611260369";
  const plain = picture(link, 6);
  assert.equal(qrFromPixels(plain.rgba, plain.size, plain.size), link);
  const dark = picture(link, 6, true);
  assert.equal(qrFromPixels(dark.rgba, dark.size, dark.size), link, "a dark-mode screenshot");
});

test("a photo with no QR gives null, not a wrong answer", () => {
  const size = 200;
  const blank = new Uint8ClampedArray(size * size * 4).fill(200);
  assert.equal(qrFromPixels(blank, size, size), null);
});

test("the scan page offers the gallery next to the camera (source checks)", () => {
  const src = readFileSync(new URL("../src/routes/slip.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(src, /type="file" accept="image\/\*"/, "a picture chooser");
  assert.ok(!/type="file" accept="image\/\*"[^>]*capture/.test(src), "no capture attribute, so the phone offers the gallery");
  assert.match(src, /qrFromPhoto\(file\)/);
  assert.equal((src.match(/<GalleryPick /g) ?? []).length, 2, "under the camera and under the Scan button");
});
