import test from "node:test";
import assert from "node:assert/strict";
import { normalizeGrid, sampleFunction } from "../src/data.js";

test("sampleFunction creates a regular row-major grid", () => {
  const grid = sampleFunction((x, y) => x + 10 * y, {
    rows: 2,
    columns: 3,
    xRange: [0, 2],
    yRange: [0, 1],
  });

  assert.deepEqual(Array.from(grid.xs), [0, 1, 2]);
  assert.deepEqual(Array.from(grid.ys), [0, 1]);
  assert.deepEqual(Array.from(grid.z), [0, 1, 2, 10, 11, 12]);
  assert.equal(grid.zMin, 0);
  assert.equal(grid.zMax, 12);
});

test("normalizeGrid rejects invalid z dimensions", () => {
  assert.throws(() => normalizeGrid({
    xs: new Float32Array([0, 1]),
    ys: new Float32Array([0, 1]),
    z: new Float32Array([0, 1, 2]),
    rows: 2,
    columns: 2,
  }), /z length/);
});

test("normalizeGrid ignores non-finite values and includes zero in z range", () => {
  const grid = normalizeGrid({
    xs: new Float32Array([0, 1]),
    ys: new Float32Array([0, 1]),
    z: new Float32Array([2, Number.NaN, 4, Number.POSITIVE_INFINITY]),
    rows: 2,
    columns: 2,
  });
  assert.equal(grid.zMin, 0);
  assert.equal(grid.zMax, 4);
  assert.equal(grid.finiteCount, 2);
  assert.equal(grid.nonFiniteCount, 2);
});

class FakeClassList {
  constructor() { this.values = new Set(); }
  add(value) { this.values.add(value); }
  remove(value) { this.values.delete(value); }
  contains(value) { return this.values.has(value); }
}

class FakeElement {
  constructor(tagName = "div") {
    this.tagName = tagName.toUpperCase();
    this.className = "";
    this.classList = new FakeClassList();
    this.style = {};
    this.children = [];
    this.listeners = new Map();
    this.clientWidth = 800;
    this.clientHeight = 560;
    this.tabIndex = -1;
  }
  append(...children) { this.children.push(...children); }
  addEventListener(name, callback) { this.listeners.set(name, callback); }
  removeEventListener(name) { this.listeners.delete(name); }
  hasAttribute(name) { return name === "tabindex" && this.tabIndex >= 0; }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
  focus() {}
  remove() { this.removed = true; }
}

function fakeContext() {
  return {
    clearRect() {}, fillRect() {}, strokeRect() {}, setTransform() {},
    save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {},
    lineTo() {}, stroke() {}, fill() {}, arc() {}, fillText() {}, setLineDash() {},
    rect() {}, clip() {}, translate() {}, rotate() {}, drawImage() {},
    createImageData(width, height) { return { width, height, data: new Uint8ClampedArray(width * height * 4) }; },
    putImageData() {},
    measureText(text) { return { width: String(text).length * 6 }; },
  };
}

class FakeCanvas extends FakeElement {
  constructor() {
    super("canvas");
    this.width = 0;
    this.height = 0;
    this.context = fakeContext();
  }
  getContext() { return this.context; }
  toDataURL(type = "image/png") { return `data:${type};base64,ZmFrZQ==`; }
  setPointerCapture() {}
  releasePointerCapture() {}
}

class FakeResizeObserver {
  constructor(callback) { this.callback = callback; }
  observe() {}
  disconnect() { this.disconnected = true; }
}

function installDOM() {
  globalThis.Element = FakeElement;
  globalThis.window = { devicePixelRatio: 3 };
  globalThis.document = {
    querySelector() { return null; },
    createElement(tagName) { return tagName === "canvas" ? new FakeCanvas() : new FakeElement(tagName); },
  };
  globalThis.ResizeObserver = FakeResizeObserver;
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => "" });

}

