import test from "node:test";
import assert from "node:assert/strict";

class FakeClassList {
  constructor() { this.values = new Set(); }
  add(value) { this.values.add(value); }
  remove(value) { this.values.delete(value); }
}

class FakeElement {
  constructor(tagName = "div") {
    this.tagName = tagName.toUpperCase();
    this.className = "";
    this.classList = new FakeClassList();
    this.style = {};
    this.children = [];
    this.listeners = new Map();
    this.clientWidth = 0;
    this.clientHeight = 0;
    this.tabIndex = -1;
  }
  append(...children) { this.children.push(...children); }
  addEventListener(name, callback) {
    const values = this.listeners.get(name) ?? new Set();
    values.add(callback);
    this.listeners.set(name, values);
  }
  removeEventListener(name, callback) { this.listeners.get(name)?.delete(callback); }
  hasAttribute(name) { return name === "tabindex" && this.tabIndex >= 0; }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
  focus() {}
  remove() { this.removed = true; }
}

function fakeContext() {
  return {
    strokes: 0,
    images: 0,
    arcs: 0,
    clearRect() {}, fillRect() {}, strokeRect() {}, setTransform() {},
    save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {},
    lineTo() {}, stroke() { this.strokes += 1; }, fill() {}, arc() { this.arcs += 1; }, fillText() {}, setLineDash() {},
    rect() {}, clip() {}, translate() {}, rotate() {}, drawImage() { this.images += 1; },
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
  toDataURL() { return "data:image/png;base64,ZmFrZQ=="; }
  setPointerCapture() {}
  releasePointerCapture() {}
}

class FakePath2D {
  constructor() { this.commands = []; }
  moveTo(x, y) { this.commands.push(["M", x, y]); }
  lineTo(x, y) { this.commands.push(["L", x, y]); }
}

class FakeResizeObserver {
  static instances = [];
  constructor(callback) {
    this.callback = callback;
    this.target = null;
    FakeResizeObserver.instances.push(this);
  }
  observe(target) { this.target = target; }
  trigger(width, height) {
    this.callback([{ target: this.target, contentRect: { width, height } }]);
  }
  disconnect() { this.disconnected = true; }
}

function dataRange(values) {
  let minimum = Infinity;
  let maximum = -Infinity;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    minimum = Math.min(minimum, value);
    maximum = Math.max(maximum, value);
  }
  return [minimum, maximum];
}

class FakeUPlot {
  static instances = [];

  constructor(options, data, target) {
    this.options = options;
    this.data = data;
    this.target = target;
    this.width = options.width;
    this.height = options.height;
    this.pxRatio = 1;
    this.bbox = { left: 42, top: 12, width: Math.max(1, this.width - 58), height: Math.max(1, this.height - 54) };
    this.ctx = fakeContext();
    this.cursor = { left: -10, top: -10 };
    this.over = new FakeElement("div");
    this.scales = {};
    for (const key of Object.keys(options.scales ?? {})) {
      const source = key === "x" ? data[0] : data[1];
      const [minimum, maximum] = dataRange(source);
      this.scales[key] = { min: minimum, max: maximum, ori: key === "x" ? 0 : 1 };
    }
    this.setDataCalls = 0;
    this.redrawCalls = 0;
    this.destroyed = false;
    FakeUPlot.instances.push(this);
    for (const hook of options.hooks?.ready ?? []) hook(this);
  }

  batch(callback) { callback(); }
  setData(data) { this.data = data; this.setDataCalls += 1; }
  setScale(key, range) {
    this.scales[key] = { ...this.scales[key], min: range.min, max: range.max };
    for (const hook of this.options.hooks?.setScale ?? []) hook(this, key);
  }
  setCursor(position, fireHook = true) {
    this.cursor = { ...position };
    if (fireHook) for (const hook of this.options.hooks?.setCursor ?? []) hook(this);
  }
  setSize(size) { this.width = size.width; this.height = size.height; }
  redraw() { this.redrawCalls += 1; }
  destroy() { this.destroyed = true; }
  valToPos(value, key, canvas = false) {
    const scale = this.scales[key];
    const ratio = (value - scale.min) / (scale.max - scale.min);
    if (key === "x") return (canvas ? this.bbox.left : 0) + ratio * this.bbox.width;
    return (canvas ? this.bbox.top : 0) + (1 - ratio) * this.bbox.height;
  }
  posToVal(position, key) {
    const scale = this.scales[key];
    const ratio = key === "x" ? position / this.bbox.width : 1 - position / this.bbox.height;
    return scale.min + ratio * (scale.max - scale.min);
  }
}

