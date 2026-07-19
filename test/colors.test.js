import test from "node:test";
import assert from "node:assert/strict";
import {
  COLOR_SCHEMES,
  colorFromLut,
  createColorLut,
  normalizeColorOptions,
} from "../src/colors.js";

test("built-in color schemes produce RGBA lookup tables", () => {
  assert.ok(COLOR_SCHEMES.includes("viridis"));
  const lut = createColorLut({ scheme: "grayscale", steps: 4 });
  assert.equal(lut.length, 16);
  assert.deepEqual(colorFromLut(lut, 0), [20, 20, 20, 255]);
  assert.deepEqual(colorFromLut(lut, 1), [245, 245, 245, 255]);
});

test("color options support reversal and custom stops", () => {
  const forward = createColorLut({ stops: [[0, 0, 0, 0], [1, 255, 0, 0]], steps: 2 });
  const reverse = createColorLut({ stops: [[0, 0, 0, 0], [1, 255, 0, 0]], steps: 2, reverse: true });
  assert.deepEqual(Array.from(forward.slice(0, 4)), [0, 0, 0, 255]);
  assert.deepEqual(Array.from(reverse.slice(0, 4)), [255, 0, 0, 255]);
  assert.equal(normalizeColorOptions({ domain: "data" }).domain, "data");
  const custom = normalizeColorOptions({ stops: [[0, 0, 0, 0], [1, 255, 255, 255]] });
  assert.equal(normalizeColorOptions({ scheme: "plasma" }, custom).stops, null);
  assert.throws(() => normalizeColorOptions({ domain: "other" }), /color domain/);
});