test("Plot3D constructs, renders, updates, and destroys with a Canvas-like DOM", async () => {
  installDOM();
  const { default: Plot3D } = await import("../src/Plot3D.js");
  const root = new FakeElement("div");
  const plot = new Plot3D({
    function: (x, y) => x - y,
    sampling: { rows: 5, columns: 7, xRange: [-1, 2], yRange: [-2, 1] },
  }, root);

  assert.equal(root.children.length, 2);
  assert.equal(plot.dpr, 2);
  assert.deepEqual(plot.getCamera(), { yaw: 45, pitch: 45, roll: 0 });
  const initialStats = plot.getRenderStats();
  assert.equal(initialStats.frontBaseDraws, 1);
  assert.equal(initialStats.rightBaseDraws, 1);
  assert.equal(initialStats.topBaseDraws, 1);
  assert.equal(initialStats.colorBarDraws, 1);
  assert.ok(plot.panelGeometry.top.colorBar);

  plot.setCamera({ yaw: 91, pitch: -44, roll: 359 });
  assert.equal(plot.getRenderStats().mainRedraws, 0, "camera commits are microtask-coalesced");
  await Promise.resolve();
  const cameraStats = plot.getRenderStats();
  assert.equal(cameraStats.mainRedraws, 1);
  assert.equal(cameraStats.frontBaseDraws, initialStats.frontBaseDraws);
  assert.equal(cameraStats.rightBaseDraws, initialStats.rightBaseDraws);
  assert.equal(cameraStats.topBaseDraws, initialStats.topBaseDraws);
  assert.deepEqual(plot.getCamera(), { yaw: 90, pitch: 315, roll: 0 });
  const orderBeforeRoll = Array.from(plot.cellOrder);
  plot.stepCamera("roll", -1);
  await Promise.resolve();
  assert.equal(plot.getCamera().roll, 315);
  assert.equal(plot.getRenderStats().rollRotations, 1);
  assert.deepEqual(Array.from(plot.cellOrder), orderBeforeRoll, "roll reuses depth ordering");
  const sampleIndex = 3 * plot.grid.columns + 2;
  const sampleProjection = plot.project(plot.grid.xs[2], plot.grid.ys[3], plot.grid.z[sampleIndex]);
  assert.ok(Math.abs(sampleProjection.x - plot.projectedX[sampleIndex]) < 1e-4);
  assert.ok(Math.abs(sampleProjection.y - plot.projectedY[sampleIndex]) < 1e-4);

  plot.setCursor({ x: 1.7, y: -1.8 });
  await Promise.resolve();
  const cursor = plot.getCursor();
  assert.equal(cursor.xIndex, 5);
  assert.equal(cursor.yIndex, 0);

  const fullView = plot.getView();
  plot.zoomView(0.5, { x: 0.5, z: 0 });
  await Promise.resolve();
  const zoomedView = plot.getView();
  assert.ok(zoomedView.x[1] - zoomedView.x[0] < fullView.x[1] - fullView.x[0]);
  assert.ok(zoomedView.z[1] - zoomedView.z[0] < fullView.z[1] - fullView.z[0]);
  assert.deepEqual(zoomedView.y, fullView.y);
  plot.panView({ x: 0.1 });
  await Promise.resolve();
  assert.notDeepEqual(plot.getView().x, zoomedView.x);
  plot.resetView(["x", "z"]);
  await Promise.resolve();
  assert.deepEqual(plot.getView(), fullView);
  assert.equal(plot.getRenderStats().viewChanges, 3);

  const front = plot.panelGeometry.front.inner;
  let wheelPrevented = false;
  plot._handleWheel({
    clientX: front.x + front.width / 2,
    clientY: front.y + front.height / 2,
    deltaY: -120,
    preventDefault() { wheelPrevented = true; },
  });
  await Promise.resolve();
  assert.equal(wheelPrevented, true);
  assert.equal(plot.getRenderStats().wheelZooms, 1);
  assert.ok(plot.getView().x[1] - plot.getView().x[0] < fullView.x[1] - fullView.x[0]);
  plot.resetView();
  await Promise.resolve();

  plot.setAxes({
    z: {
      label: "amplitude",
      unit: "V",
      format: () => "123456789",
    },
  });
  await Promise.resolve();
  assert.equal(plot.axes.z.label, "amplitude");
  assert.ok(plot.panelGeometry.front.padding.left > 54, "axis margin adapts to long labels");
  assert.equal(plot.axes.z.unit, "V");

  const commitsBeforeBatch = plot.getRenderStats().commits;
  plot.batch(() => {
    plot.setPanels({ front: false, right: true, top: false });
    plot.setCamera({ yaw: 180 });
    plot.setAxes({ colorBar: { show: false } });
  });
  await Promise.resolve();
  assert.deepEqual(plot.panels, { front: false, right: true, top: false });
  assert.equal(plot.getRenderStats().commits, commitsBeforeBatch + 1);
  assert.equal(plot.getRenderStats().batchedCommits, 1);

  const projected = plot.project(0, 0, 0);
  assert.ok(Number.isFinite(projected.x));
  assert.ok(Number.isFinite(projected.y));
  assert.equal(projected.depth, 0);

  plot.setFunction((x, y) => Math.sin(x) + Math.cos(y), {
    rows: 41, columns: 41, xRange: [-2, 2], yRange: [-2, 2],
  });
  plot.setPerformance({ maxSurfaceCells: 100 });
  await Promise.resolve();
  assert.ok(plot.cellOrder.length <= 100);
  assert.ok(plot.getRenderStats().surfaceStrideX > 1 || plot.getRenderStats().surfaceStrideY > 1);

  plot.setData({
    xs: new Float32Array([0, 1, 2]),
    ys: new Float32Array([0, 1, 2]),
    z: new Float32Array([
      0, 1, 2,
      3, Number.NaN, 5,
      6, 7, 8,
    ]),
    rows: 3,
    columns: 3,
  });
  await Promise.resolve();
  plot.setCursor({ xIndex: 1, yIndex: 1 });
  await Promise.resolve();
  assert.ok(Number.isFinite(plot.getCursor().z));
  assert.notDeepEqual([plot.getCursor().xIndex, plot.getCursor().yIndex], [1, 1]);
  assert.equal(Array.from(plot.cellValid).reduce((sum, value) => sum + value, 0), 0, "surface cells do not bridge a missing center sample");
  assert.deepEqual(plot.getDataStats(), {
    rows: 3,
    columns: 3,
    vertices: 9,
    cells: 4,
    finiteValues: 8,
    nonFiniteValues: 1,
  });

  plot.setColors({ scheme: "plasma", domain: "data", reverse: true });
  plot.setContours({ show: true, top: true, main: true, levels: [2, 4, 6] });
  await Promise.resolve();
  assert.equal(plot.getColors().scheme, "plasma");
  assert.deepEqual(plot.getContourLevels(), [2, 4, 6]);
  assert.ok(plot.getRenderStats().contourBuilds >= 1);
  assert.ok(plot.getRenderStats().contourSegments >= 0);
  assert.match(plot.toCSV(), /^x,y,z\n/);
  assert.match(plot.toDataURL({ layer: "composite" }), /^data:image\/png;base64,/);
  assert.throws(() => plot.toDataURL({ layer: "unknown" }), /Unknown export layer/);

  const observations = plot.addLayer({
    id: "observations",
    data: {
      length: 2,
      columns: {
        x: new Float32Array([0.25, 1.75]),
        y: new Float32Array([0.25, 1.75]),
        z: new Float32Array([1.5, 7.5]),
      },
    },
    style: { colorBy: "residual", colorScheme: "coolwarm" },
    sliceBehavior: { mode: "distance-fade", tolerance: 1 },
  });
  const comparison = plot.addRelation({
    id: "observation-surface",
    source: observations,
    method: "nearest",
    fields: { residual: "difference" },
    connectors: { visible: true },
  });
  assert.equal(comparison.getMemoryEstimate().bytes, 0, "derived arrays stay lazy until rendering or access");
  await Promise.resolve();
  assert.equal(plot.getLayer("observations"), observations);
  assert.equal(plot.getRelation("observation-surface"), comparison);
  const residual = observations.getColumn("residual");
  assert.equal(residual.length, 2);
  plot.select({ layerId: "observations", index: 1 });
  await Promise.resolve();
  assert.equal(plot.getSelection().point.z, 7.5);
  const selectedScreen = plot._pointPanelPosition(observations, "main", 1);
  const pickedLayerPoint = plot._pickPointLayer(selectedScreen.x + 2, selectedScreen.y - 1, 9);
  assert.equal(pickedLayerPoint.layer, observations);
  assert.equal(pickedLayerPoint.index, 1);
  plot.focusSelection({ updateCursor: true });
  await Promise.resolve();
  assert.equal(plot.getCursor().xIndex, 2);
  assert.ok(plot.getRenderStats().pointLayerDraws > 0);
  assert.ok(plot.getRenderStats().pointLayerPoints > 0);
  assert.ok(plot.getRenderStats().relationConnectorSegments > 0);

  const memory = plot.getMemoryEstimate();
  assert.ok(memory.layers.observations);
  assert.ok(memory.relations["observation-surface"]);
  assert.ok(memory.bytes > 0);
  assert.equal(memory.kib, memory.bytes / 1024);

  plot.destroy();
  assert.equal(plot.destroyed, true);
  assert.equal(root.classList.contains("plot3d-lite"), false);
});

