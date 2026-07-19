import { performance } from "node:perf_hooks";
import { createCameraBasis } from "../src/camera.js";
import { sampleFunction } from "../src/data.js";
import { generateContourLevels, generateContourSegments } from "../src/contours.js";

const grid = sampleFunction(
  (x, y) => Math.sin(x) * Math.cos(y) + 0.15 * Math.sin(2 * x + y),
  {
    rows: 301,
    columns: 301,
    xRange: [-Math.PI, Math.PI],
    yRange: [-Math.PI, Math.PI],
  },
);

const bases = [
  createCameraBasis(0, 45, 0),
  createCameraBasis(45, 45, 0),
  createCameraBasis(90, 90, 45),
  createCameraBasis(180, 225, 90),
  createCameraBasis(315, 315, 270),
];
const vertexCount = grid.rows * grid.columns;
const rawX = new Float32Array(vertexCount);
const rawY = new Float32Array(vertexCount);
const depth = new Float32Array(vertexCount);
const repeats = 30;
let checksum = 0;

const projectionStarted = performance.now();
for (let repeat = 0; repeat < repeats; repeat += 1) {
  const basis = bases[repeat % bases.length];
  for (let yIndex = 0; yIndex < grid.rows; yIndex += 1) {
    const y = grid.ys[yIndex];
    const rowOffset = yIndex * grid.columns;
    for (let xIndex = 0; xIndex < grid.columns; xIndex += 1) {
      const index = rowOffset + xIndex;
      const x = grid.xs[xIndex];
      const z = grid.z[index];
      rawX[index] = x * basis.right[0] + y * basis.right[1] + z * basis.right[2];
      rawY[index] = -(x * basis.up[0] + y * basis.up[1] + z * basis.up[2]);
      depth[index] = x * basis.forward[0] + y * basis.forward[1] + z * basis.forward[2];
    }
  }
  checksum += rawX[(repeat * 7919) % vertexCount];
}
const projectionElapsedMs = performance.now() - projectionStarted;
const projections = vertexCount * repeats;
const projectionsPerSecond = projections / (projectionElapsedMs / 1000);

const rollRepeats = 240;
const cosine = Math.SQRT1_2;
const sine = Math.SQRT1_2;
const rollStarted = performance.now();
for (let repeat = 0; repeat < rollRepeats; repeat += 1) {
  for (let index = 0; index < vertexCount; index += 1) {
    const x = rawX[index];
    const y = rawY[index];
    rawX[index] = x * cosine - y * sine;
    rawY[index] = x * sine + y * cosine;
  }
  checksum += rawY[(repeat * 3571) % vertexCount];
}
const rollElapsedMs = performance.now() - rollStarted;
const rotations = vertexCount * rollRepeats;
const rotationsPerSecond = rotations / (rollElapsedMs / 1000);

console.log(`vertices: ${vertexCount}`);
console.log(`camera passes: ${repeats}`);
console.log(`projection elapsed: ${projectionElapsedMs.toFixed(2)} ms`);
console.log(`projections/second: ${Math.round(projectionsPerSecond).toLocaleString("en-US")}`);
console.log(`roll passes: ${rollRepeats}`);
console.log(`roll elapsed: ${rollElapsedMs.toFixed(2)} ms`);
console.log(`roll vertex rotations/second: ${Math.round(rotationsPerSecond).toLocaleString("en-US")}`);
console.log(`checksum: ${checksum.toFixed(6)}`);

const contourLevels = generateContourLevels([grid.zMin, grid.zMax], { count: 12 });
const contourStarted = performance.now();
const contours = generateContourSegments(grid, contourLevels);
const contourElapsedMs = performance.now() - contourStarted;
const contourSegmentCount = contours.reduce((sum, contour) => sum + contour.segments.length / 4, 0);
console.log(`contour levels: ${contours.length}`);
console.log(`contour segments: ${contourSegmentCount.toLocaleString("en-US")}`);
console.log(`contour elapsed: ${contourElapsedMs.toFixed(2)} ms`);

import { LayerRelation, PointLayer } from "../src/layers.js";

const pointCount = 250000;
const pointX = new Float32Array(pointCount);
const pointY = new Float32Array(pointCount);
const pointZ = new Float32Array(pointCount);
for (let index = 0; index < pointCount; index += 1) {
  const x = grid.xMin + (grid.xMax - grid.xMin) * ((index * 48271 % 2147483647) / 2147483647);
  const y = grid.yMin + (grid.yMax - grid.yMin) * ((index * 69621 % 2147483629) / 2147483629);
  pointX[index] = x;
  pointY[index] = y;
  pointZ[index] = Math.sin(x) * Math.cos(y) + ((index % 17) - 8) * 0.002;
}
const layerPlot = {
  grid,
  layers: new Map(),
  getLayer(id) { return this.layers.get(id) ?? null; },
  _notifyLayerChanged() {},
  _notifyRelationChanged() {},
};
const observations = new PointLayer(layerPlot, {
  id: "benchmark-points",
  data: { length: pointCount, columns: { x: pointX, y: pointY, z: pointZ } },
});
layerPlot.layers.set(observations.id, observations);
const comparison = new LayerRelation(layerPlot, {
  id: "benchmark-relation",
  source: observations,
  fields: { residual: "difference" },
});
const relationStarted = performance.now();
const residuals = comparison.getField("residual");
const relationElapsedMs = performance.now() - relationStarted;
let residualChecksum = 0;
for (let index = 0; index < residuals.length; index += 8191) residualChecksum += residuals[index];
const layerMemory = observations.getMemoryEstimate();
const relationMemory = comparison.getMemoryEstimate();
console.log(`point layer count: ${pointCount.toLocaleString("en-US")}`);
console.log(`point layer owned bytes: ${layerMemory.ownedBytes.toLocaleString("en-US")}`);
console.log(`point layer referenced bytes: ${layerMemory.referencedBytes.toLocaleString("en-US")}`);
console.log(`surface relation elapsed: ${relationElapsedMs.toFixed(2)} ms`);
console.log(`surface relations/second: ${Math.round(pointCount / (relationElapsedMs / 1000)).toLocaleString("en-US")}`);
console.log(`lazy relation bytes: ${relationMemory.bytes.toLocaleString("en-US")}`);
console.log(`residual checksum: ${residualChecksum.toFixed(6)}`);
