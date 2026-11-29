import { createColorLut } from "./colors.js";
import { formatTickValue } from "./scales.js";

const PANEL_NAMES = Object.freeze(["front", "right", "top"]);
const PI_INCREMENTS = Object.freeze([
  Math.PI / 24,
  Math.PI / 12,
  Math.PI / 8,
  Math.PI / 6,
  Math.PI / 4,
  Math.PI / 3,
  Math.PI / 2,
  Math.PI,
  2 * Math.PI,
  4 * Math.PI,
  8 * Math.PI,
  16 * Math.PI,
]);

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

function resolveElement(value, name) {
  if (typeof value === "string") value = document.querySelector(value);
  if (!(value instanceof Element)) throw new TypeError(`${name} must be a DOM element or selector`);
  return value;
}

function lowerBound(values, target) {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (values[middle] < target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function upperBound(values, target) {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (values[middle] <= target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function sliceIndices(count, maximum) {
  if (count <= maximum) return Array.from({ length: count }, (_, index) => index);
  const result = [];
  const step = (count - 1) / Math.max(1, maximum - 1);
  let previous = -1;
  for (let index = 0; index < maximum; index += 1) {
    const value = Math.round(index * step);
    if (value !== previous) result.push(value);
    previous = value;
  }
  return result;
}

function axisTitle(axis, fallback) {
  const label = axis?.label || fallback;
  return axis?.unit ? `${label} (${axis.unit})` : label;
}

function axisValues(axis) {
  return (_plot, splits, _axisIndex, _space, increment) => {
    const format = axis?.format ?? "auto";
    if (typeof format === "function") return splits.map((value) => format(value, increment));
    return splits.map((value) => formatTickValue(value, increment, format));
  };
}

function axisIncrements(axis) {
  return axis?.format === "pi" ? [...PI_INCREMENTS] : undefined;
}

function getTheme(plot, options) {
  const style = typeof getComputedStyle === "function" ? getComputedStyle(plot.root) : null;
  const value = (key, cssName, fallback) => options[key]
    || style?.getPropertyValue(cssName).trim()
    || fallback;
  return {
    text: value("text", "--plot3d-text", "#111827"),
    muted: value("muted", "--plot3d-muted", "#64748b"),
    border: value("border", "--plot3d-border", "#cbd5e1"),
    accent: value("accent", "--plot3d-accent", "#2563eb"),
    first: value("first", "--plot3d-first-slice", "#2563eb"),
    second: value("second", "--plot3d-second-slice", "#b45309"),
  };
}

function finiteRange(range, fallback) {
  if (Array.isArray(range) && Number.isFinite(range[0]) && Number.isFinite(range[1]) && range[1] > range[0]) {
    return [range[0], range[1]];
  }
  return [...fallback];
}

function averageCell(grid, xIndex, yIndex) {
  const a = yIndex * grid.columns + xIndex;
  const values = [
    grid.z[a],
    grid.z[a + 1],
    grid.z[a + grid.columns],
    grid.z[a + grid.columns + 1],
  ];
  if (!values.every(Number.isFinite)) return Number.NaN;
  return (values[0] + values[1] + values[2] + values[3]) * 0.25;
}

function createPanelTarget(root, name) {
  const element = document.createElement("div");
  element.className = `plot3d-uplot-panels__panel plot3d-uplot-panels__panel--${name}`;
  root.append(element);
  return element;
}

/**
 * Optional uPlot-backed front, right, and top inspectors.
 *
 * The adapter intentionally receives the uPlot constructor through options so
 * importing plot3d-lite/uplot never makes uPlot a mandatory core dependency.
 */
export default class UPlotPanels {
  constructor(plot, options = {}, target = null) {
    if (!plot || typeof plot.getGridData !== "function" || typeof plot.on !== "function") {
      throw new TypeError("plot must be a Plot3D instance with event support");
    }
    if (typeof document === "undefined") throw new Error("UPlotPanels requires a browser DOM");
    if (typeof options.uPlot !== "function") throw new TypeError("options.uPlot must be the uPlot constructor");

    this.plot = plot;
    this.UPlot = options.uPlot;
    this.options = {
      ...options,
      front: options.front !== false,
      right: options.right !== false,
      top: options.top !== false,
      maxFaintSlices: Math.max(2, Math.round(Number(options.maxFaintSlices) || 36)),
      faintAlpha: clamp(Number(options.faintAlpha ?? 0.18), 0, 1),
      faintWidth: Math.max(0.25, Number(options.faintWidth) || 1),
      disableInternalPanels: options.disableInternalPanels !== false,
      restoreInternalPanels: options.restoreInternalPanels !== false,
      wheelZoom: options.wheelZoom !== false,
      doubleClickReset: options.doubleClickReset !== false,
      width: Math.max(240, Math.round(Number(options.width) || 420)),
      height: Math.max(240, Math.round(Number(options.height) || 280)),
      minHeight: Math.max(180, Math.round(Number(options.minHeight) || 240)),
      titleHeight: Math.max(24, Math.round(Number(options.titleHeight) || 34)),
    };
    this.theme = getTheme(plot, options.theme ?? {});
    this.destroyed = false;
    this.syncingView = false;
    this.syncingCursor = false;
    this.dataVersion = 0;
    this.pointRasters = new Map();
    this.faintPathCache = { front: null, right: null };
    this.topRaster = null;
    this.topRasterKey = "";
    this.frontValues = [];
    this.rightValues = [];
    this.frontSliceIndex = -1;
    this.rightSliceIndex = -1;
    this.cleanups = [];
    this.interactionCleanups = [];
    this.resizeObservers = [];
    this.layoutFrame = 0;
    this.layoutTimer = 0;
    this.charts = { front: null, right: null, top: null };
    this.panelElements = { front: null, right: null, top: null };
    this.titleElements = { front: null, right: null, top: null };
    this.linkedCursorElements = { front: null, right: null, top: null };
    this.previousPanels = { ...plot.panels };

    this.targets = this._resolveTargets(options.targets, target);
    if (this.options.disableInternalPanels) plot.setPanels({ front: false, right: false, top: false });

    this._createCharts();
    this._subscribe();
    this._applyView(plot.getView());
    this._syncCursor(plot.getCursor());
    this._installResizeObservers();
    this._scheduleLayoutSync();
  }

  _resolveTargets(targets, target) {
    if (targets) {
      const resolved = {};
      for (const name of PANEL_NAMES) {
        if (!this.options[name]) continue;
        const panel = resolveElement(targets[name], `targets.${name}`);
        this.panelElements[name] = panel;
        resolved[name] = this._prepareTarget(panel, false, name);
      }
      this.root = null;
      this.ownsRoot = false;
      return resolved;
    }

    const host = resolveElement(target, "target");
    const root = document.createElement("div");
    root.className = "plot3d-uplot-panels";
    root.style.width = "100%";
    if (typeof root.style.setProperty === "function") {
      root.style.setProperty("--plot3d-uplot-panel-height", `${this.options.height}px`);
    }
    host.append(root);
    this.root = root;
    this.ownsRoot = true;
    const resolved = {};
    for (const name of PANEL_NAMES) {
      if (!this.options[name]) continue;
      const panel = createPanelTarget(root, name);
      this.panelElements[name] = panel;
      resolved[name] = this._prepareTarget(panel, true, name);
    }
    return resolved;
  }

  _prepareTarget(panel, owned, name) {
    panel.style.width = panel.style.width || "100%";
    panel.style.minHeight = `${this.options.minHeight}px`;
    if (owned || !panel.style.height) panel.style.height = `${this.options.height}px`;
    panel.classList?.add?.("plot3d-uplot-panels__panel");
    panel.classList?.add?.(`plot3d-uplot-panels__panel--${name}`);

    const title = document.createElement("div");
    title.className = "plot3d-uplot-panels__title";
    title.textContent = name === "front" ? "Front projection" : name === "right" ? "Right projection" : "Top projection";
    this.titleElements[name] = title;

    const mount = document.createElement("div");
    mount.className = "plot3d-uplot-panels__mount";
    mount.style.width = "100%";
    mount.style.minHeight = "0";
    panel.append(title, mount);
    return mount;
  }

  _createCharts() {
    const grid = this.plot.getGridData();
    const cursor = this.plot.getCursor();
    if (this.options.front) this.charts.front = this._createChartSafely("front", () => this._createFrontChart(grid, cursor));
    if (this.options.right) this.charts.right = this._createChartSafely("right", () => this._createRightChart(grid, cursor));
    if (this.options.top) this.charts.top = this._createChartSafely("top", () => this._createTopChart(grid));
  }

  _createChartSafely(name, create) {
    const target = this.targets[name];
    try {
      return create();
    } catch (error) {
      const message = document.createElement("div");
      message.className = "plot3d-uplot-panels__error";
      message.textContent = `Unable to render the ${name} projection: ${error?.message || error}`;
      if (typeof target.replaceChildren === "function") target.replaceChildren(message);
      else target.append(message);
      throw error;
    }
  }

  _chartSize(target, observedRect = null) {
    const rect = observedRect ?? target.getBoundingClientRect?.();
    const measuredWidth = Number(rect?.width) || Number(target.clientWidth) || 0;
    const measuredHeight = Number(rect?.height) || Number(target.clientHeight) || 0;
    const fallbackHeight = Math.max(140, this.options.height - this.options.titleHeight);
    const minimumChartHeight = Math.max(140, this.options.minHeight - this.options.titleHeight);
    const width = measuredWidth >= 120 ? measuredWidth : this.options.width;
    const height = measuredHeight >= minimumChartHeight ? measuredHeight : fallbackHeight;
    return {
      width: Math.max(240, Math.round(width)),
      height: Math.max(minimumChartHeight, Math.round(height)),
    };
  }

  _commonOptions(target, panel, axes, hooks = {}) {
    const size = this._chartSize(target);
    return {
      ...size,
      title: null,
      legend: { show: false },
      drawOrder: ["series", "axes"],
      scales: {},
      axes,
      cursor: {
        // Keep uPlot's pointer tracking and drag behavior, but hide its native
        // cursor graphics. A single canonical linked cursor is rendered by the
        // adapter so the raw pointer and snapped grid cursor never compete.
        show: true,
        x: false,
        y: false,
        drag: { x: true, y: true, setScale: true },
        points: { show: false },
      },
      hooks: {
        drawClear: [
          panel === "top"
            ? (chart) => this._drawTopRaster(chart)
            : (chart) => this._drawFaintFamily(panel, chart),
          ...(hooks.drawClear ?? []),
        ],
        draw: [
          (chart) => this._drawPointLayers(panel, chart),
          ...(hooks.draw ?? []),
        ],
        setScale: [
          (chart, scaleKey) => this._handleChartScale(panel, chart, scaleKey),
          ...(hooks.setScale ?? []),
        ],
        setCursor: [
          (chart) => this._handleChartCursor(panel, chart),
          ...(hooks.setCursor ?? []),
        ],
        ready: [
          (chart) => {
            this._installLinkedCursor(panel, chart);
            this._installChartInteraction(panel, chart);
          },
          ...(hooks.ready ?? []),
        ],
      },
    };
  }

  _axis(axisName, scale, side) {
    const axis = this.plot.getAxes()[axisName];
    return {
      show: axis.show !== false,
      scale,
      side,
      label: axisTitle(axis, axisName),
      values: axisValues(axis),
      incrs: axisIncrements(axis),
      space: Math.max(24, Number(axis.minSpace) || (side === 2 ? 52 : 42)),
      stroke: this.theme.text,
      grid: { show: axis.grid !== false, stroke: this.theme.border, width: 1 },
      ticks: { show: true, stroke: this.theme.muted, width: 1, size: 5 },
      border: { show: true, stroke: this.theme.border, width: 1 },
    };
  }

  _createFrontChart(grid, cursor) {
    const target = this.targets.front;
    this.frontValues = new Array(grid.columns);
    this._fillFrontValues(grid, cursor.yIndex);
    this.frontSliceIndex = cursor.yIndex;
    const view = this.plot.getView();
    const options = this._commonOptions(target, "front", [
      this._axis("x", "x", 2),
      this._axis("z", "z", 3),
    ]);
    options.scales = {
      x: { time: false, auto: false, range: [...view.x] },
      z: { auto: false, range: [...view.z] },
    };
    options.series = [
      {},
      {
        label: "selected y slice",
        scale: "z",
        stroke: this.theme.first,
        width: 2,
        spanGaps: false,
        points: { show: false },
      },
    ];
    return new this.UPlot(options, [grid.xs, this.frontValues], target);
  }

  _createRightChart(grid, cursor) {
    const target = this.targets.right;
    this.rightValues = new Array(grid.rows);
    this._fillRightValues(grid, cursor.xIndex);
    this.rightSliceIndex = cursor.xIndex;
    const view = this.plot.getView();
    const options = this._commonOptions(target, "right", [
      this._axis("y", "x", 2),
      this._axis("z", "z", 3),
    ]);
    options.scales = {
      x: { time: false, auto: false, range: [...view.y] },
      z: { auto: false, range: [...view.z] },
    };
    options.series = [
      {},
      {
        label: "selected x slice",
        scale: "z",
        stroke: this.theme.second,
        width: 2,
        spanGaps: false,
        points: { show: false },
      },
    ];
    return new this.UPlot(options, [grid.ys, this.rightValues], target);
  }

  _createTopChart(grid) {
    const target = this.targets.top;
    const x = new Float64Array([grid.xMin, grid.xMax]);
    const y = new Float64Array([grid.yMin, grid.yMax]);
    const view = this.plot.getView();
    const options = this._commonOptions(target, "top", [
      this._axis("x", "x", 2),
      this._axis("y", "y", 3),
    ]);
    options.scales = {
      x: { time: false, auto: false, range: [...view.x] },
      y: { auto: false, range: [...view.y] },
    };
    options.series = [
      {},
      { show: false, scale: "y", points: { show: false } },
    ];
    return new this.UPlot(options, [x, y], target);
  }

  _subscribe() {
    this.cleanups.push(
      this.plot.on("data", () => this._handleData()),
      this.plot.on("cursor", (cursor) => this._syncCursor(cursor)),
      this.plot.on("view", (view) => {
        if (!this.syncingView) this._applyView(view);
      }),
      this.plot.on("axes", () => this._rebuildCharts()),
      this.plot.on("colors", () => {
        this.topRaster = null;
        this.topRasterKey = "";
        this.charts.top?.redraw(false, false);
      }),
      this.plot.on("layer", () => this._redrawPointLayers()),
      this.plot.on("relation", () => this._redrawPointLayers()),
      this.plot.on("selection", () => this._redrawPointLayers()),
      this.plot.on("destroy", () => this.destroy({ restoreInternalPanels: false })),
    );
  }

  _handleData() {
    if (this.destroyed) return;
    this.dataVersion += 1;
    this.pointRasters.clear();
    this.faintPathCache = { front: null, right: null };
    this.topRaster = null;
    this.topRasterKey = "";
    const grid = this.plot.getGridData();
    const cursor = this.plot.getCursor();

    if (this.charts.front) {
      this.frontValues = new Array(grid.columns);
      this._fillFrontValues(grid, cursor.yIndex);
      this.frontSliceIndex = cursor.yIndex;
      this._replaceChartData(this.charts.front, [grid.xs, this.frontValues], true);
    }
    if (this.charts.right) {
      this.rightValues = new Array(grid.rows);
      this._fillRightValues(grid, cursor.xIndex);
      this.rightSliceIndex = cursor.xIndex;
      this._replaceChartData(this.charts.right, [grid.ys, this.rightValues], true);
    }
    if (this.charts.top) {
      this._replaceChartData(this.charts.top, [
        new Float64Array([grid.xMin, grid.xMax]),
        new Float64Array([grid.yMin, grid.yMax]),
      ], true);
    }
    this._applyView(this.plot.getView());
    this._syncCursor(cursor);
  }

  _rebuildCharts() {
    if (this.destroyed) return;
    this.pointRasters.clear();
    for (const cleanup of this.interactionCleanups.splice(0)) cleanup();
    for (const observer of this.resizeObservers.splice(0)) observer.disconnect();
    for (const name of PANEL_NAMES) {
      this.charts[name]?.destroy();
      this.charts[name] = null;
    }
    this.faintPathCache = { front: null, right: null };
    this.linkedCursorElements = { front: null, right: null, top: null };
    this._createCharts();
    this._applyView(this.plot.getView());
    this._syncCursor(this.plot.getCursor());
    this._installResizeObservers();
    this._scheduleLayoutSync();
  }

  _fillFrontValues(grid, yIndex) {
    const offset = yIndex * grid.columns;
    for (let xIndex = 0; xIndex < grid.columns; xIndex += 1) {
      const value = grid.z[offset + xIndex];
      this.frontValues[xIndex] = Number.isFinite(value) ? value : null;
    }
  }

  _fillRightValues(grid, xIndex) {
    for (let yIndex = 0; yIndex < grid.rows; yIndex += 1) {
      const value = grid.z[yIndex * grid.columns + xIndex];
      this.rightValues[yIndex] = Number.isFinite(value) ? value : null;
    }
  }

  _replaceChartData(chart, data, recalcAxes = false) {
    // uPlot intentionally does not commit a render when resetScales is false.
    // Preserve the linked scale ranges, then explicitly rebuild the selected
    // series path so cursor changes from the axonometric view are visible now.
    chart.setData(data, false);
    chart.redraw(true, recalcAxes);
  }

  _updatePanelTitles(cursor) {
    const format = (value) => Number.isFinite(value) ? Number(value.toPrecision(5)).toString() : "—";
    if (this.titleElements.front) this.titleElements.front.textContent = `Front projection · y = ${format(cursor.y)}`;
    if (this.titleElements.right) this.titleElements.right.textContent = `Right projection · x = ${format(cursor.x)}`;
    if (this.titleElements.top) this.titleElements.top.textContent = `Top projection · x = ${format(cursor.x)}, y = ${format(cursor.y)}`;
  }

  _applyView(view, sourcePanel = null) {
    if (this.destroyed) return;
    this.syncingView = true;
    try {
      const apply = (name, callback) => {
        const chart = this.charts[name];
        if (!chart || name === sourcePanel) return;
        chart.batch(callback);
      };
      apply("front", () => {
        this.charts.front.setScale("x", { min: view.x[0], max: view.x[1] });
        this.charts.front.setScale("z", { min: view.z[0], max: view.z[1] });
      });
      apply("right", () => {
        this.charts.right.setScale("x", { min: view.y[0], max: view.y[1] });
        this.charts.right.setScale("z", { min: view.z[0], max: view.z[1] });
      });
      apply("top", () => {
        this.charts.top.setScale("x", { min: view.x[0], max: view.x[1] });
        this.charts.top.setScale("y", { min: view.y[0], max: view.y[1] });
      });
    } finally {
      this.syncingView = false;
    }
    this._syncCursor(this.plot.getCursor());
  }

  _handleChartScale(panel, chart, scaleKey) {
    if (this.destroyed || this.syncingView) return;
    const scale = chart.scales[scaleKey];
    if (!scale || !Number.isFinite(scale.min) || !Number.isFinite(scale.max)) return;

    let axis = null;
    if (panel === "front") axis = scaleKey === "x" ? "x" : scaleKey === "z" ? "z" : null;
    else if (panel === "right") axis = scaleKey === "x" ? "y" : scaleKey === "z" ? "z" : null;
    else if (panel === "top") axis = scaleKey === "x" ? "x" : scaleKey === "y" ? "y" : null;
    if (!axis) return;

    this.syncingView = true;
    try {
      this.plot.setView({ [axis]: [scale.min, scale.max] });
    } finally {
      this.syncingView = false;
    }
    this.faintPathCache[panel] = null;
    this._applyView(this.plot.getView(), panel);
  }

  _handleChartCursor(panel, chart) {
    if (this.destroyed || this.syncingCursor || chart.cursor.left < 0) return;
    const position = {};
    if (panel === "front") {
      position.x = chart.posToVal(chart.cursor.left, "x");
    } else if (panel === "right") {
      position.y = chart.posToVal(chart.cursor.left, "x");
    } else {
      position.x = chart.posToVal(chart.cursor.left, "x");
      position.y = chart.posToVal(chart.cursor.top, "y");
    }
    this.plot.setCursor(position);
  }

  _syncCursor(cursor) {
    if (this.destroyed) return;
    const grid = this.plot.getGridData();
    this._updatePanelTitles(cursor);
    this.syncingCursor = true;
    try {
      if (this.charts.front) {
        if (this.frontSliceIndex !== cursor.yIndex) {
          this._fillFrontValues(grid, cursor.yIndex);
          this.frontSliceIndex = cursor.yIndex;
          this._replaceChartData(this.charts.front, [grid.xs, this.frontValues]);
        }
        this._setLinkedCursor("front", this.charts.front, cursor.x, cursor.z, "x", "z");
      }
      if (this.charts.right) {
        if (this.rightSliceIndex !== cursor.xIndex) {
          this._fillRightValues(grid, cursor.xIndex);
          this.rightSliceIndex = cursor.xIndex;
          this._replaceChartData(this.charts.right, [grid.ys, this.rightValues]);
        }
        this._setLinkedCursor("right", this.charts.right, cursor.y, cursor.z, "x", "z");
      }
      if (this.charts.top) {
        this._setLinkedCursor("top", this.charts.top, cursor.x, cursor.y, "x", "y");
      }
    } finally {
      this.syncingCursor = false;
    }
  }

  _installLinkedCursor(panel, chart) {
    const vertical = document.createElement("div");
    vertical.className = "plot3d-uplot-linked-cursor plot3d-uplot-linked-cursor--vertical";
    const horizontal = document.createElement("div");
    horizontal.className = "plot3d-uplot-linked-cursor plot3d-uplot-linked-cursor--horizontal";
    const point = document.createElement("div");
    point.className = `plot3d-uplot-linked-cursor__point plot3d-uplot-linked-cursor__point--${panel}`;
    chart.over.append(vertical, horizontal, point);
    this.linkedCursorElements[panel] = { vertical, horizontal, point };
  }

  _setLinkedCursor(panel, chart, horizontalValue, verticalValue, horizontalScale, verticalScale) {
    const elements = this.linkedCursorElements[panel];
    if (!elements) return;
    const left = chart.valToPos(horizontalValue, horizontalScale);
    const top = chart.valToPos(verticalValue, verticalScale);
    const width = Number(chart.bbox?.width) || Number(chart.over?.clientWidth) || 0;
    const height = Number(chart.bbox?.height) || Number(chart.over?.clientHeight) || 0;
    const visible = Number.isFinite(left)
      && Number.isFinite(top)
      && left >= 0
      && top >= 0
      && left <= width
      && top <= height;

    for (const element of Object.values(elements)) element.style.display = visible ? "" : "none";
    if (!visible) return;

    // Whole-pixel transforms keep the one-pixel lines stable on mobile GPUs.
    const x = Math.round(left);
    const y = Math.round(top);
    elements.vertical.style.transform = `translate3d(${x}px, 0, 0)`;
    elements.horizontal.style.transform = `translate3d(0, ${y}px, 0)`;
    elements.point.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
  }

  _redrawPointLayers() {
    if (this.destroyed) return;
    this.pointRasters.clear();
    for (const name of PANEL_NAMES) this.charts[name]?.redraw(false, false);
  }

  _pointSliceAlpha(layer, panel, index) {
    const behavior = layer.sliceBehavior;
    if (behavior.mode === "hidden") return 0;
    if (behavior.mode === "all" || panel === "top") return 1;
    const selection = this.plot.selection;
    if (behavior.mode === "selected-only") {
      return selection?.layerId === layer.id && selection.index === index ? 1 : 0;
    }
    const cursor = this.plot.getCursor();
    const grid = this.plot.getGridData();
    const coordinate = panel === "front" ? layer.columns.y[index] : layer.columns.x[index];
    const cursorValue = panel === "front" ? cursor.y : cursor.x;
    const dataMinimum = panel === "front" ? grid.yMin : grid.xMin;
    const dataMaximum = panel === "front" ? grid.yMax : grid.xMax;
    const sampleCount = panel === "front" ? grid.rows : grid.columns;
    const tolerance = behavior.tolerance
      ?? Math.max(1e-12, (dataMaximum - dataMinimum) / Math.max(1, sampleCount - 1) * 0.55);
    const distance = Math.abs(coordinate - cursorValue);
    if (behavior.mode === "nearest" || behavior.mode === "within-tolerance") return distance <= tolerance ? 1 : 0;
    if (behavior.mode === "distance-fade") {
      if (distance > tolerance * 4) return 0;
      return Math.max(behavior.minOpacity, 1 - distance / (tolerance * 4));
    }
    return 1;
  }

  _uPlotPointPosition(layer, panel, chart, index, targetZ = null) {
    const x = layer.columns.x[index];
    const y = layer.columns.y[index];
    const z = targetZ ?? layer.columns.z[index];
    if (![x, y, z].every(Number.isFinite)) return null;
    if (panel === "front") return { x: chart.valToPos(x, "x", true), y: chart.valToPos(z, "z", true) };
    if (panel === "right") return { x: chart.valToPos(y, "x", true), y: chart.valToPos(z, "z", true) };
    return { x: chart.valToPos(x, "x", true), y: chart.valToPos(y, "y", true) };
  }

  _drawPointRelationConnectors(panel, chart, layer, context) {
    if (panel === "top") return;
    for (const relation of this.plot.getRelations()) {
      if (relation.source !== layer || !relation.connectors.visible) continue;
      const targets = relation.getTargetValues();
      context.save();
      context.strokeStyle = relation.connectors.color;
      context.globalAlpha = relation.connectors.opacity;
      context.lineWidth = relation.connectors.lineWidth * chart.pxRatio;
      context.beginPath();
      let count = 0;
      for (let index = 0; index < layer.length; index += 1) {
        if (!layer.isIndexVisible(index) || this._pointSliceAlpha(layer, panel, index) <= 0) continue;
        const source = this._uPlotPointPosition(layer, panel, chart, index);
        const target = this._uPlotPointPosition(layer, panel, chart, index, targets[index]);
        if (!source || !target) continue;
        context.moveTo(source.x, source.y);
        context.lineTo(target.x, target.y);
        count += 1;
      }
      if (count) context.stroke();
      context.restore();
    }
  }

  _drawPointLayer(panel, chart, layer, context) {
    const style = layer.style;
    if (!style.visible || !layer.length) return;
    const selectedIndex = this.plot.selection?.layerId === layer.id ? this.plot.selection.index : -1;
    const colorValues = style.colorBy ? layer.getColumn(style.colorBy) : null;
    const colorRange = colorValues
      ? ((Array.isArray(style.colorRange) || ArrayBuffer.isView(style.colorRange)) ? style.colorRange : layer.getFieldRange(style.colorBy))
      : null;
    const colors = colorValues ? layer.getColorCssLut() : null;
    const colorSpan = colorRange ? Math.max(1e-12, colorRange[1] - colorRange[0]) : 1;
    const sizeValues = style.sizeBy ? layer.getColumn(style.sizeBy) : null;
    const sizeRange = sizeValues ? layer.getFieldRange(style.sizeBy) : null;
    const sizeSpan = sizeRange ? Math.max(1e-12, sizeRange[1] - sizeRange[0]) : 1;

    this._drawPointRelationConnectors(panel, chart, layer, context);
    context.save();
    context.strokeStyle = style.stroke;
    context.lineWidth = style.lineWidth * chart.pxRatio;
    const uniformAlpha = layer.sliceBehavior.mode === "all" || panel === "top";
    const supportsArcPath = typeof Path2D !== "undefined" && typeof Path2D.prototype?.arc === "function";
    if (!colorValues && uniformAlpha) {
      context.globalAlpha = style.opacity;
      context.fillStyle = style.color;
      context.beginPath();
      let count = 0;
      for (let index = 0; index < layer.length; index += 1) {
        if (index === selectedIndex || !layer.isIndexVisible(index)) continue;
        const point = this._uPlotPointPosition(layer, panel, chart, index);
        if (!point) continue;
        let radius = style.radius;
        if (sizeValues && Number.isFinite(sizeValues[index])) {
          const t = clamp((sizeValues[index] - sizeRange[0]) / sizeSpan, 0, 1);
          radius = style.sizeRange[0] + (style.sizeRange[1] - style.sizeRange[0]) * t;
        }
        radius *= chart.pxRatio;
        context.moveTo(point.x + radius, point.y);
        context.arc(point.x, point.y, radius, 0, Math.PI * 2);
        count += 1;
      }
      if (count) {
        context.fill();
        if (style.lineWidth > 0) context.stroke();
      }
    } else if (colorValues && uniformAlpha && supportsArcPath) {
      const paths = new Array(colors.length);
      for (let index = 0; index < layer.length; index += 1) {
        if (index === selectedIndex || !layer.isIndexVisible(index)) continue;
        const point = this._uPlotPointPosition(layer, panel, chart, index);
        const colorValue = colorValues[index];
        if (!point || !Number.isFinite(colorValue)) continue;
        let radius = style.radius;
        if (sizeValues && Number.isFinite(sizeValues[index])) {
          const sizeT = clamp((sizeValues[index] - sizeRange[0]) / sizeSpan, 0, 1);
          radius = style.sizeRange[0] + (style.sizeRange[1] - style.sizeRange[0]) * sizeT;
        }
        radius *= chart.pxRatio;
        const colorT = clamp((colorValue - colorRange[0]) / colorSpan, 0, 1);
        const bucket = Math.round(colorT * (colors.length - 1));
        const path = paths[bucket] ?? (paths[bucket] = new Path2D());
        path.moveTo(point.x + radius, point.y);
        path.arc(point.x, point.y, radius, 0, Math.PI * 2);
      }
      context.globalAlpha = style.opacity;
      for (let bucket = 0; bucket < paths.length; bucket += 1) {
        const path = paths[bucket];
        if (!path) continue;
        context.fillStyle = colors[bucket];
        context.fill(path);
        if (style.lineWidth > 0) context.stroke(path);
      }
    } else {
      for (let index = 0; index < layer.length; index += 1) {
        if (index === selectedIndex || !layer.isIndexVisible(index)) continue;
        const sliceAlpha = this._pointSliceAlpha(layer, panel, index);
        if (sliceAlpha <= 0) continue;
        const point = this._uPlotPointPosition(layer, panel, chart, index);
        if (!point) continue;
        let radius = style.radius;
        if (sizeValues && Number.isFinite(sizeValues[index])) {
          const t = clamp((sizeValues[index] - sizeRange[0]) / sizeSpan, 0, 1);
          radius = style.sizeRange[0] + (style.sizeRange[1] - style.sizeRange[0]) * t;
        }
        if (colorValues && Number.isFinite(colorValues[index])) {
          const t = clamp((colorValues[index] - colorRange[0]) / colorSpan, 0, 1);
          context.fillStyle = colors[Math.round(t * (colors.length - 1))];
        } else {
          context.fillStyle = style.color;
        }
        context.globalAlpha = style.opacity * sliceAlpha;
        context.beginPath();
        context.arc(point.x, point.y, radius * chart.pxRatio, 0, Math.PI * 2);
        context.fill();
        if (style.lineWidth > 0) context.stroke();
      }
    }
    if (selectedIndex >= 0 && layer.isIndexVisible(selectedIndex)) {
      const point = this._uPlotPointPosition(layer, panel, chart, selectedIndex);
      if (point) {
        context.globalAlpha = 1;
        context.fillStyle = style.color;
        context.strokeStyle = style.selectedStroke;
        context.lineWidth = style.selectedLineWidth * chart.pxRatio;
        context.beginPath();
        context.arc(point.x, point.y, style.selectedRadius * chart.pxRatio, 0, Math.PI * 2);
        context.fill();
        context.stroke();
      }
    }
    context.restore();
  }

  _drawPointLayers(panel, chart) {
    const layers = this.plot.getLayers().filter(layer => layer.style.visible && layer.length);
    if (!layers.length) return;
    const context = chart.ctx;
    const { left, top, width, height } = chart.bbox;
    context.save();
    context.beginPath();
    context.rect(left, top, width, height);
    context.clip();

    // uPlot clears its canvas to change the active slice. Cache dense, stationary
    // layers below the first cursor-dependent layer, preserving painter order.
    let cachedCount = 0;
    if (panel !== "top") {
      let pointCount = 0;
      for (const layer of layers) {
        if (layer.sliceDependsOnCursor) break;
        cachedCount += 1;
        pointCount += layer.length;
      }
      if (pointCount < 2048) cachedCount = 0;
    }
    if (cachedCount) {
      const stationary = layers.slice(0, cachedCount);
      if (!this._drawStationaryPoints(panel, chart, stationary)) cachedCount = 0;
    } else {
      this.pointRasters.delete(panel);
    }
    for (let i = cachedCount; i < layers.length; i += 1) this._drawPointLayer(panel, chart, layers[i], context);
    context.restore();
  }

  _drawStationaryPoints(panel, chart, layers) {
    const key = this._faintCacheKey(panel, chart);
    const relations = this.plot.getRelations();
    const left = Math.floor(chart.bbox.left);
    const top = Math.floor(chart.bbox.top);
    let cached = this.pointRasters.get(panel);
    const current = cached && cached.key === key && cached.dpr === chart.pxRatio
      && layers.length === cached.layers.length && relations.length === cached.relations.length
      && layers.every((layer, i) => layer === cached.layers[i] && layer.version === cached.layerVersions[i])
      && relations.every((rel, i) => rel === cached.relations[i] && rel.version === cached.relationVersions[i]);
    if (!current) {
      const canvas = cached?.canvas ?? document.createElement("canvas");
      canvas.width = Math.ceil(chart.bbox.left + chart.bbox.width) - left;
      canvas.height = Math.ceil(chart.bbox.top + chart.bbox.height) - top;
      const raster = canvas.getContext("2d");
      if (!raster) return false;
      raster.translate(-left, -top);
      for (const layer of layers) this._drawPointLayer(panel, chart, layer, raster);
      cached = {
        canvas, key, dpr: chart.pxRatio, layers, relations,
        layerVersions: layers.map(layer => layer.version),
        relationVersions: relations.map(relation => relation.version),
      };
      this.pointRasters.set(panel, cached);
    }
    chart.ctx.drawImage(cached.canvas, left, top);
    return true;
  }

  _faintCacheKey(panel, chart) {
    const horizontal = chart.scales.x;
    const vertical = chart.scales.z;
    return [
      this.dataVersion,
      chart.bbox.left,
      chart.bbox.top,
      chart.bbox.width,
      chart.bbox.height,
      horizontal?.min,
      horizontal?.max,
      vertical?.min,
      vertical?.max,
      this.options.maxFaintSlices,
    ].join("|");
  }

  _drawFaintFamily(panel, chart) {
    const grid = this.plot.getGridData();
    const supportsPath = typeof Path2D !== "undefined";
    const key = this._faintCacheKey(panel, chart);
    let cached = this.faintPathCache[panel];
    if (supportsPath && (!cached || cached.key !== key)) {
      cached = { key, path: this._buildFaintPath(panel, chart, grid) };
      this.faintPathCache[panel] = cached;
    }

    const context = chart.ctx;
    context.save();
    context.beginPath();
    context.rect(chart.bbox.left, chart.bbox.top, chart.bbox.width, chart.bbox.height);
    context.clip();
    context.globalAlpha = this.options.faintAlpha;
    context.lineWidth = this.options.faintWidth * chart.pxRatio;
    context.strokeStyle = panel === "front" ? this.theme.first : this.theme.second;
    if (supportsPath) context.stroke(cached.path);
    else {
      this._buildFaintPath(panel, chart, grid);
      context.stroke();
    }
    context.restore();
  }

  _buildFaintPath(panel, chart, grid) {
    const path = typeof Path2D === "undefined" ? null : new Path2D();
    const context = path ?? chart.ctx;
    const horizontalValues = panel === "front" ? grid.xs : grid.ys;
    const minimum = chart.scales.x.min;
    const maximum = chart.scales.x.max;
    let start = Math.max(0, lowerBound(horizontalValues, minimum) - 1);
    let end = Math.min(horizontalValues.length - 1, upperBound(horizontalValues, maximum));
    if (end < start) [start, end] = [0, horizontalValues.length - 1];

    const sliceCount = panel === "front" ? grid.rows : grid.columns;
    const slices = sliceIndices(sliceCount, this.options.maxFaintSlices);
    if (!path) context.beginPath();

    for (const sliceIndex of slices) {
      let drawing = false;
      for (let index = start; index <= end; index += 1) {
        const zIndex = panel === "front"
          ? sliceIndex * grid.columns + index
          : index * grid.columns + sliceIndex;
        const value = grid.z[zIndex];
        if (!Number.isFinite(value)) {
          drawing = false;
          continue;
        }
        const x = chart.valToPos(horizontalValues[index], "x", true);
        const y = chart.valToPos(value, "z", true);
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          drawing = false;
          continue;
        }
        if (drawing) context.lineTo(x, y);
        else {
          context.moveTo(x, y);
          drawing = true;
        }
      }
    }

    return path;
  }

  _topRasterCacheKey(grid, view, colors) {
    const zRange = colors.domain === "view" ? view.z : [grid.zMin, grid.zMax];
    return [
      this.dataVersion,
      grid.rows,
      grid.columns,
      zRange[0],
      zRange[1],
      colors.scheme,
      colors.reverse,
      colors.steps,
      JSON.stringify(colors.stops),
      JSON.stringify(colors.nanColor),
    ].join("|");
  }

  _ensureTopRaster() {
    const grid = this.plot.getGridData();
    const view = this.plot.getView();
    const colors = this.plot.getColors();
    const key = this._topRasterCacheKey(grid, view, colors);
    if (this.topRaster && this.topRasterKey === key) return this.topRaster;

    const width = Math.max(1, grid.columns - 1);
    const height = Math.max(1, grid.rows - 1);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    const image = context.createImageData(width, height);
    const lut = createColorLut(colors);
    const zRange = colors.domain === "view" ? view.z : [grid.zMin, grid.zMax];
    const span = Math.max(Number.EPSILON, zRange[1] - zRange[0]);

    for (let yIndex = 0; yIndex < height; yIndex += 1) {
      const outputY = height - 1 - yIndex;
      for (let xIndex = 0; xIndex < width; xIndex += 1) {
        const output = (outputY * width + xIndex) * 4;
        const value = averageCell(grid, xIndex, yIndex);
        if (!Number.isFinite(value)) {
          image.data.set(colors.nanColor, output);
          continue;
        }
        const normalized = clamp((value - zRange[0]) / span, 0, 1);
        const lutIndex = Math.round(normalized * (colors.steps - 1)) * 4;
        image.data[output] = lut[lutIndex];
        image.data[output + 1] = lut[lutIndex + 1];
        image.data[output + 2] = lut[lutIndex + 2];
        image.data[output + 3] = lut[lutIndex + 3];
      }
    }
    context.putImageData(image, 0, 0);
    this.topRaster = { canvas, width, height };
    this.topRasterKey = key;
    return this.topRaster;
  }

  _drawTopRaster(chart) {
    const raster = this._ensureTopRaster();
    if (!raster) return;
    const grid = this.plot.getGridData();
    const view = this.plot.getView();
    const xSpan = Math.max(Number.EPSILON, grid.xMax - grid.xMin);
    const ySpan = Math.max(Number.EPSILON, grid.yMax - grid.yMin);
    const sourceX = clamp((view.x[0] - grid.xMin) / xSpan * raster.width, 0, raster.width);
    const sourceX2 = clamp((view.x[1] - grid.xMin) / xSpan * raster.width, 0, raster.width);
    const sourceY = clamp((grid.yMax - view.y[1]) / ySpan * raster.height, 0, raster.height);
    const sourceY2 = clamp((grid.yMax - view.y[0]) / ySpan * raster.height, 0, raster.height);
    const sourceWidth = Math.max(1e-6, sourceX2 - sourceX);
    const sourceHeight = Math.max(1e-6, sourceY2 - sourceY);

    chart.ctx.save();
    chart.ctx.beginPath();
    chart.ctx.rect(chart.bbox.left, chart.bbox.top, chart.bbox.width, chart.bbox.height);
    chart.ctx.clip();
    chart.ctx.imageSmoothingEnabled = true;
    chart.ctx.drawImage(
      raster.canvas,
      sourceX,
      sourceY,
      sourceWidth,
      sourceHeight,
      chart.bbox.left,
      chart.bbox.top,
      chart.bbox.width,
      chart.bbox.height,
    );
    chart.ctx.restore();
  }

  _installChartInteraction(panel, chart) {
    if (this.options.wheelZoom) {
      const onWheel = (event) => {
        event.preventDefault();
        const factor = Math.exp(clamp(event.deltaY, -1000, 1000) * 0.0015);
        const anchors = {};
        if (panel === "front") {
          anchors.x = chart.posToVal(event.offsetX, "x");
          anchors.z = chart.posToVal(event.offsetY, "z");
        } else if (panel === "right") {
          anchors.y = chart.posToVal(event.offsetX, "x");
          anchors.z = chart.posToVal(event.offsetY, "z");
        } else {
          anchors.x = chart.posToVal(event.offsetX, "x");
          anchors.y = chart.posToVal(event.offsetY, "y");
        }
        this.plot.zoomView(factor, anchors);
      };
      chart.over.addEventListener("wheel", onWheel, { passive: false });
      this.interactionCleanups.push(() => chart.over.removeEventListener("wheel", onWheel));
    }

    if (this.options.doubleClickReset) {
      const axes = panel === "front" ? ["x", "z"] : panel === "right" ? ["y", "z"] : ["x", "y"];
      const onDoubleClick = () => this.plot.resetView(axes);
      chart.over.addEventListener("dblclick", onDoubleClick);
      this.interactionCleanups.push(() => chart.over.removeEventListener("dblclick", onDoubleClick));
    }
  }

  _resizeChart(name, observedRect = null) {
    const chart = this.charts[name];
    const target = this.targets[name];
    if (!chart || !target || this.destroyed) return;
    const size = this._chartSize(target, observedRect);
    if (size.width !== chart.width || size.height !== chart.height) {
      chart.setSize(size);
      this.faintPathCache[name] = null;
    } else {
      chart.redraw(false, false);
    }
    this._syncCursor(this.plot.getCursor());
  }

  _resizeAll() {
    for (const name of PANEL_NAMES) this._resizeChart(name);
  }

  _scheduleLayoutSync() {
    const run = () => {
      this.layoutFrame = 0;
      this.layoutTimer = 0;
      this._resizeAll();
    };

    if (typeof requestAnimationFrame === "function") {
      this.layoutFrame = requestAnimationFrame(() => {
        this.layoutFrame = requestAnimationFrame(run);
      });
    } else if (typeof setTimeout === "function") {
      this.layoutTimer = setTimeout(run, 0);
    }
  }

  _installResizeObservers() {
    for (const observer of this.resizeObservers.splice(0)) observer.disconnect();

    if (typeof ResizeObserver !== "undefined") {
      for (const name of PANEL_NAMES) {
        const chart = this.charts[name];
        const target = this.targets[name];
        if (!chart || !target) continue;
        const observer = new ResizeObserver((entries) => {
          if (this.destroyed) return;
          const entry = entries?.find?.((value) => value.target === target) ?? entries?.[0];
          this._resizeChart(name, entry?.contentRect ?? null);
        });
        observer.observe(target);
        this.resizeObservers.push(observer);
      }
      return;
    }

    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      const onResize = () => this._resizeAll();
      window.addEventListener("resize", onResize);
      this.interactionCleanups.push(() => window.removeEventListener("resize", onResize));
    }
  }

  getCharts() {
    return { ...this.charts };
  }

  redraw() {
    this.pointRasters.clear();
    for (const name of PANEL_NAMES) this.charts[name]?.redraw(true, true);
    return this;
  }

  destroy({ restoreInternalPanels = this.options.restoreInternalPanels } = {}) {
    if (this.destroyed) return;
    this.destroyed = true;
    this.pointRasters.clear();
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    for (const cleanup of this.interactionCleanups.splice(0)) cleanup();
    for (const observer of this.resizeObservers.splice(0)) observer.disconnect();
    if (this.layoutFrame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(this.layoutFrame);
    if (this.layoutTimer && typeof clearTimeout === "function") clearTimeout(this.layoutTimer);
    this.layoutFrame = 0;
    this.layoutTimer = 0;
    for (const name of PANEL_NAMES) {
      this.charts[name]?.destroy();
      this.charts[name] = null;
      this.linkedCursorElements[name] = null;
    }
    if (restoreInternalPanels && !this.plot.destroyed) this.plot.setPanels(this.previousPanels);
    if (this.ownsRoot) this.root.remove();
  }
}

export function attachUPlotPanels(plot, options = {}, target = null) {
  return new UPlotPanels(plot, options, target);
}