test("initial grid, viewport budgeting, and same-size replacement share correctly ordered buffers", async () => {
  installDOM();
  const { default: Plot3D } = await import("../src/Plot3D.js");
  const data = sampleFunction((x, y) => x + 2 * y, { rows: 201, columns: 201 });
  const plot = new Plot3D({
    data,
    function() { assert.fail("initial grid should bypass sampling"); },
    cursor: { xIndex: 3, yIndex: 7 },
    panels: { front: false, right: false, top: false },
  }, new FakeElement());
  assert.equal(plot.grid.z, data.z);
  assert.deepEqual([plot.cursor.xIndex, plot.cursor.yIndex], [3, 7]);
  assert.equal(plot.getMemoryEstimate().arrays.pickBucketNext, 0);
  const { projectedX, projectedY, cellValue, cellDepth, cellOrder } = plot;
  data.z.fill(12);
  plot.setData(data).flush();
  for (const [key, value] of Object.entries({ projectedX, projectedY, cellValue, cellDepth, cellOrder })) {
    assert.equal(plot[key], value, key);
  }
  assert.ok(cellValue.every(v => v === 12));

  const initialCount = cellOrder.length;
  plot.setSize({ width: 320, height: 220 });
  assert.ok(plot.cellOrder.length < initialCount);
  plot.batch(() => {
    plot.setPerformance({ maxSurfaceCells: 100 });
    plot.stepCamera("roll", 1);
  }).flush();
  assert.ok(plot.cellOrder.length <= 100);
  assert.ok(plot.cellValid.every(Boolean));
  const orderedDepths = Array.from(plot.cellOrder, i => plot.cellDepth[i]);
  assert.deepEqual(orderedDepths, [...orderedDepths].sort((a, b) => a - b));

  const sample = plot.project(0, 0, 12);
  assert.ok(plot._pickMainVertex(sample.x, sample.y) >= 0);
  const links = plot.pickBucketNext;
  assert.equal(links.length, data.z.length);
  plot.stepCamera("yaw", 1).flush();
  assert.equal(plot.pickBucketsValid, false);
  plot._pickMainVertex(sample.x, sample.y);
  assert.equal(plot.pickBucketNext, links);
  plot.destroy();
});

