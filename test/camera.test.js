import test from "node:test";
import assert from "node:assert/strict";
import {
  createCameraBasis,
  normalizeAngle45,
  projectWithBasis,
  stepAngle45,
} from "../src/camera.js";

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function length(vector) {
  return Math.sqrt(dot(vector, vector));
}

test("normalizes and wraps discrete camera angles", () => {
  assert.equal(normalizeAngle45(360), 0);
  assert.equal(normalizeAngle45(-45), 315);
  assert.equal(normalizeAngle45(46), 45);
  assert.equal(stepAngle45(315, 1), 0);
  assert.equal(stepAngle45(0, -1), 315);
});

test("camera basis is orthonormal", () => {
  const basis = createCameraBasis(135, 225, 315);
  assert.ok(Math.abs(length(basis.right) - 1) < 1e-12);
  assert.ok(Math.abs(length(basis.up) - 1) < 1e-12);
  assert.ok(Math.abs(length(basis.forward) - 1) < 1e-12);
  assert.ok(Math.abs(dot(basis.right, basis.up)) < 1e-12);
  assert.ok(Math.abs(dot(basis.right, basis.forward)) < 1e-12);
  assert.ok(Math.abs(dot(basis.up, basis.forward)) < 1e-12);
});

test("projecting the origin returns zero", () => {
  const projected = projectWithBasis(0, 0, 0, createCameraBasis(45, 45, 0));
  assert.ok(Array.from(projected).every((value) => value === 0));
});
