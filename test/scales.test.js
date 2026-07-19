import test from "node:test";
import assert from "node:assert/strict";

import {
  createLinearTransform,
  formatPiValue,
  formatTickValue,
  generateLinearTicks,
  niceIncrement,
  normalizeScaleRange,
  constrainLinearRange,
  zoomLinearRange,
  panLinearRange,
} from "../src/scales.js";

test("niceIncrement uses scientific-friendly 1/2/2.5/5 steps", () => {
  assert.equal(niceIncrement(0, 10, 5), 2);
  assert.equal(niceIncrement(0, 1, 4), 0.25);
});

test("generateLinearTicks includes zero without negative zero", () => {
  const ticks = generateLinearTicks(-1, 1, 400, { minSpace: 80 });
  assert.ok(ticks.values.includes(0));
  assert.equal(ticks.labels[ticks.values.indexOf(0)], "0");
  assert.ok(!ticks.values.some((value) => Object.is(value, -0)));
});

test("scientific and pi formatting are compact", () => {
  assert.equal(formatTickValue(1.2e-6, 1e-7), "1.2×10⁻⁶");
  assert.equal(formatTickValue(2.5, 2.5), "2.5");
  assert.equal(formatTickValue(0.25, 0.25), "0.25");
  assert.equal(formatPiValue(Math.PI / 2, Math.PI / 2), "π/2");
  assert.equal(formatPiValue(-Math.PI, Math.PI / 2), "−π");
  const ticks = generateLinearTicks(-Math.PI, Math.PI, 360, { minSpace: 70, format: "pi" });
  assert.ok(Math.abs(ticks.increment / Math.PI * 2 - Math.round(ticks.increment / Math.PI * 2)) < 1e-12);
  assert.ok(ticks.labels.includes("π/2") || ticks.labels.includes("π"));
});

test("linear transform maps and inverts", () => {
  const transform = createLinearTransform(-2, 2, 10, 90);
  assert.equal(transform.map(0), 50);
  assert.equal(transform.invert(70), 1);
});


test("view range helpers normalize, zoom, pan, and constrain", () => {
  assert.deepEqual(normalizeScaleRange([5, -1]), [-1, 5]);
  assert.deepEqual(constrainLinearRange([-2, 2], [0, 10]), [0, 4]);
  assert.deepEqual(zoomLinearRange([0, 10], 5, 0.5, [0, 10]), [2.5, 7.5]);
  assert.deepEqual(panLinearRange([2, 6], 10, [0, 10]), [6, 10]);
});