test("cursor drags retain point overlays and update only the affected point slice", async () => {
  installDOM();
  const { default: Plot3D } = await import("../src/Plot3D.js");
  const plot = new Plot3D({ layers: [{ id: "p", data: [{ x: 0, y: 0, z: 0 }] }] }, new FakeElement());
  const initial = plot.getRenderStats();
  const front = plot.panelGeometry.front.inner;
  plot._pickAt({ clientX: front.x, clientY: front.y + 2 });
  plot.flush();
  assert.equal(plot.cursor.xIndex, 0);
  const right = plot.panelGeometry.right.inner;
  plot._pickAt({ clientX: right.x, clientY: right.y + 2 });
  plot.flush();
  assert.equal(plot.cursor.yIndex, 0);
  assert.equal(plot.getRenderStats().pointLayerDraws, initial.pointLayerDraws);
  const layer = plot.getLayer("p");
  layer.setSliceBehavior("distance-fade");
  plot.flush();
  const draws = plot.getRenderStats().pointLayerDraws;
  plot.setCursor({ xIndex: 17 }).flush();
  assert.equal(plot.getRenderStats().pointLayerDraws, draws + 1);
  assert.equal(plot.getRenderStats().fullRedraws, initial.fullRedraws);
  layer.setVisible(false);
  plot.flush();
  assert.equal(plot.pointPatches.size, 0);
  plot.destroy();
});

test("a sparse rectangular grid examines each candidate at most once", async () => {
  const { default: Plot3D } = await import("../src/Plot3D.js");
  const columns = 2001;
  const visited = new Set();
  const grid = { columns, rows: 2, finiteCount: 1, z: new Proxy({}, {
    get(_, index) {
      assert.ok(!visited.has(index), `sample ${index} revisited`);
      visited.add(index);
      return Number(index) === columns - 1 ? 1 : NaN;
    },
  }) };
  const nearest = Plot3D.prototype._nearestFiniteIndices.call({ grid }, 0, 0);
  assert.deepEqual(nearest, { xIndex: columns - 1, yIndex: 0 });
  assert.ok(visited.size <= grid.rows * grid.columns);
});