test("Option B adapter links uPlot panels while retaining custom faint families", async () => {
  globalThis.Element = FakeElement;
  globalThis.window = { devicePixelRatio: 1 };
  globalThis.Path2D = FakePath2D;
  globalThis.ResizeObserver = FakeResizeObserver;
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => "" });
  globalThis.document = {
    querySelector() { return null; },
    createElement(tagName) { return tagName === "canvas" ? new FakeCanvas() : new FakeElement(tagName); },
  };

  const [{ default: Plot3D }, { attachUPlotPanels }] = await Promise.all([
    import("../src/Plot3D.js"),
    import("../src/UPlotPanels.js"),
  ]);

  const plotRoot = new FakeElement("div");
  plotRoot.clientWidth = 640;
  plotRoot.clientHeight = 480;
  const panelHost = new FakeElement("div");
  const plot = new Plot3D({
    function: (x, y) => x + 2 * y,
    sampling: { rows: 9, columns: 11, xRange: [-2, 2], yRange: [-3, 3] },
  }, plotRoot);

  const gridRef = plot.getGridData();
  const gridCopy = plot.getGridData({ copy: true });
  assert.equal(gridRef.xs, plot.grid.xs);
  assert.notEqual(gridCopy.xs, plot.grid.xs);

  const panels = attachUPlotPanels(plot, { uPlot: FakeUPlot, maxFaintSlices: 5 }, panelHost);
  const charts = panels.getCharts();
  assert.deepEqual(plot.panels, { front: false, right: false, top: false });
  assert.ok(charts.front && charts.right && charts.top);
  assert.equal(charts.front.width, 420, "a zero-width initial layout uses the configured fallback width");
  assert.equal(charts.front.height, 246, "the fallback chart height reserves space for the panel title");
  assert.equal(panels.panelElements.front.style.height, "280px");
  assert.equal(panels.panelElements.front.style.minHeight, "240px");
  assert.equal(panels.targets.front.className, "plot3d-uplot-panels__mount");
  assert.equal(charts.front.options.series.length, 2, "only the selected curve is a normal uPlot series");
  assert.equal(charts.right.options.series.length, 2, "faint columns are not separate uPlot series");
  assert.equal(charts.front.options.hooks.drawClear.length, 1, "faint family uses one custom draw hook");
  assert.equal(charts.front.options.cursor.x, false, "the native raw-pointer vertical cursor is hidden");
  assert.equal(charts.front.options.cursor.y, false, "the native raw-pointer horizontal cursor is hidden");
  assert.equal(charts.front.options.cursor.points.show, false, "native uPlot cursor points are disabled");
  assert.equal(charts.front.over.children.length, 3, "one adapter-owned linked crosshair is installed");
  assert.ok(panels.linkedCursorElements.front.vertical.style.transform, "the linked vertical line is positioned");
  assert.ok(panels.linkedCursorElements.front.horizontal.style.transform, "the linked horizontal line is positioned");

  charts.front.options.hooks.drawClear[0](charts.front);
  assert.ok(panels.faintPathCache.front.path.commands.length > 0);

  const frontObserver = FakeResizeObserver.instances.find((observer) => observer.target === panels.targets.front);
  frontObserver.trigger(520, 360);
  assert.equal(charts.front.width, 520);
  assert.equal(charts.front.height, 360);
  charts.top.options.hooks.drawClear[0](charts.top);
  assert.equal(charts.top.ctx.images, 1, "top raster is drawn through a custom hook");

  const observations = plot.addLayer({
    id: "observations",
    data: {
      length: 3,
      columns: {
        x: new Float32Array([-1, 0, 1]),
        y: new Float32Array([-1, 0, 1]),
        z: new Float32Array([-2.8, 0.4, 3.2]),
      },
    },
    style: { colorBy: "residual" },
  });
  plot.addRelation({
    id: "comparison",
    source: observations,
    fields: { residual: "difference" },
    connectors: { visible: true },
  });
  const frontArcs = charts.front.ctx.arcs;
  const frontStrokes = charts.front.ctx.strokes;
  charts.front.options.hooks.draw[0](charts.front);
  assert.ok(charts.front.ctx.arcs > frontArcs, "point layers render through one uPlot draw hook");
  assert.ok(charts.front.ctx.strokes > frontStrokes, "relation connectors render without creating uPlot series");
  assert.equal(charts.front.options.series.length, 2, "point layers do not add normal uPlot series");

  const frontDataCalls = charts.front.setDataCalls;
  const rightDataCalls = charts.right.setDataCalls;
  const frontRedraws = charts.front.redrawCalls;
  const rightRedraws = charts.right.redrawCalls;
  plot.setCursor({ xIndex: plot.getCursor().xIndex + 1 });
  await Promise.resolve();
  assert.equal(charts.front.setDataCalls, frontDataCalls, "x-only cursor movement reuses the selected front row");
  assert.equal(charts.right.setDataCalls, rightDataCalls + 1, "x-only cursor movement updates the selected right column");
  assert.equal(charts.front.redrawCalls, frontRedraws, "unchanged front slice does not redraw its series");
  assert.equal(charts.right.redrawCalls, rightRedraws + 1, "changed right slice explicitly redraws after setData(..., false)");
  assert.match(panels.titleElements.right.textContent, /Right projection · x = /);

  const frontAfterX = charts.front.setDataCalls;
  const rightAfterX = charts.right.setDataCalls;
  const frontRedrawsAfterX = charts.front.redrawCalls;
  const rightRedrawsAfterX = charts.right.redrawCalls;
  plot.setCursor({ yIndex: plot.getCursor().yIndex + 1 });
  await Promise.resolve();
  assert.equal(charts.front.setDataCalls, frontAfterX + 1, "y movement updates the selected front row");
  assert.equal(charts.right.setDataCalls, rightAfterX, "y-only movement reuses the selected right column");
  assert.equal(charts.front.redrawCalls, frontRedrawsAfterX + 1, "changed front slice explicitly redraws after setData(..., false)");
  assert.equal(charts.right.redrawCalls, rightRedrawsAfterX, "unchanged right slice does not redraw its series");
  assert.match(panels.titleElements.front.textContent, /Front projection · y = /);

  charts.front.setScale("x", { min: -1, max: 1 });
  assert.deepEqual(plot.getView().x, [-1, 1]);
  assert.deepEqual([charts.top.scales.x.min, charts.top.scales.x.max], [-1, 1]);

  charts.top.setCursor({ left: charts.top.bbox.width * 0.75, top: charts.top.bbox.height * 0.25 });
  const linkedCursor = plot.getCursor();
  assert.ok(linkedCursor.x > 0);
  assert.ok(linkedCursor.y > 0);
  assert.match(
    panels.linkedCursorElements.top.point.style.transform,
    /translate3d\(/,
    "raw pointer input updates the single canonical linked cursor",
  );
  assert.equal(
    charts.front.cursor.left,
    -10,
    "linked updates do not fight uPlot's raw pointer state in other charts",
  );

  const redraws = charts.top.redrawCalls;
  plot.setColors({ scheme: "plasma" });
  assert.equal(charts.top.redrawCalls, redraws + 1);

  plot.setAxes({ x: { label: "angle" } });
  const rebuilt = panels.getCharts();
  assert.notEqual(rebuilt.front, charts.front, "axis changes rebuild uPlot options and chart instances");
  assert.ok(charts.front.destroyed && charts.right.destroyed && charts.top.destroyed);

  const coordinates = new Float32Array(2500);
  const dense = plot.addLayer({ id: "cloud", data: { columns: { x: coordinates, y: coordinates, z: coordinates } } });
  const drawPoints = rebuilt.front.options.hooks.draw[0];
  drawPoints(rebuilt.front);
  const raster = panels.pointRasters.get("front");
  assert.ok(raster);
  const arcs = raster.canvas.context.arcs;
  plot.setCursor({ yIndex: 0 });
  drawPoints(rebuilt.front);
  assert.equal(raster.canvas.context.arcs, arcs, "changing the selected slice reuses stationary point pixels");
  assert.equal(panels.pointRasters.get("front"), raster);
  dense.setVisible(false);
  assert.equal(panels.pointRasters.size, 0);

  panels.destroy();
  assert.deepEqual(plot.panels, { front: true, right: true, top: true });
  assert.ok(rebuilt.front.destroyed && rebuilt.right.destroyed && rebuilt.top.destroyed);
  plot.destroy();
});
