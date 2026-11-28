import assert from "node:assert/strict";
import { test } from "node:test";
import { accentValue, clampAccent, contrast, dominant, nameColor, toHsl, type RGB } from "./accent.ts";

const WHITE: RGB = [255, 255, 255];
const DARKS: RGB[] = [[24, 24, 27], [33, 26, 24], [16, 16, 18], [36, 31, 30]];

test("the clamped accent keeps 4.5:1 on the card in both themes", () => {
  const samples: RGB[] = [[187, 25, 25], [255, 230, 0], [0, 0, 255], [10, 10, 10], [250, 250, 250], [0, 200, 120], [255, 102, 0], [128, 128, 128]];
  for (const rgb of samples) {
    const light = clampAccent(rgb, WHITE);
    assert.ok(contrast(light, WHITE) >= 4.5, `${rgb} on white: ${contrast(light, WHITE)}`);
    const dark = clampAccent(rgb, [36, 31, 30]);
    for (const card of DARKS) assert.ok(contrast(dark, card) >= 4.5, `${rgb} on ${card}: ${contrast(dark, card)}`);
    // The hue survives the clamp (greys have none to keep).
    const [h0, s0] = toHsl(rgb), [h1] = toHsl(light);
    if (s0 > 0.1) assert.ok(Math.min(Math.abs(h0 - h1), 360 - Math.abs(h0 - h1)) < 12, `${rgb}: hue ${h0} → ${h1}`);
  }
  assert.match(accentValue([187, 25, 25]), /^light-dark\(rgb\(\d+ \d+ \d+\),rgb\(\d+ \d+ \d+\)\)$/);
});

const px = (rgba: number[], n: number) => Array.from({ length: n }, () => rgba).flat();

test("the dominant colour skips transparent, grey, black and white pixels", () => {
  const icon = [...px([255, 255, 255, 255], 40), ...px([0, 0, 0, 0], 40), ...px([187, 25, 25, 255], 12), ...px([30, 30, 30, 255], 30)];
  const [r, g, b] = dominant(icon) ?? [0, 0, 0];
  assert.ok(r > 150 && g < 60 && b < 60, `${r} ${g} ${b}`);
  assert.equal(dominant(px([128, 128, 128, 255], 50)), null, "greys only");
  assert.equal(dominant([]), null);
});

test("a name gets a stable colour", () => {
  assert.deepEqual(nameColor("Example News"), nameColor("example news"));
  assert.notEqual(nameColor("Example News").join(), nameColor("A Blog").join());
});