test("cell summaries follow nonuniform coordinates, missing samples, and reshaped grids", async () => {
  installDOM();
  const { default: Plot3D } = await import("../src/Plot3D.js");
  const xs = Float64Array.from({ length: 21 }, (_, i) => i * i / 10);
  const ys = Float64Array.from({ length: 21 }, (_, i) => i * i / 5);
  const z = Array.from({ length: xs.length * ys.length }, (_, i) => Math.sin(i / 7));
  const plot = new Plot3D({ data: { xs, ys, z }, performance: { maxSurfaceCells: 100 } }, new FakeElement());
  const { forward } = plot.basis;
  const { x: strideX, y: strideY } = plot.surfaceStride;
  assert.equal(strideX, 2);
  let expectedDepth = 0;
  for (let y = 0; y <= strideY; y += 1) {
    for (let x = 0; x <= strideX; x += 1) {
      expectedDepth += xs[x] * forward[0] + ys[y] * forward[1] + z[y * xs.length + x] * forward[2];
    }
  }
  assert.ok(Math.abs(plot.cellDepth[0] - expectedDepth / 9) < 1e-5);
  z[xs.length + 1] = null;
  plot.setData({ xs, ys, z }).flush();
  assert.equal(plot.cellValid[0], 0, "block with a missing interior sample");
  assert.equal(plot.cellValid[1], 1);
  const oldScreen = plot.projectedX;
  plot.setData({ xs: Array.from({ length: 63 }, (_, i) => i), ys: ys.slice(0, 7), z }).flush();
  assert.equal(plot.projectedX, oldScreen);
  assert.equal(plot.grid.rows, 7);
  assert.equal(plot.cellMeanX.length, Math.ceil(62 / plot.surfaceStride.x));
  assert.equal(plot.cellMeanY.length, Math.ceil(6 / plot.surfaceStride.y));
  plot.destroy();
});

test("WASD turns the rendered view in 15-degree steps and wraps at zero", async () => {
  installDOM();
  const { default: Plot3D } = await import("../src/Plot3D.js");
  const plot = new Plot3D({ camera: { yaw: 0, pitch: 0 } }, new FakeElement());
  const press = key => plot.root.listeners.get("keydown")({ key, preventDefault() {} });
  press("a");
  press("s");
  assert.deepEqual(plot.getCamera(), { yaw: 345, pitch: 345, roll: 0 });
  press("d");
  press("w");
  assert.deepEqual(plot.getCamera(), { yaw: 0, pitch: 0, roll: 0 });
  press("D");
  press("W");
  plot.flush();
  const expected = Math.PI / 12;
  assert.ok(Math.abs(plot.basis.right[0] + Math.sin(expected)) < 1e-12);
  assert.ok(Math.abs(plot.basis.forward[2] - Math.sin(expected)) < 1e-12);
  assert.deepEqual(plot.getCamera(), { yaw: 15, pitch: 15, roll: 0 });
  plot.destroy();
});

test("connectRows joins changing strike lists using only observed marks", async () => {
  installDOM();
  const { default: Plot3D } = await import("../src/Plot3D.js");
  const rows = [[92,93,94,95,96], [93,93.5,94,95,96], [92,93,94,95,96], [85,90,95,100,105]];
  const xs = [...new Set(rows.flat())].sort((a,b) => a-b);
  const z = rows.flatMap((row, r) => xs.map(x => row.includes(x) ? x + r : NaN));
  const data = { xs, ys: [0,7,14,20], z };
  const plot = new Plot3D({ data: { ...data, connectRows: true } }, new FakeElement());
  assert.equal(plot.cellOrder.length, 24);
  assert.equal(new Set(plot.triangleIndices).size, 20);
  for (const i of plot.triangleIndices) assert.ok(Number.isFinite(z[i]));
  plot.stepCamera("yaw", 1).flush();
  assert.ok(plot.cellDepth.every(Number.isFinite));
  plot.setData(data).flush();
  assert.equal(plot.triangleIndices, null);
  assert.equal(plot.cellValid.reduce((a,b) => a+b), 4);
  plot.destroy();
});
