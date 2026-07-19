import test from "node:test";
import assert from "node:assert/strict";
import { normalizeGrid } from "../src/data.js";
import { generateContourLevels, generateContourSegments } from "../src/contours.js";

test("generateContourLevels supports automatic and explicit levels", () => {
  assert.deepEqual(generateContourLevels([0, 4], { count: 3 }), [1, 2, 3]);
  assert.deepEqual(generateContourLevels([0, 4], { levels: [3, 1, 3, 9] }), [1, 3]);
});

test("marching squares emits interpolated contour segments", () => {
  const grid = normalizeGrid({
    xs: new Float32Array([0, 1]),
    ys: new Float32Array([0, 1]),
    z: new Float32Array([0, 0, 2, 2]),
    rows: 2,
    columns: 2,
  });
  const contours = generateContourSegments(grid, [1]);
  assert.equal(contours.length, 1);
  assert.equal(contours[0].value, 1);
  assert.equal(contours[0].segments.length, 4);
  const [x0, y0, x1, y1] = contours[0].segments;
  assert.ok(Math.abs(y0 - 0.5) < 1e-6);
  assert.ok(Math.abs(y1 - 0.5) < 1e-6);
  assert.deepEqual(new Set([x0, x1]), new Set([0, 1]));
});

test("marching squares skips cells containing non-finite values", () => {
  const grid = normalizeGrid({
    xs: new Float32Array([0, 1]),
    ys: new Float32Array([0, 1]),
    z: new Float32Array([0, Number.NaN, 2, 2]),
    rows: 2,
    columns: 2,
  });
  assert.equal(generateContourSegments(grid, [1])[0].segments.length, 0);
});
