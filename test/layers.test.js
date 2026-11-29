import test from "node:test";
import assert from "node:assert/strict";
import { LayerRelation, PointLayer } from "../src/layers.js";

function createPlot() {
  const plot = {
    layers: new Map(),
    events: [],
    grid: {
      xs: new Float32Array([0, 1, 2]),
      ys: new Float32Array([0, 1, 2]),
      z: new Float32Array([
        0, 1, 2,
        10, 11, 12,
        20, 21, 22,
      ]),
      rows: 3,
      columns: 3,
    },
    getLayer(id) { return this.layers.get(id) ?? null; },
    _notifyLayerChanged(layer, reason) { this.events.push(["layer", layer.id, reason]); },
    _notifyRelationChanged(relation, reason) { this.events.push(["relation", relation.id, reason]); },
  };
  return plot;
}

test("PointLayer adopts matching typed columns without copying", () => {
  const plot = createPlot();
  const x = new Float32Array([0.25, 1.25]);
  const y = new Float32Array([0.5, 1.5]);
  const z = new Float32Array([5.5, 17.5]);
  const weight = new Float32Array([2, 4]);
  const layer = new PointLayer(plot, {
    id: "samples",
    data: { length: 2, columns: { x, y, z, weight } },
    attributes: { weight: "weight" },
  });
  plot.layers.set(layer.id, layer);

  assert.equal(layer.columns.x, x);
  assert.equal(layer.columns.y, y);
  assert.equal(layer.columns.z, z);
  assert.equal(layer.attributes.weight, weight);
  const memory = layer.getMemoryEstimate();
  assert.equal(memory.ownedBytes, 0);
  assert.equal(memory.referencedBytes, x.byteLength + y.byteLength + z.byteLength + weight.byteLength);
});

test("PointLayer converts records into compact columnar storage", () => {
  const plot = createPlot();
  const layer = new PointLayer(plot, {
    id: "records",
    data: [
      { key: "a", inputA: 0, inputB: 0, observed: 0.5, group: "one" },
      { key: "b", inputA: 1, inputB: 1, observed: 12, group: "two" },
    ],
    mapping: { id: "key", x: "inputA", y: "inputB", z: "observed" },
    attributes: { group: { field: "group", type: "array" } },
  });
  plot.layers.set(layer.id, layer);

  assert.ok(layer.columns.x instanceof Float32Array);
  assert.deepEqual(Array.from(layer.columns.z), [0.5, 12]);
  assert.deepEqual(layer.attributes.group, ["one", "two"]);
  assert.equal(layer.indexOfId("b"), 1);
  assert.deepEqual(layer.getPoint(1), {
    index: 1,
    id: "b",
    x: 1,
    y: 1,
    z: 12,
    layerId: "records",
  });
});

test("LayerRelation samples the surface and allocates derived fields lazily", () => {
  const plot = createPlot();
  const layer = new PointLayer(plot, {
    id: "samples",
    data: {
      length: 2,
      columns: {
        x: new Float32Array([0.5, 1.5]),
        y: new Float32Array([0.5, 1.5]),
        z: new Float32Array([6.5, 18]),
      },
    },
  });
  plot.layers.set(layer.id, layer);
  const relation = new LayerRelation(plot, {
    id: "comparison",
    source: layer,
    target: "surface",
    fields: {
      residual: "difference",
      relative: "relative-difference",
    },
    connectors: { visible: true },
  });

  assert.equal(relation.getMemoryEstimate().bytes, 0, "no relation arrays exist before first access");
  const residual = layer.getColumn("residual");
  assert.ok(residual instanceof Float32Array);
  assert.ok(Math.abs(residual[0] - 1) < 1e-6, "bilinear target at (0.5, 0.5) is 5.5");
  assert.ok(Math.abs(residual[1] - 1.5) < 1e-6, "bilinear target at (1.5, 1.5) is 16.5");
  const afterResidual = relation.getMemoryEstimate();
  assert.equal(afterResidual.targetBytes, 2 * Float32Array.BYTES_PER_ELEMENT);
  assert.equal(afterResidual.fieldCount, 1);

  const relative = layer.getColumn("relative");
  assert.ok(Math.abs(relative[0] - 1 / 5.5) < 1e-6);
  assert.equal(relation.getMemoryEstimate().fieldCount, 2);

  layer.setData({
    length: 1,
    columns: {
      x: new Float32Array([1]),
      y: new Float32Array([1]),
      z: new Float32Array([14]),
    },
  });
  assert.equal(relation.getMemoryEstimate().bytes, 0, "changing source data releases lazy relation caches");
  assert.deepEqual(Array.from(layer.getColumn("residual")), [3]);
});

test("filters allocate one byte per point only when requested", () => {
  const plot = createPlot();
  const layer = new PointLayer(plot, {
    id: "filtered",
    data: {
      length: 4,
      columns: {
        x: new Float32Array([0, 1, 2, 3]),
        y: new Float32Array([0, 0, 0, 0]),
        z: new Float32Array([0, 1, 2, 3]),
      },
    },
  });
  const before = layer.getMemoryEstimate().ownedBytes;
  layer.setFilter((point) => point.z >= 2);
  assert.equal(layer.filterMask.byteLength, 4);
  assert.equal(layer.getMemoryEstimate().ownedBytes, before + 4);
  assert.equal(layer.isIndexVisible(1), false);
  assert.equal(layer.isIndexVisible(3), true);
  layer.clearFilter();
  assert.equal(layer.filterMask, null);
});

test("retaining the original point input is opt-in", () => {
  const plot = createPlot();
  const data = [{ x: 1, y: 2, z: 3, extra: "unmapped" }];
  const compact = new PointLayer(plot, { id: "compact", data });
  assert.equal(compact.data, null);
  assert.equal(compact.getPoint(0).z, 3);
  const retained = new PointLayer(plot, { id: "retained", data, retainSource: true });
  assert.equal(retained.data, data);
  const next = [];
  retained.setData(next);
  assert.equal(retained.data, next);
  retained.destroy();
  assert.equal(retained.data, null);
});
