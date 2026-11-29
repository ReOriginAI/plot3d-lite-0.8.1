import {
  createCameraBasis,
  normalizeAngle15,
  normalizeAngle45,
  stepAngle15,
  stepAngle45,
} from "./camera.js";
import { normalizeGrid, sampleFunction, triangulateRows } from "./data.js";
import {
  colorFromLut,
  createColorLut as buildColorLut,
  cssColorFromLut,
  normalizeColorOptions,
} from "./colors.js";
import { generateContourLevels, generateContourSegments } from "./contours.js";
import { LayerRelation, PointLayer } from "./layers.js";
import {
  createLinearTransform,
  constrainLinearRange,
  generateLinearTicks,
  normalizeScaleRange,
  panLinearRange,
  zoomLinearRange,
} from "./scales.js";

const DEFAULT_SAMPLING = Object.freeze({
  rows: 41,
  columns: 41,
  xRange: [-Math.PI, Math.PI],
  yRange: [-Math.PI, Math.PI],
});

const DEFAULT_CAMERA = Object.freeze({ yaw: 45, pitch: 45, roll: 0 });
const DEFAULT_PANELS = Object.freeze({ front: true, right: true, top: true });
const DEFAULT_PERFORMANCE = Object.freeze({
  maxSurfaceCells: 50000,
  maxCachedPointProjections: 100000,
});
const DEFAULT_INTERACTION = Object.freeze({
  wheelZoom: true,
  shiftDragPan: true,
  doubleClickReset: true,
  zoomRate: 0.0015,
  pointSelection: true,
  pointPickRadius: 9,
});
const DEFAULT_CONTOURS = Object.freeze({
  show: false,
  top: true,
  main: false,
  count: 10,
  levels: null,
  domain: "data",
  color: null,
  lineWidth: 1,
  alpha: 0.65,
});
const DEFAULT_AXES = Object.freeze({
  x: Object.freeze({ show: true, label: "x", unit: "", minSpace: 52, grid: true, zeroLine: true, format: "auto" }),
  y: Object.freeze({ show: true, label: "y", unit: "", minSpace: 52, grid: true, zeroLine: true, format: "auto" }),
  z: Object.freeze({ show: true, label: "z", unit: "", minSpace: 42, grid: true, zeroLine: true, format: "auto" }),
  main: Object.freeze({ ticks: true, values: "sparse" }),
  colorBar: Object.freeze({ show: true, width: 10, gap: 8, minSpace: 38, label: "z" }),
});
const MAIN_PADDING = 30;
// Budget against the drawable viewport in CSS pixels, independent of display density.
const PIXELS_PER_SURFACE_CELL = 25;
const PANEL_PADDING = Object.freeze({ left: 54, right: 14, top: 28, bottom: 42 });
const PICK_BUCKET_SIZE = 24;
const DIRTY = Object.freeze({
  LAYOUT: 1 << 0,
  PANEL_GEOMETRY: 1 << 1,
  MAIN_PROJECT: 1 << 2,
  MAIN_ORDER: 1 << 3,
  MAIN_PAINT: 1 << 4,
  FRONT_BASE: 1 << 5,
  RIGHT_BASE: 1 << 6,
  TOP_BASE: 1 << 7,
});
const DIRTY_ALL_BASE = DIRTY.MAIN_PAINT | DIRTY.FRONT_BASE | DIRTY.RIGHT_BASE | DIRTY.TOP_BASE;
const OVERLAY = Object.freeze({
  MAIN: 1 << 0,
  FRONT: 1 << 1,
  RIGHT: 1 << 2,
  TOP: 1 << 3,
});
const OVERLAY_ALL = OVERLAY.MAIN | OVERLAY.FRONT | OVERLAY.RIGHT | OVERLAY.TOP;
const FONT_FAMILY = "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

function blockMeans(values, stride, count, previous) {
  const means = previous.length === count ? previous : new Float64Array(count);
  for (let i = 0; i < count; i += 1) {
    const start = i * stride;
    const end = Math.min(start + stride, values.length - 1);
    let sum = 0;
    for (let j = start; j <= end; j += 1) sum += values[j];
    means[i] = sum / (end - start + 1);
  }
  return means;
}

function nearestIndex(values, value) {
  let low = 0;
  let high = values.length - 1;
  if (value <= values[low]) return low;
  if (value >= values[high]) return high;

  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (values[middle] < value) low = middle;
    else high = middle;
  }
  return Math.abs(values[low] - value) <= Math.abs(values[high] - value) ? low : high;
}

function finiteOr(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

function expandDegenerate(minimum, maximum) {
  if (maximum > minimum) return [minimum, maximum];
  const center = finiteOr(minimum, 0);
  const delta = Math.max(1, Math.abs(center) * 0.1);
  return [center - delta, center + delta];
}

function pointInRect(x, y, rect) {
  return rect && x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
}

function makeInnerRect(rect, padding = PANEL_PADDING) {
  return {
    x: rect.x + padding.left,
    y: rect.y + padding.top,
    width: Math.max(1, rect.width - padding.left - padding.right),
    height: Math.max(1, rect.height - padding.top - padding.bottom),
  };
}

function drawArrowhead(ctx, fromX, fromY, toX, toY, size = 7) {
  const angle = Math.atan2(toY - fromY, toX - fromX);
  ctx.beginPath();
  ctx.moveTo(toX, toY);
  ctx.lineTo(toX - Math.cos(angle - Math.PI / 6) * size, toY - Math.sin(angle - Math.PI / 6) * size);
  ctx.moveTo(toX, toY);
  ctx.lineTo(toX - Math.cos(angle + Math.PI / 6) * size, toY - Math.sin(angle + Math.PI / 6) * size);
  ctx.stroke();
}

function mergeAxisOptions(options = {}) {
  return {
    x: { ...DEFAULT_AXES.x, ...(options.x ?? {}) },
    y: { ...DEFAULT_AXES.y, ...(options.y ?? {}) },
    z: { ...DEFAULT_AXES.z, ...(options.z ?? {}) },
    main: { ...DEFAULT_AXES.main, ...(options.main ?? {}) },
    colorBar: { ...DEFAULT_AXES.colorBar, ...(options.colorBar ?? {}) },
  };
}

function mergeContourOptions(options = {}, previous = DEFAULT_CONTOURS) {
  const merged = { ...previous, ...options };
  if (merged.domain !== "data" && merged.domain !== "view") {
    throw new RangeError('contour domain must be "data" or "view"');
  }
  merged.count = Math.max(1, Math.min(100, Math.round(Number(merged.count) || DEFAULT_CONTOURS.count)));
  merged.lineWidth = Math.max(0.25, Number(merged.lineWidth) || DEFAULT_CONTOURS.lineWidth);
  const alpha = Number(merged.alpha);
  merged.alpha = Number.isFinite(alpha) ? clamp(alpha, 0, 1) : DEFAULT_CONTOURS.alpha;
  merged.show = Boolean(merged.show);
  merged.top = Boolean(merged.top);
  merged.main = Boolean(merged.main);
  merged.levels = merged.levels == null ? null : Object.freeze(Array.from(merged.levels, Number));
  return Object.freeze(merged);
}

function axisTitle(axis) {
  return axis.unit ? `${axis.label} (${axis.unit})` : axis.label;
}

function createPath() {
  return typeof Path2D === "undefined" ? null : new Path2D();
}

function alignPixel(value, lineWidth, dpr) {
  const deviceWidth = Math.max(1, Math.round(lineWidth * dpr));
  const offset = deviceWidth % 2 ? 0.5 / dpr : 0;
  return Math.round(value * dpr) / dpr + offset;
}


export default class Plot3D {
  constructor(options = {}, target) {
    if (typeof document === "undefined") {
      throw new Error("Plot3D requires a browser DOM");
    }

    const resolvedTarget = typeof target === "string" ? document.querySelector(target) : target;
    if (!(resolvedTarget instanceof Element)) {
      throw new TypeError("target must be a DOM element or selector");
    }

    this.root = resolvedTarget;
    this.root.classList.add("plot3d-lite");
    if (!this.root.hasAttribute("tabindex")) this.root.tabIndex = 0;

    this.baseCanvas = document.createElement("canvas");
    this.overlayCanvas = document.createElement("canvas");
    this.baseCanvas.className = "plot3d-lite__base";
    this.overlayCanvas.className = "plot3d-lite__overlay";
    this.root.append(this.baseCanvas, this.overlayCanvas);

    this.baseContext = this.baseCanvas.getContext("2d", { alpha: false });
    this.overlayContext = this.overlayCanvas.getContext("2d");
    if (!this.baseContext || !this.overlayContext) {
      throw new Error("Canvas 2D is unavailable");
    }

    this.camera = {
      yaw: normalizeAngle15(options.camera?.yaw ?? DEFAULT_CAMERA.yaw),
      pitch: normalizeAngle15(options.camera?.pitch ?? DEFAULT_CAMERA.pitch),
      roll: normalizeAngle45(options.camera?.roll ?? DEFAULT_CAMERA.roll),
    };
    this.panels = {
      front: options.panels?.front ?? DEFAULT_PANELS.front,
      right: options.panels?.right ?? DEFAULT_PANELS.right,
      top: options.panels?.top ?? DEFAULT_PANELS.top,
    };
    this.axes = mergeAxisOptions(options.axes);
    this.colorScale = normalizeColorOptions(options.colors);
    this.colorLut = buildColorLut(this.colorScale);
    this.colorCssLut = Array.from({ length: this.colorScale.steps }, (_, index) =>
      cssColorFromLut(this.colorLut, index / Math.max(1, this.colorScale.steps - 1)));
    this.contours = mergeContourOptions(options.contours);
    this.performance = {
      ...DEFAULT_PERFORMANCE,
      ...(options.performance ?? {}),
      maxSurfaceCells: Math.max(100, Math.round(Number(options.performance?.maxSurfaceCells ?? DEFAULT_PERFORMANCE.maxSurfaceCells) || DEFAULT_PERFORMANCE.maxSurfaceCells)),
      maxCachedPointProjections: Math.max(0, Math.round(Number(options.performance?.maxCachedPointProjections ?? DEFAULT_PERFORMANCE.maxCachedPointProjections) || 0)),
    };
    this.interaction = { ...DEFAULT_INTERACTION, ...(options.interaction ?? {}) };
    this.initialView = options.view ?? null;
    this.view = null;
    this.onCamera = typeof options.onCamera === "function" ? options.onCamera : null;
    this.onCursor = typeof options.onCursor === "function" ? options.onCursor : null;
    this.onView = typeof options.onView === "function" ? options.onView : null;
    this.listeners = new Map();
    this.layers = new Map();
    this.relations = new Map();
    this.selection = null;
    this.layerProjectionVersion = 0;

    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.layout = { main: null, front: null, right: null, top: null };
    this.panelGeometry = { front: null, right: null, top: null };
    this.mainTransform = { scale: 1, translateX: 0, translateY: 0 };
    this.basis = createCameraBasis(this.camera.yaw, this.camera.pitch, this.camera.roll);
    this.projectedCamera = { ...this.camera };
    this.projectionValid = false;
    this.pendingBatchCommit = false;
    this.destroyed = false;
    this.dirty = 0;
    this.overlayDirty = 0;
    this.pointDirty = OVERLAY_ALL;
    this.pointPatches = new Map();
    this.commitScheduled = false;
    this.batchDepth = 0;
    this.inCommit = false;
    this.dragging = false;
    this.dragMode = null;
    this.panState = null;
    this.pendingPointerEvent = null;
    this.pointerFrame = 0;

    this.projectedX = new Float32Array(0);
    this.projectedY = new Float32Array(0);
    this.cellMeanX = new Float64Array(0);
    this.cellMeanY = new Float64Array(0);
    this.cellDepth = new Float32Array(0);
    this.cellValue = new Float64Array(0);
    this.cellOrder = new Uint32Array(0);
    this.cellValid = new Uint8Array(0);
    this.surfaceStride = { x: 1, y: 1 };
    this.pickBucketHeads = new Int32Array(0);
    this.pickBucketNext = new Int32Array(0);
    this.pickBucketsValid = false;
    this.pickBucketColumns = 0;
    this.pickBucketRows = 0;

    this.tickCache = new Map();
    this.textMeasureCache = new Map();
    this.frontActivePath = { index: -1, path: null };
    this.rightActivePath = { index: -1, path: null };
    this.topRaster = null;
    this.contourData = null;
    this.topContourPath = null;
    this.mainContourPath = null;
    this.renderStats = {
      fullRedraws: 0,
      mainRedraws: 0,
      overlayRedraws: 0,
      frontBaseDraws: 0,
      rightBaseDraws: 0,
      topBaseDraws: 0,
      colorBarDraws: 0,
      commits: 0,
      batchedCommits: 0,
      rollRotations: 0,
      viewChanges: 0,
      wheelZooms: 0,
      panFrames: 0,
      contourBuilds: 0,
      contourSegments: 0,
      exports: 0,
      surfaceCells: 0,
      surfaceStrideX: 1,
      surfaceStrideY: 1,
      pointLayerDraws: 0,
      pointLayerPoints: 0,
      pointProjectionBuilds: 0,
      relationConnectorSegments: 0,
    };

    this._onKeyDown = this._handleKeyDown.bind(this);
    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);
    this._onWheel = this._handleWheel.bind(this);
    this._onDoubleClick = this._handleDoubleClick.bind(this);
    this.root.addEventListener("keydown", this._onKeyDown);
    this.overlayCanvas.addEventListener("pointerdown", this._onPointerDown);
    this.overlayCanvas.addEventListener("pointermove", this._onPointerMove);
    this.overlayCanvas.addEventListener("pointerup", this._onPointerUp);
    this.overlayCanvas.addEventListener("pointercancel", this._onPointerUp);
    this.overlayCanvas.addEventListener("wheel", this._onWheel, { passive: false });
    this.overlayCanvas.addEventListener("dblclick", this._onDoubleClick);

    const initialGrid = options.data != null
      ? normalizeGrid(options.data)
      : sampleFunction(options.function ?? ((x, y) => Math.sin(x) * Math.cos(y)), {
        ...DEFAULT_SAMPLING,
        ...options.sampling,
      });
    this._setGrid(initialGrid, false, options.cursor);

    for (const layer of options.layers ?? []) this.addLayer(layer, false);
    for (const relation of options.relations ?? []) this.addRelation(relation, false);

    if (options.width || options.height) {
      this.setSize({ width: options.width, height: options.height });
    } else {
      this._resizeFromTarget();
    }

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this._resizeFromTarget());
      this.resizeObserver.observe(this.root);
    }
  }


  addLayer(specification, redraw = true) {
    const type = specification?.type ?? "points";
    if (type !== "points") throw new RangeError(`Unsupported layer type: ${type}`);
    const layer = specification instanceof PointLayer ? specification : new PointLayer(this, specification);
    if (layer.plot !== this) throw new TypeError("layer belongs to another Plot3D instance");
    if (this.layers.has(layer.id)) throw new Error(`Layer id already exists: ${layer.id}`);
    this.layers.set(layer.id, layer);
    this.pointDirty |= OVERLAY_ALL;
    if (redraw) this._notifyLayerChanged(layer, "add");
    return layer;
  }

  getLayer(id) {
    return this.layers.get(String(id)) ?? null;
  }

  getLayers() {
    return Array.from(this.layers.values());
  }

  removeLayer(id) {
    const layer = typeof id === "string" ? this.layers.get(id) : id;
    if (!layer || !this.layers.has(layer.id)) return false;
    for (const relation of [...this.relations.values()]) {
      if (relation.source === layer) this.removeRelation(relation.id);
    }
    if (this.selection?.layerId === layer.id) this.clearSelection();
    this.layers.delete(layer.id);
    layer.destroy();
    this._invalidate(0, OVERLAY_ALL);
    this._emit("layer", { type: "remove", layerId: layer.id });
    return true;
  }

  addRelation(specification, redraw = true) {
    const relation = specification instanceof LayerRelation ? specification : new LayerRelation(this, specification);
    if (relation.plot !== this) throw new TypeError("relation belongs to another Plot3D instance");
    if (this.relations.has(relation.id)) throw new Error(`Relation id already exists: ${relation.id}`);
    this.relations.set(relation.id, relation);
    this.pointDirty |= OVERLAY_ALL;
    if (redraw) this._notifyRelationChanged(relation, "add");
    return relation;
  }

  getRelation(id) {
    return this.relations.get(String(id)) ?? null;
  }

  getRelations() {
    return Array.from(this.relations.values());
  }

  removeRelation(id) {
    const relation = typeof id === "string" ? this.relations.get(id) : id;
    if (!relation || !this.relations.has(relation.id)) return false;
    this.relations.delete(relation.id);
    relation.destroy();
    this._invalidate(0, OVERLAY_ALL);
    this._emit("relation", { type: "remove", relationId: relation.id });
    return true;
  }

  select(selection = null) {
    if (selection == null) return this.clearSelection();
    const layer = typeof selection.layer === "string"
      ? this.getLayer(selection.layer)
      : selection.layer ?? this.getLayer(selection.layerId);
    if (!(layer instanceof PointLayer) || layer.plot !== this) throw new TypeError("selection requires a point layer");
    const index = Number.isInteger(selection.index)
      ? selection.index
      : layer.indexOfId(selection.itemId ?? selection.id);
    if (index < 0 || index >= layer.length) throw new RangeError("selection index is outside the layer");
    const next = { layerId: layer.id, index, itemId: layer.ids ? layer.ids[index] : index };
    if (this.selection?.layerId === next.layerId && this.selection.index === next.index) return this;
    this.selection = next;
    this._invalidate(0, OVERLAY_ALL);
    this._emit("selection", this.getSelection());
    return this;
  }

  clearSelection() {
    if (!this.selection) return this;
    this.selection = null;
    this._invalidate(0, OVERLAY_ALL);
    this._emit("selection", null);
    return this;
  }

  getSelection() {
    if (!this.selection) return null;
    const layer = this.getLayer(this.selection.layerId);
    if (!layer) return null;
    return { ...this.selection, point: layer.getPoint(this.selection.index, {}) };
  }

  focusSelection({ updateCursor = true, centerView = false } = {}) {
    const selected = this.getSelection();
    if (!selected) return this;
    const { x, y, z } = selected.point;
    this.batch(() => {
      if (updateCursor) this.setCursor({ x, y });
      if (centerView) {
        const view = this.getView();
        const ranges = {};
        for (const [name, value] of Object.entries({ x, y, z })) {
          const span = view[name][1] - view[name][0];
          ranges[name] = [value - span / 2, value + span / 2];
        }
        this.setView(ranges);
      }
    });
    return this;
  }

  _notifyLayerChanged(layer, reason) {
    if (!this.layers.has(layer.id) && reason !== "add") return;
    this._invalidate(0, OVERLAY_ALL);
    this._emit("layer", { type: reason, layer });
  }

  _notifyRelationChanged(relation, reason) {
    if (!this.relations.has(relation.id) && reason !== "add") return;
    this._invalidate(0, OVERLAY_ALL);
    this._emit("relation", { type: reason, relation });
  }

  setFunction(fn, sampling = {}) {
    return this._setGrid(sampleFunction(fn, { ...DEFAULT_SAMPLING, ...sampling }), true);
  }

  setData(grid, redraw = true) {
    return this._setGrid(normalizeGrid(grid), redraw);
  }

  _setGrid(grid, redraw, initialCursor = {}) {
    const hadGrid = Boolean(this.grid);
    this.grid = grid;
    for (const relation of this.relations?.values?.() ?? []) relation.invalidate();
    const dataView = {
      x: [this.grid.xMin, this.grid.xMax],
      y: [this.grid.yMin, this.grid.yMax],
      z: [this.grid.zMin, this.grid.zMax],
    };
    const requestedView = hadGrid ? null : this.initialView;
    this.view = {
      x: constrainLinearRange(normalizeScaleRange(requestedView?.x, dataView.x), dataView.x),
      y: constrainLinearRange(normalizeScaleRange(requestedView?.y, dataView.y), dataView.y),
      z: constrainLinearRange(normalizeScaleRange(requestedView?.z, dataView.z), dataView.z),
    };
    this.initialView = null;
    const vertexCount = this.grid.rows * this.grid.columns;
    if (this.projectedX.length !== vertexCount) {
      this.projectedX = new Float32Array(vertexCount);
      this.projectedY = new Float32Array(vertexCount);
      this.pickBucketNext = new Int32Array(0);
    }

    const oldCursor = this.cursor;
    this.cursor = this._cursorFromIndices(
      oldCursor ? nearestIndex(this.grid.xs, oldCursor.x) : initialCursor?.xIndex ?? Math.floor((this.grid.columns - 1) / 2),
      oldCursor ? nearestIndex(this.grid.ys, oldCursor.y) : initialCursor?.yIndex ?? Math.floor((this.grid.rows - 1) / 2),
    );

    this.projectionValid = false;
    this._invalidatePanelCaches(true);
    this._markDirty(
      DIRTY.PANEL_GEOMETRY | DIRTY.MAIN_PROJECT | DIRTY.MAIN_ORDER | DIRTY_ALL_BASE,
      OVERLAY_ALL,
      redraw,
    );
    if (hadGrid) this.onView?.(this.getView());
    this._emit("data", this.getGridData());
    if (hadGrid) this._emit("view", this.getView());
    return this;
  }

  setSize({ width, height } = {}) {
    const nextWidth = Math.max(160, Math.round(finiteOr(width, this.root.clientWidth || 800)));
    const nextHeight = Math.max(220, Math.round(finiteOr(height, this.root.clientHeight || 560)));
    this.root.style.width = `${nextWidth}px`;
    this.root.style.height = `${nextHeight}px`;
    this._applyCanvasSize(nextWidth, nextHeight);
    return this;
  }

  setCamera({ yaw = this.camera.yaw, pitch = this.camera.pitch, roll = this.camera.roll } = {}) {
    const next = {
      yaw: normalizeAngle15(yaw),
      pitch: normalizeAngle15(pitch),
      roll: normalizeAngle45(roll),
    };
    const directionChanged = next.yaw !== this.camera.yaw || next.pitch !== this.camera.pitch;
    const changed = directionChanged || next.roll !== this.camera.roll;
    if (!changed) return this;

    this.camera = next;
    this._invalidate(
      DIRTY.MAIN_PROJECT | DIRTY.MAIN_PAINT | (directionChanged ? DIRTY.MAIN_ORDER : 0),
      OVERLAY.MAIN,
    );
    this.onCamera?.(this.getCamera());
    this._emit("camera", this.getCamera());
    return this;
  }

  stepCamera(axis, direction) {
    if (!Object.hasOwn(this.camera, axis)) throw new RangeError(`Unknown camera axis: ${axis}`);
    const step = axis === "roll" ? stepAngle45 : stepAngle15;
    return this.setCamera({ [axis]: step(this.camera[axis], direction) });
  }

  getCamera() {
    return { ...this.camera };
  }

  setPanels({ front = this.panels.front, right = this.panels.right, top = this.panels.top } = {}) {
    const next = { front: Boolean(front), right: Boolean(right), top: Boolean(top) };
    if (next.front === this.panels.front && next.right === this.panels.right && next.top === this.panels.top) return this;
    this.panels = next;
    this._invalidatePanelCaches(false);
    this._invalidate(
      DIRTY.LAYOUT | DIRTY.PANEL_GEOMETRY | DIRTY.MAIN_PROJECT | DIRTY_ALL_BASE,
      OVERLAY_ALL,
    );
    this._emit("panels", { ...this.panels });
    return this;
  }

  setAxes(options = {}) {
    this.axes = mergeAxisOptions({
      x: { ...this.axes.x, ...(options.x ?? {}) },
      y: { ...this.axes.y, ...(options.y ?? {}) },
      z: { ...this.axes.z, ...(options.z ?? {}) },
      main: { ...this.axes.main, ...(options.main ?? {}) },
      colorBar: { ...this.axes.colorBar, ...(options.colorBar ?? {}) },
    });
    this._invalidatePanelCaches(false);
    this._invalidate(DIRTY.PANEL_GEOMETRY | DIRTY_ALL_BASE, OVERLAY_ALL);
    this._emit("axes", this.getAxes());
    return this;
  }

  setColors(options = {}) {
    this.colorScale = normalizeColorOptions(options, this.colorScale);
    this.colorLut = buildColorLut(this.colorScale);
    this.colorCssLut = Array.from({ length: this.colorScale.steps }, (_, index) =>
      cssColorFromLut(this.colorLut, index / Math.max(1, this.colorScale.steps - 1)));
    this.topRaster = null;
    this._invalidate(DIRTY.PANEL_GEOMETRY | DIRTY.MAIN_PAINT | DIRTY.TOP_BASE, OVERLAY.TOP);
    this._emit("colors", this.getColors());
    return this;
  }

  getColors() {
    return {
      ...this.colorScale,
      nanColor: [...this.colorScale.nanColor],
      stops: this.colorScale.stops?.map((stop) => [...stop]) ?? null,
    };
  }

  setContours(options = {}) {
    const previous = this.contours;
    this.contours = mergeContourOptions(options, previous);
    const levelsChanged = previous.count !== this.contours.count
      || previous.domain !== this.contours.domain
      || String(previous.levels) !== String(this.contours.levels);
    if (levelsChanged) this.contourData = null;
    this.topContourPath = null;
    this.mainContourPath = null;
    let flags = 0;
    if (previous.main || this.contours.main) flags |= DIRTY.MAIN_PAINT;
    if (previous.top || this.contours.top) flags |= DIRTY.TOP_BASE;
    this._invalidate(flags, 0);
    return this;
  }

  getContours() {
    return {
      ...this.contours,
      levels: this.contours.levels ? [...this.contours.levels] : null,
    };
  }

  getContourLevels() {
    this._ensureContours();
    return this.contourData ? this.contourData.map((contour) => contour.value) : [];
  }

  toCSV(options = {}) {
    const includeNonFinite = options.includeNonFinite !== false;
    const lineEnding = typeof options.lineEnding === "string" ? options.lineEnding : "\n";
    const rows = ["x,y,z"];
    for (let yIndex = 0; yIndex < this.grid.rows; yIndex += 1) {
      for (let xIndex = 0; xIndex < this.grid.columns; xIndex += 1) {
        const value = this.grid.z[yIndex * this.grid.columns + xIndex];
        if (!includeNonFinite && !Number.isFinite(value)) continue;
        rows.push(`${this.grid.xs[xIndex]},${this.grid.ys[yIndex]},${value}`);
      }
    }
    this.renderStats.exports += 1;
    return rows.join(lineEnding);
  }

  toDataURL(options = {}) {
    this.flush();
    const layer = options.layer ?? "composite";
    const type = options.type ?? "image/png";
    const quality = options.quality;
    let canvas;
    if (layer === "base") canvas = this.baseCanvas;
    else if (layer === "overlay") canvas = this.overlayCanvas;
    else if (layer === "composite") {
      canvas = document.createElement("canvas");
      canvas.width = this.baseCanvas.width;
      canvas.height = this.baseCanvas.height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas 2D is unavailable for export");
      context.drawImage(this.baseCanvas, 0, 0);
      context.drawImage(this.overlayCanvas, 0, 0);
    } else {
      throw new RangeError(`Unknown export layer: ${layer}`);
    }
    if (typeof canvas.toDataURL !== "function") throw new Error("Canvas image export is unavailable");
    this.renderStats.exports += 1;
    return canvas.toDataURL(type, quality);
  }

  getPerformance() {
    return { ...this.performance };
  }

  setPerformance(options = {}) {
    const maxSurfaceCells = Math.max(100, Math.round(
      Number(options.maxSurfaceCells ?? this.performance.maxSurfaceCells) || DEFAULT_PERFORMANCE.maxSurfaceCells,
    ));
    const maxCachedPointProjections = Math.max(0, Math.round(
      Number(options.maxCachedPointProjections ?? this.performance.maxCachedPointProjections) || 0,
    ));
    if (maxSurfaceCells === this.performance.maxSurfaceCells
      && maxCachedPointProjections === this.performance.maxCachedPointProjections) return this;
    const surfaceChanged = maxSurfaceCells !== this.performance.maxSurfaceCells;
    const projectionCacheChanged = maxCachedPointProjections !== this.performance.maxCachedPointProjections;
    this.performance = { ...this.performance, maxSurfaceCells, maxCachedPointProjections };
    if (projectionCacheChanged) {
      for (const layer of this.layers.values()) layer._mainProjection = null;
    }
    this._invalidate(
      (surfaceChanged ? DIRTY.MAIN_ORDER | DIRTY.MAIN_PAINT : 0),
      projectionCacheChanged ? OVERLAY.MAIN : 0,
    );
    return this;
  }

  setView(ranges = {}) {
    const next = this.getView();
    const changed = { x: false, y: false, z: false };

    for (const name of ["x", "y", "z"]) {
      if (ranges[name] == null) continue;
      const normalized = constrainLinearRange(
        normalizeScaleRange(ranges[name], next[name]),
        this._dataRange(name),
      );
      changed[name] = normalized[0] !== next[name][0] || normalized[1] !== next[name][1];
      next[name] = normalized;
    }

    if (!changed.x && !changed.y && !changed.z) return this;
    this.view = next;
    this.tickCache.clear();
    this.panelGeometry = { front: null, right: null, top: null };
    this.frontActivePath = { index: -1, path: null };
    this.rightActivePath = { index: -1, path: null };
    if (changed.z && this.colorScale.domain === "view") this.topRaster = null;
    if (changed.z && this.contours.domain === "view") {
      this.contourData = null;
      this.mainContourPath = null;
    }
    this.topContourPath = null;

    let flags = DIRTY.PANEL_GEOMETRY;
    let overlayMask = 0;
    if (changed.x) {
      flags |= DIRTY.FRONT_BASE | DIRTY.TOP_BASE;
      overlayMask |= OVERLAY.FRONT | OVERLAY.TOP;
    }
    if (changed.y) {
      flags |= DIRTY.RIGHT_BASE | DIRTY.TOP_BASE;
      overlayMask |= OVERLAY.RIGHT | OVERLAY.TOP;
    }
    if (changed.z) {
      flags |= DIRTY.FRONT_BASE | DIRTY.RIGHT_BASE | DIRTY.TOP_BASE;
      if (this.colorScale.domain === "view" || (this.contours.show && this.contours.main && this.contours.domain === "view")) {
        flags |= DIRTY.MAIN_PAINT;
      }
      overlayMask |= OVERLAY.FRONT | OVERLAY.RIGHT | OVERLAY.TOP;
    }
    this.renderStats.viewChanges += 1;
    this._invalidate(flags, overlayMask);
    this.onView?.(this.getView());
    this._emit("view", this.getView());
    return this;
  }

  getView() {
    const fallback = this.grid ? {
      x: [this.grid.xMin, this.grid.xMax],
      y: [this.grid.yMin, this.grid.yMax],
      z: [this.grid.zMin, this.grid.zMax],
    } : { x: [0, 1], y: [0, 1], z: [0, 1] };
    const source = this.view ?? fallback;
    return {
      x: [...source.x],
      y: [...source.y],
      z: [...source.z],
    };
  }

  resetView(axes = ["x", "y", "z"]) {
    const names = typeof axes === "string" ? [axes] : Array.from(axes);
    const ranges = {};
    for (const name of names) {
      if (!["x", "y", "z"].includes(name)) throw new RangeError(`Unknown scale axis: ${name}`);
      ranges[name] = this._dataRange(name);
    }
    return this.setView(ranges);
  }

  zoomView(factor, anchors = {}) {
    const safeFactor = Number(factor);
    const ranges = {};
    const names = ["x", "y", "z"].filter((name) => Object.hasOwn(anchors, name));
    const selected = names.length ? names : ["x", "y", "z"];
    for (const name of selected) {
      const range = this.view[name];
      const anchorValue = Number.isFinite(anchors[name])
        ? anchors[name]
        : (range[0] + range[1]) / 2;
      ranges[name] = zoomLinearRange(range, anchorValue, safeFactor, this._dataRange(name));
    }
    return this.setView(ranges);
  }

  panView(deltas = {}) {
    const ranges = {};
    for (const name of ["x", "y", "z"]) {
      if (!Number.isFinite(deltas[name])) continue;
      ranges[name] = panLinearRange(this.view[name], deltas[name], this._dataRange(name));
    }
    return this.setView(ranges);
  }

  on(eventName, listener) {
    if (typeof listener !== "function") throw new TypeError("listener must be a function");
    const name = String(eventName);
    let listeners = this.listeners.get(name);
    if (!listeners) {
      listeners = new Set();
      this.listeners.set(name, listeners);
    }
    listeners.add(listener);
    return () => this.off(name, listener);
  }

  off(eventName, listener) {
    const listeners = this.listeners.get(String(eventName));
    if (!listeners) return this;
    listeners.delete(listener);
    if (listeners.size === 0) this.listeners.delete(String(eventName));
    return this;
  }

  getGridData({ copy = false } = {}) {
    const clone = (values) => copy ? values.slice() : values;
    return {
      connectRows: this.grid.connectRows,
      xs: clone(this.grid.xs),
      ys: clone(this.grid.ys),
      z: clone(this.grid.z),
      rows: this.grid.rows,
      columns: this.grid.columns,
      xMin: this.grid.xMin,
      xMax: this.grid.xMax,
      yMin: this.grid.yMin,
      yMax: this.grid.yMax,
      zMin: this.grid.zMin,
      zMax: this.grid.zMax,
      finiteCount: this.grid.finiteCount,
      nonFiniteCount: this.grid.nonFiniteCount,
    };
  }

  getAxes() {
    return {
      x: { ...this.axes.x },
      y: { ...this.axes.y },
      z: { ...this.axes.z },
      main: { ...this.axes.main },
      colorBar: { ...this.axes.colorBar },
    };
  }

  getDataStats() {
    return {
      rows: this.grid.rows,
      columns: this.grid.columns,
      vertices: this.grid.rows * this.grid.columns,
      cells: (this.grid.rows - 1) * (this.grid.columns - 1),
      finiteValues: this.grid.finiteCount,
      nonFiniteValues: this.grid.nonFiniteCount,
    };
  }

  setCursor(position = {}) {
    const resolveIndex = (index, value, coordinates, current) => {
      if (Number.isFinite(index)) return Math.round(index);
      return Number.isFinite(value) ? nearestIndex(coordinates, value) : current;
    };
    let xIndex = resolveIndex(position.xIndex, position.x, this.grid.xs, this.cursor.xIndex);
    let yIndex = resolveIndex(position.yIndex, position.y, this.grid.ys, this.cursor.yIndex);

    xIndex = clamp(xIndex, 0, this.grid.columns - 1);
    yIndex = clamp(yIndex, 0, this.grid.rows - 1);
    const nextCursor = this._cursorFromIndices(xIndex, yIndex);
    if (nextCursor.xIndex === this.cursor.xIndex && nextCursor.yIndex === this.cursor.yIndex) return this;

    if (nextCursor.xIndex !== this.cursor.xIndex) this.rightActivePath = { index: -1, path: null };
    if (nextCursor.yIndex !== this.cursor.yIndex) this.frontActivePath = { index: -1, path: null };
    let pointMask = 0;
    for (const layer of this.layers.values()) {
      if (layer.style.visible && layer.sliceDependsOnCursor) {
        if (nextCursor.yIndex !== this.cursor.yIndex) pointMask |= OVERLAY.FRONT;
        if (nextCursor.xIndex !== this.cursor.xIndex) pointMask |= OVERLAY.RIGHT;
        break;
      }
    }
    this.cursor = nextCursor;
    this._markDirty(0, OVERLAY_ALL, true, pointMask);
    this.onCursor?.(this.getCursor());
    this._emit("cursor", this.getCursor());
    return this;
  }

  getCursor() {
    return { ...this.cursor };
  }

  project(x, y, z) {
    this.flush();
    const rawX = x * this.basis.right[0] + y * this.basis.right[1] + z * this.basis.right[2];
    const rawY = -(x * this.basis.up[0] + y * this.basis.up[1] + z * this.basis.up[2]);
    const depth = x * this.basis.forward[0] + y * this.basis.forward[1] + z * this.basis.forward[2];
    return {
      x: rawX * this.mainTransform.scale + this.mainTransform.translateX,
      y: rawY * this.mainTransform.scale + this.mainTransform.translateY,
      depth,
    };
  }

  getMemoryEstimate() {
    const arrays = {
      projectedX: this.projectedX.byteLength,
      projectedY: this.projectedY.byteLength,
      cellMeanX: this.cellMeanX.byteLength,
      cellMeanY: this.cellMeanY.byteLength,
      cellDepth: this.cellDepth.byteLength,
      cellValue: this.cellValue.byteLength,
      cellOrder: this.cellOrder.byteLength,
      cellValid: this.cellValid.byteLength,
      triangleIndices: this.triangleIndices?.byteLength ?? 0,
      pickBucketHeads: this.pickBucketHeads.byteLength,
      pickBucketNext: this.pickBucketNext.byteLength,
      frontXPixels: this.panelGeometry.front?.xPixels?.byteLength ?? 0,
      rightYPixels: this.panelGeometry.right?.yPixels?.byteLength ?? 0,
      topXPixels: this.panelGeometry.top?.xPixels?.byteLength ?? 0,
      topYPixels: this.panelGeometry.top?.yPixels?.byteLength ?? 0,
      colorLut: this.colorLut.byteLength,
      contourSegments: this.contourData?.reduce((sum, contour) => sum + contour.segments.byteLength, 0) ?? 0,
    };
    const coreBytes = Object.values(arrays).reduce((sum, value) => sum + value, 0);
    const layerEstimates = {};
    let layerBytes = 0;
    for (const layer of this.layers.values()) {
      const estimate = layer.getMemoryEstimate();
      layerEstimates[layer.id] = estimate;
      layerBytes += estimate.ownedBytes;
    }
    const relationEstimates = {};
    let relationBytes = 0;
    for (const relation of this.relations.values()) {
      const estimate = relation.getMemoryEstimate();
      relationEstimates[relation.id] = estimate;
      relationBytes += estimate.bytes;
    }
    const bytes = coreBytes + layerBytes + relationBytes;
    let pointPatchPixelBytes = 0;
    for (const { canvas } of this.pointPatches.values()) pointPatchPixelBytes += canvas.width * canvas.height * 4;
    return { bytes, kib: bytes / 1024, arrays, layers: layerEstimates, relations: relationEstimates, pointPatchPixelBytes };
  }

  getRenderStats() {
    return { ...this.renderStats };
  }

  batch(callback) {
    if (typeof callback !== "function") throw new TypeError("batch callback must be a function");
    this.batchDepth += 1;
    try {
      callback(this);
    } finally {
      this.batchDepth -= 1;
      if (this.batchDepth === 0 && (this.dirty || this.overlayDirty)) {
        this.pendingBatchCommit = true;
        this._scheduleCommit();
      }
    }
    return this;
  }

  flush() {
    if (this.destroyed) return this;
    this.commitScheduled = false;
    this._commit();
    return this;
  }

  redraw(reorderDepth = true) {
    if (this.destroyed || !this.grid) return this;
    this._markDirty(
      DIRTY.LAYOUT | DIRTY.PANEL_GEOMETRY | DIRTY.MAIN_PROJECT
        | (reorderDepth ? DIRTY.MAIN_ORDER : 0) | DIRTY_ALL_BASE,
      OVERLAY_ALL,
      false,
    );
    return this.flush();
  }

  destroy() {
    if (this.destroyed) return;
    this._emit("destroy", this);
    this.destroyed = true;
    this.resizeObserver?.disconnect();
    if (this.pointerFrame) cancelAnimationFrame(this.pointerFrame);
    this.root.removeEventListener("keydown", this._onKeyDown);
    this.overlayCanvas.removeEventListener("pointerdown", this._onPointerDown);
    this.overlayCanvas.removeEventListener("pointermove", this._onPointerMove);
    this.overlayCanvas.removeEventListener("pointerup", this._onPointerUp);
    this.overlayCanvas.removeEventListener("pointercancel", this._onPointerUp);
    this.overlayCanvas.removeEventListener("wheel", this._onWheel);
    this.overlayCanvas.removeEventListener("dblclick", this._onDoubleClick);
    for (const relation of [...this.relations.values()]) relation.destroy();
    for (const layer of [...this.layers.values()]) layer.destroy();
    this.relations.clear();
    this.layers.clear();
    this.baseCanvas.remove();
    this.overlayCanvas.remove();
    this.root.classList.remove("plot3d-lite");
    this.listeners.clear();
    this.pointPatches.clear();
  }

  _emit(eventName, payload) {
    const listeners = this.listeners.get(eventName);
    if (!listeners) return;
    for (const listener of [...listeners]) listener(payload, this);
  }

  _markDirty(flags, overlayMask = 0, schedule = true, pointMask = overlayMask) {
    this.pointDirty |= pointMask;
    this.dirty |= flags;
    this.overlayDirty |= overlayMask;
    if (schedule) this._scheduleCommit();
  }

  _invalidate(flags, overlayMask = 0) {
    this._markDirty(flags, overlayMask, true);
  }

  _scheduleCommit() {
    if (this.destroyed || this.commitScheduled || this.batchDepth > 0 || this.inCommit) return;
    if (!this.width || !this.height || !this.grid) return;
    this.commitScheduled = true;
    const enqueue = typeof queueMicrotask === "function"
      ? queueMicrotask
      : (callback) => Promise.resolve().then(callback);
    enqueue(() => {
      if (this.destroyed) return;
      this.commitScheduled = false;
      this._commit();
    });
  }

  _commit() {
    if (this.destroyed || this.inCommit || !this.width || !this.height || !this.grid) return;
    let flags = this.dirty;
    let overlayMask = this.overlayDirty;
    if (!flags && !overlayMask) return;
    this.dirty = 0;
    this.overlayDirty = 0;
    this.inCommit = true;

    try {
      if (flags & DIRTY.LAYOUT) {
        this._computeLayout();
        flags |= DIRTY.PANEL_GEOMETRY | DIRTY.MAIN_PROJECT | DIRTY_ALL_BASE;
        overlayMask |= OVERLAY_ALL;
      }
      if (flags & DIRTY.PANEL_GEOMETRY) this._preparePanelGeometry();

      if ((flags & (DIRTY.LAYOUT | DIRTY.MAIN_ORDER)) || !this.projectionValid) {
        if (this._prepareSurfaceCells(!this.projectionValid)) flags |= DIRTY.MAIN_ORDER;
      }
      if (flags & DIRTY.MAIN_PROJECT) {
        const directionChanged = !this.projectionValid
          || this.projectedCamera.yaw !== this.camera.yaw
          || this.projectedCamera.pitch !== this.camera.pitch;
        const rollChanged = this.projectedCamera.roll !== this.camera.roll;
        if (!directionChanged && rollChanged) this.renderStats.rollRotations += 1;
        this._projectSurface();
      }
      if (flags & DIRTY.MAIN_ORDER) {
        this._sortCellDepth();
      }

      if (flags & DIRTY.MAIN_PROJECT) this.layerProjectionVersion += 1;

      const fullBase = (flags & DIRTY_ALL_BASE) === DIRTY_ALL_BASE;
      if (fullBase) {
        this._drawBase();
        this.renderStats.fullRedraws += 1;
      } else {
        if (flags & DIRTY.MAIN_PAINT) this._paintBaseRegion("main");
        if (flags & DIRTY.FRONT_BASE) this._paintBaseRegion("front");
        if (flags & DIRTY.RIGHT_BASE) this._paintBaseRegion("right");
        if (flags & DIRTY.TOP_BASE) this._paintBaseRegion("top");
      }

      if (overlayMask) {
        const pointMask = this.pointDirty & overlayMask;
        this.pointDirty &= ~overlayMask;
        this._drawOverlay(overlayMask, pointMask, Boolean(flags & DIRTY.LAYOUT));
      }
      this.renderStats.commits += 1;
      if (this.pendingBatchCommit) {
        this.renderStats.batchedCommits += 1;
        this.pendingBatchCommit = false;
      }
    } finally {
      this.inCommit = false;
      if (this.dirty || this.overlayDirty) this._scheduleCommit();
    }
  }

  _invalidatePanelCaches(dataChanged) {
    this.tickCache.clear();
    this.panelGeometry = { front: null, right: null, top: null };
    this.frontActivePath = { index: -1, path: null };
    this.rightActivePath = { index: -1, path: null };
    if (dataChanged) {
      this.topRaster = null;
      this.contourData = null;
    }
    this.topContourPath = null;
    this.mainContourPath = null;
  }

  _resizeFromTarget() {
    if (this.destroyed) return;
    const rect = this.root.getBoundingClientRect();
    const width = Math.max(160, Math.round(rect.width || this.root.clientWidth || 800));
    const height = Math.max(220, Math.round(rect.height || this.root.clientHeight || 560));
    this._applyCanvasSize(width, height);
  }

  _applyCanvasSize(width, height) {
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    if (this.width === width && this.height === height && this.dpr === dpr) return;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    for (const canvas of [this.baseCanvas, this.overlayCanvas]) {
      canvas.width = Math.round(width * this.dpr);
      canvas.height = Math.round(height * this.dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }
    this.baseContext.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.overlayContext.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this._invalidatePanelCaches(false);
    this.redraw(false);
  }

  _cursorFromIndices(xIndex, yIndex) {
    let safeX = clamp(Math.round(xIndex), 0, this.grid.columns - 1);
    let safeY = clamp(Math.round(yIndex), 0, this.grid.rows - 1);
    const finite = this._nearestFiniteIndices(safeX, safeY);
    if (finite) {
      safeX = finite.xIndex;
      safeY = finite.yIndex;
    }
    return {
      x: this.grid.xs[safeX],
      y: this.grid.ys[safeY],
      z: this.grid.z[safeY * this.grid.columns + safeX],
      xIndex: safeX,
      yIndex: safeY,
    };
  }

  _nearestFiniteIndices(xIndex, yIndex) {
    const { columns, rows, z, finiteCount } = this.grid;
    if (!finiteCount) return null;
    const start = yIndex * columns + xIndex;
    if (Number.isFinite(z[start])) return { xIndex, yIndex };

    // Visit the newly exposed perimeter only, including rings clipped by a grid edge.
    let bestIndex = -1;
    let bestDistance = Infinity;
    const visit = (x, y) => {
      const index = y * columns + x;
      if (!Number.isFinite(z[index])) return;
      const distance = (x - xIndex) ** 2 + (y - yIndex) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    };
    for (let radius = 1; radius < Math.max(columns, rows); radius += 1) {
      const left = xIndex - radius;
      const right = xIndex + radius;
      const top = yIndex - radius;
      const bottom = yIndex + radius;
      if (top >= 0 || bottom < rows) {
        for (let x = Math.max(0, left); x <= Math.min(columns - 1, right); x += 1) {
          if (top >= 0) visit(x, top);
          if (bottom < rows) visit(x, bottom);
        }
      }
      if (left >= 0 || right < columns) {
        for (let y = Math.max(0, top + 1); y <= Math.min(rows - 1, bottom - 1); y += 1) {
          if (left >= 0) visit(left, y);
          if (right < columns) visit(right, y);
        }
      }
      if (bestDistance <= (radius + 1) ** 2) break;
    }
    return bestIndex < 0 ? null : { xIndex: bestIndex % columns, yIndex: Math.floor(bestIndex / columns) };
  }

  _computeLayout() {
    const gap = 8;
    const margin = 8;
    const enabled = ["front", "right", "top"].filter((name) => this.panels[name]);
    this.layout = { main: null, front: null, right: null, top: null };

    if (this.width >= 720 && enabled.length) {
      const sideWidth = Math.max(230, Math.min(350, this.width * 0.34));
      this.layout.main = {
        x: margin,
        y: margin,
        width: this.width - sideWidth - margin * 2 - gap,
        height: this.height - margin * 2,
      };
      const panelHeight = (this.height - margin * 2 - gap * (enabled.length - 1)) / enabled.length;
      enabled.forEach((name, index) => {
        this.layout[name] = {
          x: this.layout.main.x + this.layout.main.width + gap,
          y: margin + index * (panelHeight + gap),
          width: sideWidth,
          height: panelHeight,
        };
      });
    } else if (enabled.length) {
      const linkedHeight = Math.max(180, this.height * 0.4);
      this.layout.main = {
        x: margin,
        y: margin,
        width: this.width - margin * 2,
        height: Math.max(140, this.height - linkedHeight - margin * 2 - gap),
      };
      const panelWidth = (this.width - margin * 2 - gap * (enabled.length - 1)) / enabled.length;
      enabled.forEach((name, index) => {
        this.layout[name] = {
          x: margin + index * (panelWidth + gap),
          y: this.layout.main.y + this.layout.main.height + gap,
          width: panelWidth,
          height: linkedHeight,
        };
      });
    } else {
      this.layout.main = { x: margin, y: margin, width: this.width - margin * 2, height: this.height - margin * 2 };
    }
  }

  _dataRange(name) {
    if (name === "x") return [this.grid.xMin, this.grid.xMax];
    if (name === "y") return [this.grid.yMin, this.grid.yMax];
    if (name === "z") return [this.grid.zMin, this.grid.zMax];
    throw new RangeError(`Unknown scale axis: ${name}`);
  }

  _scaleRange(name) {
    return this.view?.[name] ?? this._dataRange(name);
  }

  _colorRange() {
    return this.colorScale.domain === "data" ? this._dataRange("z") : this._scaleRange("z");
  }

  _getTicksForRange(name, range, pixelSpan, minSpaceOverride) {
    const axis = this.axes[name];
    const [minimum, maximum] = range;
    const minSpace = minSpaceOverride ?? axis.minSpace;
    const formatKey = typeof axis.format === "function" ? "custom" : String(axis.format);
    const key = `${name}|custom|${minimum}|${maximum}|${Math.round(pixelSpan)}|${minSpace}|${formatKey}`;
    let ticks = this.tickCache.get(key);
    if (!ticks) {
      ticks = generateLinearTicks(minimum, maximum, pixelSpan, { minSpace, format: axis.format });
      this.tickCache.set(key, ticks);
    }
    return ticks;
  }

  _getTicks(name, pixelSpan, minSpaceOverride) {
    const axis = this.axes[name];
    const [minimum, maximum] = this._scaleRange(name);
    const minSpace = minSpaceOverride ?? axis.minSpace;
    const formatKey = typeof axis.format === "function" ? "custom" : String(axis.format);
    const key = `${name}|${minimum}|${maximum}|${Math.round(pixelSpan)}|${minSpace}|${formatKey}`;
    let ticks = this.tickCache.get(key);
    if (!ticks) {
      ticks = generateLinearTicks(minimum, maximum, pixelSpan, {
        minSpace,
        format: axis.format,
      });
      this.tickCache.set(key, ticks);
    }
    return ticks;
  }

  _measureTextWidth(text, font = `10px ${FONT_FAMILY}`) {
    const key = `${font}|${text}`;
    if (this.textMeasureCache.has(key)) return this.textMeasureCache.get(key);
    const ctx = this.baseContext;
    let width = String(text).length * 6;
    if (typeof ctx.measureText === "function") {
      ctx.save();
      ctx.font = font;
      width = ctx.measureText(String(text)).width;
      ctx.restore();
    }
    this.textMeasureCache.set(key, width);
    return width;
  }

  _prepareCartesianFrame(rect, horizontalName, verticalName, rightPadding = PANEL_PADDING.right) {
    let padding = { ...PANEL_PADDING, right: rightPadding };
    let inner = makeInnerRect(rect, padding);
    let hTicks = this._getTicks(horizontalName, inner.width);
    let vTicks = this._getTicks(verticalName, inner.height);
    const verticalAxis = this.axes[verticalName];
    const horizontalAxis = this.axes[horizontalName];
    const widestVertical = verticalAxis.show
      ? Math.max(0, ...vTicks.labels.map((label) => this._measureTextWidth(label)))
      : 0;
    padding = {
      left: verticalAxis.show ? Math.max(46, Math.ceil(widestVertical) + 18) : 12,
      right: rightPadding,
      top: PANEL_PADDING.top,
      bottom: horizontalAxis.show ? PANEL_PADDING.bottom : 14,
    };
    inner = makeInnerRect(rect, padding);
    hTicks = this._getTicks(horizontalName, inner.width);
    vTicks = this._getTicks(verticalName, inner.height);
    return { inner, hTicks, vTicks, padding };
  }

  _preparePanelGeometry() {
    this.panelGeometry = { front: null, right: null, top: null };
    this.frontActivePath = { index: -1, path: null };
    this.rightActivePath = { index: -1, path: null };
    this.topContourPath = null;

    if (this.layout.front) {
      const frame = this._prepareCartesianFrame(this.layout.front, "x", "z");
      const { inner } = frame;
      const xTransform = createLinearTransform(...this._scaleRange("x"), inner.x, inner.x + inner.width);
      const zTransform = createLinearTransform(...this._scaleRange("z"), inner.y + inner.height, inner.y);
      const xPixels = new Float32Array(this.grid.columns);
      for (let index = 0; index < xPixels.length; index += 1) xPixels[index] = xTransform.map(this.grid.xs[index]);
      const geometry = {
        ...frame,
        xTransform,
        zTransform,
        xPixels,
        familyPath: null,
      };
      geometry.familyPath = this._buildFrontFamilyPath(geometry);
      this.panelGeometry.front = geometry;
    }

    if (this.layout.right) {
      const frame = this._prepareCartesianFrame(this.layout.right, "y", "z");
      const { inner } = frame;
      const yTransform = createLinearTransform(...this._scaleRange("y"), inner.x, inner.x + inner.width);
      const zTransform = createLinearTransform(...this._scaleRange("z"), inner.y + inner.height, inner.y);
      const yPixels = new Float32Array(this.grid.rows);
      for (let index = 0; index < yPixels.length; index += 1) yPixels[index] = yTransform.map(this.grid.ys[index]);
      const geometry = {
        ...frame,
        yTransform,
        zTransform,
        yPixels,
        familyPath: null,
      };
      geometry.familyPath = this._buildRightFamilyPath(geometry);
      this.panelGeometry.right = geometry;
    }

    if (this.layout.top) {
      const colorBarOptions = this.axes.colorBar;
      const provisionalInner = makeInnerRect(this.layout.top);
      const colorRange = this._colorRange();
      const colorTicks = colorBarOptions.show
        ? this._getTicksForRange("z", colorRange, provisionalInner.height, colorBarOptions.minSpace)
        : null;
      const widestColorLabel = colorTicks
        ? Math.max(0, ...colorTicks.labels.map((label) => this._measureTextWidth(label)))
        : 0;
      const colorBarSpace = colorBarOptions.show
        ? Math.max(
          58,
          Number(colorBarOptions.width) + Number(colorBarOptions.gap) + Math.ceil(widestColorLabel) + 10,
        )
        : PANEL_PADDING.right;
      const frame = this._prepareCartesianFrame(this.layout.top, "x", "y", colorBarSpace);
      const { inner } = frame;
      const xTransform = createLinearTransform(...this._scaleRange("x"), inner.x, inner.x + inner.width);
      const yTransform = createLinearTransform(...this._scaleRange("y"), inner.y + inner.height, inner.y);
      const xPixels = new Float32Array(this.grid.columns);
      const yPixels = new Float32Array(this.grid.rows);
      for (let index = 0; index < xPixels.length; index += 1) xPixels[index] = xTransform.map(this.grid.xs[index]);
      for (let index = 0; index < yPixels.length; index += 1) yPixels[index] = yTransform.map(this.grid.ys[index]);
      const colorBar = colorBarOptions.show ? {
        rect: {
          x: inner.x + inner.width + Number(colorBarOptions.gap),
          y: inner.y,
          width: Math.max(6, Number(colorBarOptions.width) || 10),
          height: inner.height,
        },
        ticks: this._getTicksForRange("z", colorRange, inner.height, colorBarOptions.minSpace),
        transform: createLinearTransform(...colorRange, inner.y + inner.height, inner.y),
      } : null;
      this.panelGeometry.top = {
        ...frame,
        xTransform,
        yTransform,
        xPixels,
        yPixels,
        colorBar,
      };
    }
  }

  _prepareSurfaceCells(dataChanged) {
    if (this.grid.connectRows) {
      if (!dataChanged && this.triangleIndices) return false;
      const indices = triangulateRows(this.grid);
      this.triangleIndices = indices;
      const count = indices.length / 3;
      this.cellDepth = new Float32Array(count);
      this.cellValue = new Float64Array(count);
      this.cellOrder = new Uint32Array(count);
      this.cellValid = new Uint8Array(count).fill(1);
      const { z } = this.grid;
      for (let i = 0; i < count; i += 1) {
        const k = i * 3;
        this.cellValue[i] = (z[indices[k]] + z[indices[k + 1]] + z[indices[k + 2]]) / 3;
      }
      this.surfaceStride = { x: 1, y: 1 };
      this.renderStats.surfaceCells = count;
      this.renderStats.surfaceStrideX = this.renderStats.surfaceStrideY = 1;
      return true;
    }
    this.triangleIndices = null;
    const cellColumns = Math.max(1, this.grid.columns - 1);
    const cellRows = Math.max(1, this.grid.rows - 1);
    const totalCells = cellColumns * cellRows;
    const main = this.layout.main;
    const area = Math.max(1, main.width - 2 * MAIN_PADDING) * Math.max(1, main.height - 2 * MAIN_PADDING);
    const budget = Math.min(this.performance.maxSurfaceCells, Math.max(100, Math.floor(area / PIXELS_PER_SURFACE_CELL)));
    let strideX = 1;
    let strideY = 1;
    if (totalCells > budget) {
      const ratio = Math.sqrt(totalCells / budget);
      strideX = Math.max(1, Math.ceil(ratio));
      strideY = Math.max(1, Math.ceil(ratio));
      const blocksX = Math.ceil(cellColumns / strideX);
      const blocksY = Math.ceil(cellRows / strideY);
      if (blocksX * blocksY > budget) {
        if (blocksX >= blocksY) strideX = Math.ceil(cellColumns / Math.floor(budget / blocksY));
        else strideY = Math.ceil(cellRows / Math.floor(budget / blocksX));
      }
    }
    const renderColumns = Math.ceil(cellColumns / strideX);
    const renderRows = Math.ceil(cellRows / strideY);
    const count = renderColumns * renderRows;
    if (!dataChanged && strideX === this.surfaceStride.x && strideY === this.surfaceStride.y) return false;
    if (this.cellOrder.length !== count) {
      this.cellDepth = new Float32Array(count);
      this.cellValue = new Float64Array(count);
      this.cellOrder = new Uint32Array(count);
      this.cellValid = new Uint8Array(count);
    }
    const { xs, ys, z, columns } = this.grid;
    this.cellMeanX = blockMeans(xs, strideX, renderColumns, this.cellMeanX);
    this.cellMeanY = blockMeans(ys, strideY, renderRows, this.cellMeanY);
    let index = 0;
    for (let y0 = 0; y0 < cellRows; y0 += strideY) {
      const y1 = Math.min(cellRows, y0 + strideY);
      for (let x0 = 0; x0 < cellColumns; x0 += strideX) {
        const x1 = Math.min(cellColumns, x0 + strideX);
        let sum = 0;
        for (let y = y0; y <= y1 && Number.isFinite(sum); y += 1) {
          const offset = y * columns;
          for (let x = x0; x <= x1; x += 1) {
            const value = z[offset + x];
            if (!Number.isFinite(value)) {
              sum = NaN;
              break;
            }
            sum += value;
          }
        }
        this.cellValid[index] = Number.isFinite(sum) ? 1 : 0;
        this.cellValue[index] = sum / ((x1 - x0 + 1) * (y1 - y0 + 1));
        index += 1;
      }
    }
    this.surfaceStride = { x: strideX, y: strideY };
    this.renderStats.surfaceCells = count;
    this.renderStats.surfaceStrideX = strideX;
    this.renderStats.surfaceStrideY = strideY;
    return true;
  }

  _projectSurface() {
    this.mainContourPath = null;
    this.basis = createCameraBasis(this.camera.yaw, this.camera.pitch, this.camera.roll);
    const { rows, columns, xs, ys, z } = this.grid;

    const [rx, ry, rz] = this.basis.right;
    const [ux, uy, uz] = this.basis.up;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    // A discrete view needs one coordinate pair per sample. Use the same buffers
    // for raw projection and fitted screen coordinates, and refit once per commit.
    for (let yIndex = 0; yIndex < rows; yIndex += 1) {
      const rowX = ys[yIndex] * ry;
      const rowY = ys[yIndex] * uy;
      const offset = yIndex * columns;
      for (let xIndex = 0; xIndex < columns; xIndex += 1) {
        const index = offset + xIndex;
        const value = z[index];
        if (!Number.isFinite(value)) {
          this.projectedX[index] = NaN;
          this.projectedY[index] = NaN;
          continue;
        }
        const x = xs[xIndex];
        const px = Math.fround(x * rx + rowX + value * rz);
        const py = Math.fround(-(x * ux + rowY + value * uz));
        this.projectedX[index] = px;
        this.projectedY[index] = py;
        if (Number.isFinite(px) && Number.isFinite(py)) {
          minX = Math.min(minX, px);
          maxX = Math.max(maxX, px);
          minY = Math.min(minY, py);
          maxY = Math.max(maxY, py);
        }
      }
    }
    this.projectedCamera = { ...this.camera };
    this.projectionValid = true;
    this._fitProjectedSurface(minX, maxX, minY, maxY);
  }

  _sortCellDepth() {
    // Projection is linear, so the depth of a block's centroid is its mean vertex depth.
    const [fx, fy, fz] = this.basis.forward;
    if (this.triangleIndices) {
      const { xs, ys, columns } = this.grid;
      for (let i = 0; i < this.cellOrder.length; i += 1) {
        let xyDepth = 0;
        for (let corner = 0; corner < 3; corner += 1) {
          const vertex = this.triangleIndices[i * 3 + corner];
          xyDepth += xs[vertex % columns] * fx + ys[Math.floor(vertex / columns)] * fy;
        }
        this.cellDepth[i] = xyDepth / 3 + this.cellValue[i] * fz;
        this.cellOrder[i] = i;
      }
    } else {
      let index = 0;
      for (const y of this.cellMeanY) {
        const yDepth = y * fy;
        for (let column = 0; column < this.cellMeanX.length; column += 1) {
          this.cellDepth[index] = this.cellValid[index]
            ? this.cellMeanX[column] * fx + yDepth + this.cellValue[index] * fz
            : -Infinity;
          this.cellOrder[index] = index;
          index += 1;
        }
      }
    }
    this.cellOrder.sort((a, b) => this.cellDepth[a] - this.cellDepth[b]);
  }

  _fitProjectedSurface(rawMinX, rawMaxX, rawMinY, rawMaxY) {
    const axisPoints = [
      [0, 0, 0],
      [this.grid.xMin, 0, 0], [this.grid.xMax, 0, 0],
      [0, this.grid.yMin, 0], [0, this.grid.yMax, 0],
      [0, 0, this.grid.zMin], [0, 0, this.grid.zMax],
    ];
    for (const [x, y, value] of axisPoints) {
      const rawX = x * this.basis.right[0] + y * this.basis.right[1] + value * this.basis.right[2];
      const rawY = -(x * this.basis.up[0] + y * this.basis.up[1] + value * this.basis.up[2]);
      rawMinX = Math.min(rawMinX, rawX);
      rawMaxX = Math.max(rawMaxX, rawX);
      rawMinY = Math.min(rawMinY, rawY);
      rawMaxY = Math.max(rawMaxY, rawY);
    }

    [rawMinX, rawMaxX] = expandDegenerate(rawMinX, rawMaxX);
    [rawMinY, rawMaxY] = expandDegenerate(rawMinY, rawMaxY);
    const main = this.layout.main;
    const availableWidth = Math.max(1, main.width - MAIN_PADDING * 2);
    const availableHeight = Math.max(1, main.height - MAIN_PADDING * 2);
    const scale = Math.min(availableWidth / (rawMaxX - rawMinX), availableHeight / (rawMaxY - rawMinY));
    const translateX = main.x + (main.width - (rawMaxX - rawMinX) * scale) / 2 - rawMinX * scale;
    const translateY = main.y + (main.height - (rawMaxY - rawMinY) * scale) / 2 - rawMinY * scale;
    this.mainTransform = { scale, translateX, translateY };

    for (let index = 0; index < this.projectedX.length; index += 1) {
      const rawX = this.projectedX[index];
      const rawY = this.projectedY[index];
      if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) {
        this.projectedX[index] = NaN;
        this.projectedY[index] = NaN;
        continue;
      }
      this.projectedX[index] = rawX * scale + translateX;
      this.projectedY[index] = rawY * scale + translateY;
    }

    this.pickBucketsValid = false;
  }

  _buildPickBuckets() {
    const main = this.layout.main;
    this.pickBucketColumns = Math.max(1, Math.ceil(main.width / PICK_BUCKET_SIZE));
    this.pickBucketRows = Math.max(1, Math.ceil(main.height / PICK_BUCKET_SIZE));
    const bucketCount = this.pickBucketColumns * this.pickBucketRows;
    if (this.pickBucketHeads.length !== bucketCount) this.pickBucketHeads = new Int32Array(bucketCount);
    this.pickBucketHeads.fill(-1);
    if (this.pickBucketNext.length !== this.projectedX.length) {
      this.pickBucketNext = new Int32Array(this.projectedX.length);
    }

    for (let index = 0; index < this.projectedX.length; index += 1) {
      const x = this.projectedX[index];
      const y = this.projectedY[index];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !pointInRect(x, y, main)) continue;
      const column = clamp(Math.floor((x - main.x) / PICK_BUCKET_SIZE), 0, this.pickBucketColumns - 1);
      const row = clamp(Math.floor((y - main.y) / PICK_BUCKET_SIZE), 0, this.pickBucketRows - 1);
      const bucket = row * this.pickBucketColumns + column;
      this.pickBucketNext[index] = this.pickBucketHeads[bucket];
      this.pickBucketHeads[bucket] = index;
    }
    this.pickBucketsValid = true;
  }

  _colors() {
    const style = getComputedStyle(this.root);
    const value = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
    return {
      panel: value("--plot3d-panel", "#ffffff"),
      text: value("--plot3d-text", "#17202a"),
      muted: value("--plot3d-muted", "#718096"),
      border: value("--plot3d-border", "#cbd5e0"),
      accent: value("--plot3d-accent", "#2563eb"),
      firstSlice: value("--plot3d-first-slice", "#db2777"),
      secondSlice: value("--plot3d-second-slice", "#059669"),
    };
  }

  _drawBase() {
    const ctx = this.baseContext;
    const colors = this._colors();
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.fillStyle = colors.panel;
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.font = `12px ${FONT_FAMILY}`;

    this._paintMainPanel(ctx, colors);
    if (this.layout.front) this._paintFrontPanel(ctx, colors);
    if (this.layout.right) this._paintRightPanel(ctx, colors);
    if (this.layout.top) this._paintTopPanel(ctx, colors);
  }

  _paintBaseRegion(name) {
    const rect = this.layout[name];
    if (!rect) return;
    const ctx = this.baseContext;
    const colors = this._colors();
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x - 1, rect.y - 1, rect.width + 2, rect.height + 2);
    ctx.clip();
    ctx.clearRect(rect.x - 1, rect.y - 1, rect.width + 2, rect.height + 2);
    ctx.fillStyle = colors.panel;
    ctx.fillRect(rect.x - 1, rect.y - 1, rect.width + 2, rect.height + 2);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.font = `12px ${FONT_FAMILY}`;
    if (name === "main") {
      this._paintMainPanel(ctx, colors);
      this.renderStats.mainRedraws += 1;
    } else if (name === "front") {
      this._paintFrontPanel(ctx, colors);
    } else if (name === "right") {
      this._paintRightPanel(ctx, colors);
    } else if (name === "top") {
      this._paintTopPanel(ctx, colors);
    }
    ctx.restore();
  }

  _paintMainPanel(ctx, colors) {
    this._drawPanelFrame(ctx, this.layout.main, "Axonometric", colors);
    ctx.save();
    ctx.beginPath();
    ctx.rect(this.layout.main.x + 1, this.layout.main.y + 20, this.layout.main.width - 2, this.layout.main.height - 21);
    ctx.clip();
    this._drawSurface(ctx, colors);
    this._drawMainContours(ctx, colors);
    this._drawAxes(ctx, colors);
    ctx.restore();
  }

  _paintFrontPanel(ctx, colors) {
    this._drawPanelFrame(ctx, this.layout.front, "Front  x–z", colors);
    this._drawFrontBase(ctx, colors);
    this.renderStats.frontBaseDraws += 1;
  }

  _paintRightPanel(ctx, colors) {
    this._drawPanelFrame(ctx, this.layout.right, "Right  y–z", colors);
    this._drawRightBase(ctx, colors);
    this.renderStats.rightBaseDraws += 1;
  }

  _paintTopPanel(ctx, colors) {
    this._drawPanelFrame(ctx, this.layout.top, "Top  x–y", colors);
    this._drawTopBase(ctx, colors);
    this.renderStats.topBaseDraws += 1;
  }

  _drawPanelFrame(ctx, rect, title, colors) {
    if (!rect) return;
    ctx.save();
    ctx.fillStyle = colors.panel;
    ctx.strokeStyle = colors.border;
    ctx.lineWidth = 1;
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    ctx.strokeRect(alignPixel(rect.x, 1, this.dpr), alignPixel(rect.y, 1, this.dpr), rect.width, rect.height);
    ctx.fillStyle = colors.text;
    ctx.font = `600 12px ${FONT_FAMILY}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(title, rect.x + 10, rect.y + 16);
    ctx.restore();
  }

  _getUndersideHatch(ctx) {
    if (this.undersideHatch === undefined) {
      const tile = document.createElement("canvas");
      tile.width = tile.height = 8;
      const ink = tile.getContext("2d");
      if (ink && ctx.createPattern) {
        // Continue the diagonal across tile corners so neighboring cells share one hatch.
        ink.strokeStyle = "rgba(20, 28, 38, 0.24)";
        ink.lineWidth = 1.2;
        ink.beginPath();
        for (const offset of [-8, 0, 8]) {
          ink.moveTo(offset - 1, 9);
          ink.lineTo(offset + 9, -1);
        }
        ink.stroke();
        this.undersideHatch = ctx.createPattern(tile, "repeat");
      } else {
        this.undersideHatch = null;
      }
    }
    return this.undersideHatch;
  }

  _drawSurface(ctx, colors) {
    const { columns, rows } = this.grid;
    const { x: strideX, y: strideY } = this.surfaceStride;
    const renderColumns = this.cellMeanX.length;
    const [colorMinimum, colorMaximum] = this._colorRange();
    const range = Math.max(1e-12, colorMaximum - colorMinimum);
    ctx.save();
    ctx.strokeStyle = colors.border;
    ctx.lineWidth = 0.55;

    for (let orderIndex = 0; orderIndex < this.cellOrder.length; orderIndex += 1) {
      const cellIndex = this.cellOrder[orderIndex];
      if (!this.cellValid[cellIndex]) continue;
      let i0, i1, i2, i3;
      if (this.triangleIndices) {
        const offset = cellIndex * 3;
        i0 = this.triangleIndices[offset];
        i1 = this.triangleIndices[offset + 1];
        i2 = this.triangleIndices[offset + 2];
        i3 = i2;
      } else {
        const x0Index = (cellIndex % renderColumns) * strideX;
        const y0Index = Math.floor(cellIndex / renderColumns) * strideY;
        const x1Index = Math.min(columns - 1, x0Index + strideX);
        const y1Index = Math.min(rows - 1, y0Index + strideY);
        i0 = y0Index * columns + x0Index;
        i1 = y0Index * columns + x1Index;
        i2 = y1Index * columns + x1Index;
        i3 = y1Index * columns + x0Index;
      }
      const x0 = this.projectedX[i0];
      const y0 = this.projectedY[i0];
      const x1 = this.projectedX[i1];
      const y1 = this.projectedY[i1];
      const x2 = this.projectedX[i2];
      const y2 = this.projectedY[i2];
      const x3 = this.projectedX[i3];
      const y3 = this.projectedY[i3];
      if (!Number.isFinite(x0 + y0 + x1 + y1 + x2 + y2 + x3 + y3)) continue;
      const averageZ = this.cellValue[cellIndex];
      if (!Number.isFinite(averageZ)) continue;
      const t = clamp((averageZ - colorMinimum) / range, 0, 1);
      const colorIndex = Math.round(t * (this.colorCssLut.length - 1));
      ctx.fillStyle = this.colorCssLut[colorIndex];
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.lineTo(x3, y3);
      ctx.closePath();
      ctx.fill();
      // Twice the projected area, from the diagonals. Avoid inking sub-pixel slivers.
      const signedArea = (x2 - x0) * (y3 - y1) - (y2 - y0) * (x3 - x1);
      // Canvas y increases downward, so positive winding exposes the underside.
      if (signedArea > 0.01) {
        const hatch = this._getUndersideHatch(ctx);
        if (hatch) {
          ctx.fillStyle = hatch;
          ctx.fill();
        }
      }
      const twiceArea = Math.abs(signedArea);
      if (twiceArea >= 8 || twiceArea < 0.01) ctx.stroke();
    }
    ctx.restore();
  }

  _ensureContours() {
    if (this.contourData || !this.contours.show || (!this.contours.top && !this.contours.main)) return;
    const range = this.contours.domain === "view" ? this._scaleRange("z") : this._dataRange("z");
    const levels = generateContourLevels(range, {
      count: this.contours.count,
      levels: this.contours.levels,
    });
    this.contourData = generateContourSegments(this.grid, levels);
    this.renderStats.contourBuilds += 1;
    this.renderStats.contourSegments = this.contourData.reduce(
      (sum, contour) => sum + contour.segments.length / 4,
      0,
    );
  }

  _appendTopContours(target) {
    this._ensureContours();
    const geometry = this.panelGeometry.top;
    if (!geometry || !this.contourData) return;
    for (const contour of this.contourData) {
      const segments = contour.segments;
      for (let index = 0; index < segments.length; index += 4) {
        target.moveTo(geometry.xTransform.map(segments[index]), geometry.yTransform.map(segments[index + 1]));
        target.lineTo(geometry.xTransform.map(segments[index + 2]), geometry.yTransform.map(segments[index + 3]));
      }
    }
  }

  _getTopContourPath() {
    if (this.topContourPath) return this.topContourPath;
    const path = createPath();
    if (path) this._appendTopContours(path);
    this.topContourPath = path;
    return path;
  }

  _drawTopContours(ctx, colors) {
    if (!this.contours.show || !this.contours.top) return;
    ctx.save();
    ctx.strokeStyle = this.contours.color || colors.text;
    ctx.globalAlpha = this.contours.alpha;
    ctx.lineWidth = this.contours.lineWidth;
    const path = this._getTopContourPath();
    if (path) ctx.stroke(path);
    else {
      ctx.beginPath();
      this._appendTopContours(ctx);
      ctx.stroke();
    }
    ctx.restore();
  }

  _appendMainContours(target) {
    this._ensureContours();
    if (!this.contourData) return;
    const basis = this.basis;
    const transform = this.mainTransform;
    for (const contour of this.contourData) {
      const z = contour.value;
      const segments = contour.segments;
      for (let index = 0; index < segments.length; index += 4) {
        const x0 = segments[index];
        const y0 = segments[index + 1];
        const x1 = segments[index + 2];
        const y1 = segments[index + 3];
        const rawX0 = x0 * basis.right[0] + y0 * basis.right[1] + z * basis.right[2];
        const rawY0 = -(x0 * basis.up[0] + y0 * basis.up[1] + z * basis.up[2]);
        const rawX1 = x1 * basis.right[0] + y1 * basis.right[1] + z * basis.right[2];
        const rawY1 = -(x1 * basis.up[0] + y1 * basis.up[1] + z * basis.up[2]);
        target.moveTo(rawX0 * transform.scale + transform.translateX, rawY0 * transform.scale + transform.translateY);
        target.lineTo(rawX1 * transform.scale + transform.translateX, rawY1 * transform.scale + transform.translateY);
      }
    }
  }

  _getMainContourPath() {
    if (this.mainContourPath) return this.mainContourPath;
    const path = createPath();
    if (path) this._appendMainContours(path);
    this.mainContourPath = path;
    return path;
  }

  _drawMainContours(ctx, colors) {
    if (!this.contours.show || !this.contours.main) return;
    ctx.save();
    ctx.strokeStyle = this.contours.color || colors.text;
    ctx.globalAlpha = this.contours.alpha;
    ctx.lineWidth = this.contours.lineWidth;
    const path = this._getMainContourPath();
    if (path) ctx.stroke(path);
    else {
      ctx.beginPath();
      this._appendMainContours(ctx);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawAxes(ctx, colors) {
    const origin = this.project(0, 0, 0);
    const axes = [
      {
        name: "x",
        point: (value) => this.project(value, 0, 0),
        minimum: this.grid.xMin,
        maximum: this.grid.xMax,
      },
      {
        name: "y",
        point: (value) => this.project(0, value, 0),
        minimum: this.grid.yMin,
        maximum: this.grid.yMax,
      },
      {
        name: "z",
        point: (value) => this.project(0, 0, value),
        minimum: this.grid.zMin,
        maximum: this.grid.zMax,
      },
    ];

    ctx.save();
    ctx.strokeStyle = colors.text;
    ctx.fillStyle = colors.text;
    ctx.lineWidth = 1.35;
    ctx.font = `600 11px ${FONT_FAMILY}`;

    for (const axis of axes) {
      const negative = axis.point(Math.min(0, axis.minimum));
      const positive = axis.point(Math.max(0, axis.maximum));
      if (Math.hypot(negative.x - origin.x, negative.y - origin.y) > 0.5) {
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(origin.x, origin.y);
        ctx.lineTo(negative.x, negative.y);
        ctx.stroke();
      }
      if (Math.hypot(positive.x - origin.x, positive.y - origin.y) > 0.5) {
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(origin.x, origin.y);
        ctx.lineTo(positive.x, positive.y);
        ctx.stroke();
        drawArrowhead(ctx, origin.x, origin.y, positive.x, positive.y);
        ctx.fillText(axisTitle(this.axes[axis.name]), positive.x + 5, positive.y - 5);
      }

      if (this.axes.main.ticks) {
        const start = axis.point(axis.minimum);
        const end = axis.point(axis.maximum);
        const length = Math.hypot(end.x - start.x, end.y - start.y);
        const ticks = this._getTicks(axis.name, length, 72);
        const dx = end.x - start.x;
        const dy = end.y - start.y;
        const inverseLength = 1 / Math.max(1, length);
        const normalX = -dy * inverseLength;
        const normalY = dx * inverseLength;
        ctx.font = `10px ${FONT_FAMILY}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        for (let index = 0; index < ticks.values.length; index += 1) {
          const value = ticks.values[index];
          if (value === 0) continue;
          const point = axis.point(value);
          ctx.beginPath();
          ctx.moveTo(point.x - normalX * 3, point.y - normalY * 3);
          ctx.lineTo(point.x + normalX * 3, point.y + normalY * 3);
          ctx.stroke();
          if (this.axes.main.values !== false) {
            ctx.fillText(ticks.labels[index], point.x + normalX * 10, point.y + normalY * 10);
          }
        }
      }
    }

    ctx.setLineDash([]);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.beginPath();
    ctx.arc(origin.x, origin.y, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillText("0", origin.x + 6, origin.y + 13);
    ctx.restore();
  }

  _drawFrontBase(ctx, colors) {
    const geometry = this.panelGeometry.front;
    if (!geometry) return;
    this._drawScientificAxes(ctx, geometry, "x", "z", colors);
    ctx.save();
    ctx.beginPath();
    ctx.rect(geometry.inner.x, geometry.inner.y, geometry.inner.width, geometry.inner.height);
    ctx.clip();
    ctx.strokeStyle = colors.muted;
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = 0.7;
    if (geometry.familyPath) {
      ctx.stroke(geometry.familyPath);
    } else {
      const step = Math.max(1, Math.ceil(this.grid.rows / Math.max(1, geometry.inner.height * this.dpr)));
      for (let yIndex = 0; yIndex < this.grid.rows; yIndex += step) {
        ctx.beginPath();
        this._appendFrontSlice(ctx, geometry, yIndex);
        ctx.stroke();
      }
    }
    ctx.restore();
    this._strokePlotBorder(ctx, geometry.inner, colors);
  }

  _drawRightBase(ctx, colors) {
    const geometry = this.panelGeometry.right;
    if (!geometry) return;
    this._drawScientificAxes(ctx, geometry, "y", "z", colors);
    ctx.save();
    ctx.beginPath();
    ctx.rect(geometry.inner.x, geometry.inner.y, geometry.inner.width, geometry.inner.height);
    ctx.clip();
    ctx.strokeStyle = colors.muted;
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = 0.7;
    if (geometry.familyPath) {
      ctx.stroke(geometry.familyPath);
    } else {
      const step = Math.max(1, Math.ceil(this.grid.columns / Math.max(1, geometry.inner.height * this.dpr)));
      for (let xIndex = 0; xIndex < this.grid.columns; xIndex += step) {
        ctx.beginPath();
        this._appendRightSlice(ctx, geometry, xIndex);
        ctx.stroke();
      }
    }
    ctx.restore();
    this._strokePlotBorder(ctx, geometry.inner, colors);
  }

  _drawTopBase(ctx, colors) {
    const geometry = this.panelGeometry.top;
    if (!geometry) return;
    this._ensureTopRaster();
    const { inner } = geometry;
    ctx.save();
    ctx.beginPath();
    ctx.rect(inner.x, inner.y, inner.width, inner.height);
    ctx.clip();
    ctx.imageSmoothingEnabled = false;
    if (this.topRaster) {
      const [xMin, xMax] = this._scaleRange("x");
      const [yMin, yMax] = this._scaleRange("y");
      const xSpan = Math.max(1e-12, this.grid.xMax - this.grid.xMin);
      const ySpan = Math.max(1e-12, this.grid.yMax - this.grid.yMin);
      const sourceX = (xMin - this.grid.xMin) / xSpan * this.topRaster.width;
      const sourceWidth = (xMax - xMin) / xSpan * this.topRaster.width;
      const sourceY = (this.grid.yMax - yMax) / ySpan * this.topRaster.height;
      const sourceHeight = (yMax - yMin) / ySpan * this.topRaster.height;
      ctx.drawImage(
        this.topRaster,
        sourceX,
        sourceY,
        sourceWidth,
        sourceHeight,
        inner.x,
        inner.y,
        inner.width,
        inner.height,
      );
    }
    this._drawTopContours(ctx, colors);
    ctx.restore();
    this._drawScientificAxes(ctx, geometry, "x", "y", colors);
    this._strokePlotBorder(ctx, inner, colors);
    if (geometry.colorBar) this._drawColorBar(ctx, geometry.colorBar, colors);
  }

  _drawColorBar(ctx, colorBar, colors) {
    const { rect, ticks, transform } = colorBar;
    const steps = Math.max(16, Math.min(96, Math.round(rect.height)));
    ctx.save();
    for (let index = 0; index < steps; index += 1) {
      const t0 = index / steps;
      const t1 = (index + 1) / steps;
      const [red, green, blue, alpha] = colorFromLut(this.colorLut, 1 - (t0 + t1) * 0.5);
      ctx.fillStyle = alpha >= 255
        ? `rgb(${red} ${green} ${blue})`
        : `rgb(${red} ${green} ${blue} / ${(alpha / 255).toFixed(3)})`;
      const y = rect.y + t0 * rect.height;
      ctx.fillRect(rect.x, y, rect.width, Math.ceil(rect.height / steps) + 1);
    }
    ctx.strokeStyle = colors.border;
    ctx.lineWidth = 1;
    ctx.strokeRect(alignPixel(rect.x, 1, this.dpr), alignPixel(rect.y, 1, this.dpr), rect.width, rect.height);
    ctx.fillStyle = colors.text;
    ctx.strokeStyle = colors.muted;
    ctx.font = `10px ${FONT_FAMILY}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (let index = 0; index < ticks.values.length; index += 1) {
      const y = transform.map(ticks.values[index]);
      ctx.beginPath();
      ctx.moveTo(rect.x + rect.width, y);
      ctx.lineTo(rect.x + rect.width + 4, y);
      ctx.stroke();
      ctx.fillText(ticks.labels[index], rect.x + rect.width + 6, y);
    }
    const label = this.axes.colorBar.label || axisTitle(this.axes.z);
    if (label) {
      ctx.font = `600 10px ${FONT_FAMILY}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(label, rect.x + rect.width / 2, rect.y - 4);
    }
    ctx.restore();
    this.renderStats.colorBarDraws += 1;
  }

  _drawScientificAxes(ctx, geometry, horizontalName, verticalName, colors) {
    const rect = geometry.inner;
    const horizontalAxis = this.axes[horizontalName];
    const verticalAxis = this.axes[verticalName];
    const horizontalTransform = horizontalName === "x" ? geometry.xTransform : geometry.yTransform;
    const verticalTransform = verticalName === "z" ? geometry.zTransform : geometry.yTransform;

    ctx.save();
    ctx.font = `10px ${FONT_FAMILY}`;
    ctx.lineWidth = 1;

    if (horizontalAxis.grid || verticalAxis.grid) {
      ctx.strokeStyle = colors.border;
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      if (horizontalAxis.grid) {
        for (const value of geometry.hTicks.values) {
          const x = alignPixel(horizontalTransform.map(value), 1, this.dpr);
          ctx.moveTo(x, rect.y);
          ctx.lineTo(x, rect.y + rect.height);
        }
      }
      if (verticalAxis.grid) {
        for (const value of geometry.vTicks.values) {
          const y = alignPixel(verticalTransform.map(value), 1, this.dpr);
          ctx.moveTo(rect.x, y);
          ctx.lineTo(rect.x + rect.width, y);
        }
      }
      ctx.stroke();
    }

    ctx.globalAlpha = 1;
    ctx.strokeStyle = colors.muted;
    ctx.fillStyle = colors.text;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    if (horizontalAxis.show) {
      for (let index = 0; index < geometry.hTicks.values.length; index += 1) {
        const value = geometry.hTicks.values[index];
        const x = horizontalTransform.map(value);
        ctx.beginPath();
        ctx.moveTo(x, rect.y + rect.height);
        ctx.lineTo(x, rect.y + rect.height + 4);
        ctx.stroke();
        ctx.fillText(geometry.hTicks.labels[index], x, rect.y + rect.height + 6);
      }
      ctx.font = `600 11px ${FONT_FAMILY}`;
      ctx.fillText(axisTitle(horizontalAxis), rect.x + rect.width / 2, rect.y + rect.height + 24);
    }

    ctx.font = `10px ${FONT_FAMILY}`;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    if (verticalAxis.show) {
      for (let index = 0; index < geometry.vTicks.values.length; index += 1) {
        const value = geometry.vTicks.values[index];
        const y = verticalTransform.map(value);
        ctx.beginPath();
        ctx.moveTo(rect.x - 4, y);
        ctx.lineTo(rect.x, y);
        ctx.stroke();
        ctx.fillText(geometry.vTicks.labels[index], rect.x - 7, y);
      }
      ctx.save();
      ctx.translate(rect.x - Math.max(34, (geometry.padding?.left ?? PANEL_PADDING.left) - 10), rect.y + rect.height / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.font = `600 11px ${FONT_FAMILY}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText(axisTitle(verticalAxis), 0, 0);
      ctx.restore();
    }

    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = colors.text;
    ctx.globalAlpha = 0.55;
    if (horizontalAxis.zeroLine && this._valueInScale(0, horizontalName)) {
      const x = alignPixel(horizontalTransform.map(0), 1, this.dpr);
      ctx.beginPath();
      ctx.moveTo(x, rect.y);
      ctx.lineTo(x, rect.y + rect.height);
      ctx.stroke();
    }
    if (verticalAxis.zeroLine && this._valueInScale(0, verticalName)) {
      const y = alignPixel(verticalTransform.map(0), 1, this.dpr);
      ctx.beginPath();
      ctx.moveTo(rect.x, y);
      ctx.lineTo(rect.x + rect.width, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  _strokePlotBorder(ctx, rect, colors) {
    ctx.save();
    ctx.strokeStyle = colors.border;
    ctx.lineWidth = 1;
    ctx.strokeRect(alignPixel(rect.x, 1, this.dpr), alignPixel(rect.y, 1, this.dpr), rect.width, rect.height);
    ctx.restore();
  }

  _valueInScale(value, name) {
    const [minimum, maximum] = this._scaleRange(name);
    return value >= minimum && value <= maximum;
  }

  _buildFrontFamilyPath(geometry) {
    const path = createPath();
    if (!path) return null;
    const step = Math.max(1, Math.ceil(this.grid.rows / Math.max(1, geometry.inner.height * this.dpr)));
    for (let yIndex = 0; yIndex < this.grid.rows; yIndex += step) {
      this._appendFrontSlice(path, geometry, yIndex);
    }
    return path;
  }

  _buildRightFamilyPath(geometry) {
    const path = createPath();
    if (!path) return null;
    const step = Math.max(1, Math.ceil(this.grid.columns / Math.max(1, geometry.inner.height * this.dpr)));
    for (let xIndex = 0; xIndex < this.grid.columns; xIndex += step) {
      this._appendRightSlice(path, geometry, xIndex);
    }
    return path;
  }

  _getFrontActivePath() {
    const geometry = this.panelGeometry.front;
    if (!geometry) return null;
    if (this.frontActivePath.index === this.cursor.yIndex) return this.frontActivePath.path;
    const path = createPath();
    if (path) this._appendFrontSlice(path, geometry, this.cursor.yIndex, true);
    this.frontActivePath = { index: this.cursor.yIndex, path };
    return path;
  }

  _getRightActivePath() {
    const geometry = this.panelGeometry.right;
    if (!geometry) return null;
    if (this.rightActivePath.index === this.cursor.xIndex) return this.rightActivePath.path;
    const path = createPath();
    if (path) this._appendRightSlice(path, geometry, this.cursor.xIndex, true);
    this.rightActivePath = { index: this.cursor.xIndex, path };
    return path;
  }

  _appendFrontSlice(target, geometry, yIndex, decimate = false) {
    const { columns, z } = this.grid;
    const getPoint = (xIndex) => {
      const value = z[yIndex * columns + xIndex];
      return Number.isFinite(value) ? [geometry.xPixels[xIndex], geometry.zTransform.map(value)] : null;
    };
    this._appendSeries(target, columns, getPoint, geometry.inner.width, decimate);
  }

  _appendRightSlice(target, geometry, xIndex, decimate = false) {
    const { rows, columns, z } = this.grid;
    const getPoint = (yIndex) => {
      const value = z[yIndex * columns + xIndex];
      return Number.isFinite(value) ? [geometry.yPixels[yIndex], geometry.zTransform.map(value)] : null;
    };
    this._appendSeries(target, rows, getPoint, geometry.inner.width, decimate);
  }

  _appendSeries(target, count, getPoint, pixelWidth, allowDecimation) {
    const shouldDecimate = allowDecimation && count >= pixelWidth * this.dpr * 4;
    if (!shouldDecimate) {
      let drawing = false;
      for (let index = 0; index < count; index += 1) {
        const point = getPoint(index);
        if (!point) {
          drawing = false;
          continue;
        }
        if (drawing) target.lineTo(point[0], point[1]);
        else {
          target.moveTo(point[0], point[1]);
          drawing = true;
        }
      }
      return;
    }

    let drawing = false;
    let bucket = null;
    let first = null;
    let last = null;
    let minPoint = null;
    let maxPoint = null;

    const flush = () => {
      if (!first) return;
      if (!drawing) {
        target.moveTo(first[0], first[1]);
        drawing = true;
      } else {
        target.lineTo(first[0], first[1]);
      }
      if (minPoint && minPoint !== first && minPoint !== last) target.lineTo(minPoint[0], minPoint[1]);
      if (maxPoint && maxPoint !== first && maxPoint !== last && maxPoint !== minPoint) target.lineTo(maxPoint[0], maxPoint[1]);
      if (last && last !== first) target.lineTo(last[0], last[1]);
      first = last = minPoint = maxPoint = null;
    };

    for (let index = 0; index < count; index += 1) {
      const point = getPoint(index);
      if (!point) {
        flush();
        bucket = null;
        drawing = false;
        continue;
      }
      const nextBucket = Math.floor(point[0] * this.dpr);
      if (bucket !== null && nextBucket !== bucket) flush();
      if (bucket !== nextBucket) {
        bucket = nextBucket;
        first = point;
        minPoint = point;
        maxPoint = point;
      }
      last = point;
      if (point[1] < minPoint[1]) minPoint = point;
      if (point[1] > maxPoint[1]) maxPoint = point;
    }
    flush();
  }

  _ensureTopRaster() {
    if (this.topRaster) return;
    const width = Math.max(1, this.grid.columns - 1);
    const height = Math.max(1, this.grid.rows - 1);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return;
    const image = context.createImageData(width, height);
    const { columns, rows, z } = this.grid;
    const [zMin, zMax] = this._colorRange();
    const range = Math.max(1e-12, zMax - zMin);

    for (let yIndex = 0; yIndex < rows - 1; yIndex += 1) {
      const destinationY = height - 1 - yIndex;
      for (let xIndex = 0; xIndex < columns - 1; xIndex += 1) {
        const sourceIndex = yIndex * columns + xIndex;
        const destinationIndex = (destinationY * width + xIndex) * 4;
        const z0 = z[sourceIndex];
        const z1 = z[sourceIndex + 1];
        const z2 = z[sourceIndex + columns + 1];
        const z3 = z[sourceIndex + columns];
        if (![z0, z1, z2, z3].every(Number.isFinite)) {
          image.data.set(this.colorScale.nanColor, destinationIndex);
          continue;
        }
        const value = (z0 + z1 + z2 + z3) * 0.25;
        const t = clamp((value - zMin) / range, 0, 1);
        const colorIndex = Math.round(t * (this.colorScale.steps - 1)) * 4;
        image.data[destinationIndex] = this.colorLut[colorIndex];
        image.data[destinationIndex + 1] = this.colorLut[colorIndex + 1];
        image.data[destinationIndex + 2] = this.colorLut[colorIndex + 2];
        image.data[destinationIndex + 3] = this.colorLut[colorIndex + 3];
      }
    }
    context.putImageData(image, 0, 0);
    this.topRaster = canvas;
  }

  _pointSliceAlpha(layer, panel, index) {
    const behavior = layer.sliceBehavior;
    if (behavior.mode === "hidden") return 0;
    if (behavior.mode === "all" || panel === "main" || panel === "top") return 1;
    if (behavior.mode === "selected-only") {
      return this.selection?.layerId === layer.id && this.selection.index === index ? 1 : 0;
    }
    const coordinate = panel === "front" ? layer.columns.y[index] : layer.columns.x[index];
    const cursorValue = panel === "front" ? this.cursor.y : this.cursor.x;
    const dataRange = panel === "front" ? this._dataRange("y") : this._dataRange("x");
    const sampleCount = panel === "front" ? this.grid.rows : this.grid.columns;
    const tolerance = behavior.tolerance ?? Math.max(1e-12, (dataRange[1] - dataRange[0]) / Math.max(1, sampleCount - 1) * 0.55);
    const distance = Math.abs(coordinate - cursorValue);
    if (behavior.mode === "nearest" || behavior.mode === "within-tolerance") return distance <= tolerance ? 1 : 0;
    if (behavior.mode === "distance-fade") {
      if (distance > tolerance * 4) return 0;
      return Math.max(behavior.minOpacity, 1 - distance / (tolerance * 4));
    }
    return 1;
  }

  _getPointProjection(layer) {
    const canCache = layer.cacheProjection
      && layer.length <= this.performance.maxCachedPointProjections;
    const transform = this.mainTransform;
    const key = `${layer.version}:${this.layerProjectionVersion}:${transform.scale}:${transform.translateX}:${transform.translateY}`;
    if (canCache && layer._mainProjection?.key === key) return layer._mainProjection;
    if (canCache) {
      const xPixels = layer._mainProjection?.x ?? new Float32Array(layer.length);
      const yPixels = layer._mainProjection?.y ?? new Float32Array(layer.length);
      const xs = layer.columns.x;
      const ys = layer.columns.y;
      const zs = layer.columns.z;
      const { right, up } = this.basis;
      for (let index = 0; index < layer.length; index += 1) {
        const x = xs[index];
        const y = ys[index];
        const z = zs[index];
        if (![x, y, z].every(Number.isFinite)) {
          xPixels[index] = Number.NaN;
          yPixels[index] = Number.NaN;
          continue;
        }
        const rawX = x * right[0] + y * right[1] + z * right[2];
        const rawY = -(x * up[0] + y * up[1] + z * up[2]);
        xPixels[index] = rawX * transform.scale + transform.translateX;
        yPixels[index] = rawY * transform.scale + transform.translateY;
      }
      layer._mainProjection = { key, x: xPixels, y: yPixels };
      this.renderStats.pointProjectionBuilds += 1;
      return layer._mainProjection;
    }
    layer._mainProjection = null;
    return null;
  }

  _pointPanelPosition(layer, panel, index, targetZ = null, mainProjection = undefined) {
    const x = layer.columns.x[index];
    const y = layer.columns.y[index];
    const z = targetZ ?? layer.columns.z[index];
    if (![x, y, z].every(Number.isFinite)) return null;
    if (panel === "main") {
      const projection = mainProjection === undefined ? this._getPointProjection(layer) : mainProjection;
      if (projection && targetZ == null) return { x: projection.x[index], y: projection.y[index] };
      const rawX = x * this.basis.right[0] + y * this.basis.right[1] + z * this.basis.right[2];
      const rawY = -(x * this.basis.up[0] + y * this.basis.up[1] + z * this.basis.up[2]);
      return {
        x: rawX * this.mainTransform.scale + this.mainTransform.translateX,
        y: rawY * this.mainTransform.scale + this.mainTransform.translateY,
      };
    }
    const geometry = this.panelGeometry[panel];
    if (!geometry) return null;
    if (panel === "front") return { x: geometry.xTransform.map(x), y: geometry.zTransform.map(z) };
    if (panel === "right") return { x: geometry.yTransform.map(y), y: geometry.zTransform.map(z) };
    return { x: geometry.xTransform.map(x), y: geometry.yTransform.map(y) };
  }

  _drawRelationConnectors(ctx, layer, panel, mainProjection = undefined) {
    if (panel === "top") return;
    for (const relation of this.relations.values()) {
      if (relation.source !== layer || !relation.connectors.visible) continue;
      const targetValues = relation.getTargetValues();
      ctx.save();
      ctx.strokeStyle = relation.connectors.color;
      ctx.globalAlpha = relation.connectors.opacity;
      ctx.lineWidth = relation.connectors.lineWidth;
      ctx.beginPath();
      let segments = 0;
      for (let index = 0; index < layer.length; index += 1) {
        if (!layer.isIndexVisible(index) || this._pointSliceAlpha(layer, panel, index) <= 0) continue;
        const sourcePoint = this._pointPanelPosition(layer, panel, index, null, mainProjection);
        const targetPoint = this._pointPanelPosition(layer, panel, index, targetValues[index], mainProjection);
        if (!sourcePoint || !targetPoint) continue;
        ctx.moveTo(sourcePoint.x, sourcePoint.y);
        ctx.lineTo(targetPoint.x, targetPoint.y);
        segments += 1;
      }
      if (segments) ctx.stroke();
      ctx.restore();
      this.renderStats.relationConnectorSegments += segments;
    }
  }

  _drawPointLayer(ctx, layer, panel) {
    const style = layer.style;
    if (!style.visible || layer.length === 0) return;
    const colorValues = style.colorBy ? layer.getColumn(style.colorBy) : null;
    const colorRange = colorValues
      ? ((Array.isArray(style.colorRange) || ArrayBuffer.isView(style.colorRange)) ? style.colorRange : layer.getFieldRange(style.colorBy))
      : null;
    const colors = colorValues ? layer.getColorCssLut() : null;
    const colorSpan = colorRange ? Math.max(1e-12, colorRange[1] - colorRange[0]) : 1;
    const sizeValues = style.sizeBy ? layer.getColumn(style.sizeBy) : null;
    const sizeRange = sizeValues ? layer.getFieldRange(style.sizeBy) : null;
    const sizeSpan = sizeRange ? Math.max(1e-12, sizeRange[1] - sizeRange[0]) : 1;
    const selectedIndex = this.selection?.layerId === layer.id ? this.selection.index : -1;
    const mainProjection = panel === "main" ? this._getPointProjection(layer) : undefined;

    this._drawRelationConnectors(ctx, layer, panel, mainProjection);
    ctx.save();
    ctx.lineWidth = style.lineWidth;
    ctx.strokeStyle = style.stroke;

    const uniformAlpha = layer.sliceBehavior.mode === "all" || panel === "main" || panel === "top";
    const supportsArcPath = typeof Path2D !== "undefined" && typeof Path2D.prototype?.arc === "function";
    let drawn = 0;
    if (!colorValues && uniformAlpha) {
      ctx.globalAlpha = style.opacity;
      ctx.fillStyle = style.color;
      ctx.beginPath();
      for (let index = 0; index < layer.length; index += 1) {
        if (index === selectedIndex || !layer.isIndexVisible(index)) continue;
        const point = this._pointPanelPosition(layer, panel, index, null, mainProjection);
        if (!point) continue;
        let radius = style.radius;
        if (sizeValues && Number.isFinite(sizeValues[index])) {
          const t = clamp((sizeValues[index] - sizeRange[0]) / sizeSpan, 0, 1);
          radius = style.sizeRange[0] + (style.sizeRange[1] - style.sizeRange[0]) * t;
        }
        ctx.moveTo(point.x + radius, point.y);
        ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
        drawn += 1;
      }
      if (drawn) {
        ctx.fill();
        if (style.lineWidth > 0) ctx.stroke();
      }
    } else if (colorValues && uniformAlpha && supportsArcPath) {
      const paths = new Array(colors.length);
      for (let index = 0; index < layer.length; index += 1) {
        if (index === selectedIndex || !layer.isIndexVisible(index)) continue;
        const point = this._pointPanelPosition(layer, panel, index, null, mainProjection);
        const colorValue = colorValues[index];
        if (!point || !Number.isFinite(colorValue)) continue;
        let radius = style.radius;
        if (sizeValues && Number.isFinite(sizeValues[index])) {
          const sizeT = clamp((sizeValues[index] - sizeRange[0]) / sizeSpan, 0, 1);
          radius = style.sizeRange[0] + (style.sizeRange[1] - style.sizeRange[0]) * sizeT;
        }
        const colorT = clamp((colorValue - colorRange[0]) / colorSpan, 0, 1);
        const bucket = Math.round(colorT * (colors.length - 1));
        const path = paths[bucket] ?? (paths[bucket] = new Path2D());
        path.moveTo(point.x + radius, point.y);
        path.arc(point.x, point.y, radius, 0, Math.PI * 2);
        drawn += 1;
      }
      ctx.globalAlpha = style.opacity;
      for (let bucket = 0; bucket < paths.length; bucket += 1) {
        const path = paths[bucket];
        if (!path) continue;
        ctx.fillStyle = colors[bucket];
        ctx.fill(path);
        if (style.lineWidth > 0) ctx.stroke(path);
      }
    } else {
      for (let index = 0; index < layer.length; index += 1) {
        if (index === selectedIndex || !layer.isIndexVisible(index)) continue;
        const sliceAlpha = this._pointSliceAlpha(layer, panel, index);
        if (sliceAlpha <= 0) continue;
        const point = this._pointPanelPosition(layer, panel, index, null, mainProjection);
        if (!point) continue;
        let radius = style.radius;
        if (sizeValues && Number.isFinite(sizeValues[index])) {
          const t = clamp((sizeValues[index] - sizeRange[0]) / sizeSpan, 0, 1);
          radius = style.sizeRange[0] + (style.sizeRange[1] - style.sizeRange[0]) * t;
        }
        if (colorValues && Number.isFinite(colorValues[index])) {
          const t = clamp((colorValues[index] - colorRange[0]) / colorSpan, 0, 1);
          ctx.fillStyle = colors[Math.round(t * (colors.length - 1))];
        } else {
          ctx.fillStyle = style.color;
        }
        ctx.globalAlpha = style.opacity * sliceAlpha;
        ctx.beginPath();
        ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
        ctx.fill();
        if (style.lineWidth > 0) ctx.stroke();
        drawn += 1;
      }
    }
    if (selectedIndex >= 0 && layer.isIndexVisible(selectedIndex)) {
      const point = this._pointPanelPosition(layer, panel, selectedIndex, null, mainProjection);
      if (point) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = style.color;
        ctx.strokeStyle = style.selectedStroke;
        ctx.lineWidth = style.selectedLineWidth;
        ctx.beginPath();
        ctx.arc(point.x, point.y, style.selectedRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        drawn += 1;
      }
    }
    ctx.restore();
    this.renderStats.pointLayerDraws += 1;
    this.renderStats.pointLayerPoints += drawn;
  }

  _drawPointLayers(ctx, panel) {
    if (!this.layers.size) return;
    const rect = panel === "main" ? this.layout.main : this.panelGeometry[panel]?.inner;
    if (!rect) return;
    ctx.save();
    ctx.beginPath();
    if (panel === "main") ctx.rect(rect.x + 1, rect.y + 20, rect.width - 2, rect.height - 21);
    else ctx.rect(rect.x, rect.y, rect.width, rect.height);
    ctx.clip();
    let hasPoints = false;
    for (const layer of this.layers.values()) {
      if (!layer.style.visible || !layer.length) continue;
      this._drawPointLayer(ctx, layer, panel);
      hasPoints = true;
    }
    ctx.restore();
    return hasPoints;
  }

  // Points stay on the overlay between cursor moves. Save only the pixels the
  // cursor will cover so restoring a marker never requires repainting the cloud.
  _preparePointOverlay(panel, pointsChanged, damage) {
    const ctx = this.overlayContext;
    let patch = this.pointPatches.get(panel);
    if (pointsChanged || !patch) {
      this._clearOverlayRegion(this.layout[panel]);
      if (!this._drawPointLayers(ctx, panel)) {
        this.pointPatches.delete(panel);
        return;
      }
    } else if (patch.width) {
      ctx.clearRect(patch.left / this.dpr, patch.top / this.dpr, patch.width / this.dpr, patch.height / this.dpr);
      ctx.drawImage(patch.canvas, patch.left / this.dpr, patch.top / this.dpr, patch.width / this.dpr, patch.height / this.dpr);
    }

    if (!patch) {
      patch = { canvas: document.createElement("canvas"), width: 0, height: 0 };
      this.pointPatches.set(panel, patch);
    }
    if (!damage) {
      patch.width = 0;
      return;
    }
    const left = Math.floor(damage.x * this.dpr);
    const top = Math.floor(damage.y * this.dpr);
    const width = Math.ceil((damage.x + damage.width) * this.dpr) - left;
    const height = Math.ceil((damage.y + damage.height) * this.dpr) - top;
    if (!pointsChanged && left === patch.left && top === patch.top && width === patch.width && height === patch.height) return;
    const canvas = patch.canvas;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      this.pointPatches.delete(panel);
      return;
    }
    context.clearRect(0, 0, width, height);
    context.drawImage(this.overlayCanvas, left, top, width, height, 0, 0, width, height);
    Object.assign(patch, { left, top, width, height });
  }

  _drawOverlay(mask, pointMask, layoutChanged) {
    const ctx = this.overlayContext;
    const colors = this._colors();
    if (layoutChanged || !this.layers.size) this.pointPatches.clear();
    if (layoutChanged) ctx.clearRect(0, 0, this.width, this.height);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    if (mask & OVERLAY.MAIN) {
      const vertexIndex = this.cursor.yIndex * this.grid.columns + this.cursor.xIndex;
      const x = this.projectedX[vertexIndex];
      const y = this.projectedY[vertexIndex];
      const visible = Number.isFinite(x) && Number.isFinite(y);
      const damage = visible ? { x: x - 8, y: y - 8, width: 16, height: 16 } : null;
      this._preparePointOverlay("main", pointMask & OVERLAY.MAIN, damage);
      if (visible) {
        ctx.save();
        ctx.fillStyle = colors.accent;
        ctx.strokeStyle = colors.panel;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    if ((mask & OVERLAY.FRONT) && this.panelGeometry.front) {
      const geometry = this.panelGeometry.front;
      this._preparePointOverlay("front", pointMask & OVERLAY.FRONT, geometry.inner);
      ctx.save();
      ctx.beginPath();
      ctx.rect(geometry.inner.x, geometry.inner.y, geometry.inner.width, geometry.inner.height);
      ctx.clip();
      ctx.strokeStyle = colors.firstSlice;
      ctx.lineWidth = 2.2;
      const path = this._getFrontActivePath();
      if (path) ctx.stroke(path);
      else {
        ctx.beginPath();
        this._appendFrontSlice(ctx, geometry, this.cursor.yIndex, true);
        ctx.stroke();
      }
      this._drawMarker(ctx,
        geometry.xTransform.map(this.cursor.x),
        geometry.zTransform.map(this.cursor.z),
        colors.firstSlice,
        colors.panel,
      );
      ctx.restore();
    }

    if ((mask & OVERLAY.RIGHT) && this.panelGeometry.right) {
      const geometry = this.panelGeometry.right;
      this._preparePointOverlay("right", pointMask & OVERLAY.RIGHT, geometry.inner);
      ctx.save();
      ctx.beginPath();
      ctx.rect(geometry.inner.x, geometry.inner.y, geometry.inner.width, geometry.inner.height);
      ctx.clip();
      ctx.strokeStyle = colors.secondSlice;
      ctx.lineWidth = 2.2;
      const path = this._getRightActivePath();
      if (path) ctx.stroke(path);
      else {
        ctx.beginPath();
        this._appendRightSlice(ctx, geometry, this.cursor.xIndex, true);
        ctx.stroke();
      }
      this._drawMarker(ctx,
        geometry.yTransform.map(this.cursor.y),
        geometry.zTransform.map(this.cursor.z),
        colors.secondSlice,
        colors.panel,
      );
      ctx.restore();
    }

    if ((mask & OVERLAY.TOP) && this.panelGeometry.top) {
      const geometry = this.panelGeometry.top;
      this._preparePointOverlay("top", pointMask & OVERLAY.TOP, geometry.inner);
      const crossX = geometry.xTransform.map(this.cursor.x);
      const crossY = geometry.yTransform.map(this.cursor.y);
      ctx.save();
      ctx.beginPath();
      ctx.rect(geometry.inner.x, geometry.inner.y, geometry.inner.width, geometry.inner.height);
      ctx.clip();
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(geometry.inner.x, crossY);
      ctx.lineTo(geometry.inner.x + geometry.inner.width, crossY);
      ctx.moveTo(crossX, geometry.inner.y);
      ctx.lineTo(crossX, geometry.inner.y + geometry.inner.height);
      ctx.stroke();
      this._drawMarker(ctx, crossX, crossY, colors.accent, colors.panel);
      ctx.restore();
    }
    this.renderStats.overlayRedraws += 1;
  }

  _clearOverlayRegion(rect) {
    if (!rect) return;
    this.overlayContext.clearRect(rect.x - 3, rect.y - 3, rect.width + 6, rect.height + 6);
  }

  _drawMarker(ctx, x, y, fill, stroke) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    ctx.save();
    ctx.fillStyle = fill;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x, y, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  _handleKeyDown(event) {
    const key = event.key.toLowerCase();
    const actions = {
      a: ["yaw", -1],
      d: ["yaw", 1],
      w: ["pitch", 1],
      s: ["pitch", -1],
      q: ["roll", -1],
      e: ["roll", 1],
      ",": ["yaw", -1],
      ".": ["yaw", 1],
    };
    const action = actions[key];
    if (!action) return;
    event.preventDefault();
    this.stepCamera(action[0], action[1]);
  }

  _pointerPosition(event) {
    const rect = this.overlayCanvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * (this.width / rect.width),
      y: (event.clientY - rect.top) * (this.height / rect.height),
    };
  }

  _panelAtPoint(point) {
    for (const name of ["front", "right", "top", "main"]) {
      if (pointInRect(point.x, point.y, this.layout[name])) return name;
    }
    return null;
  }

  _axesForPanel(name) {
    if (name === "front") return ["x", "z"];
    if (name === "right") return ["y", "z"];
    if (name === "top") return ["x", "y"];
    return [];
  }

  _handlePointerDown(event) {
    this.root.focus({ preventScroll: true });
    this.dragging = true;
    this.overlayCanvas.setPointerCapture?.(event.pointerId);
    const point = this._pointerPosition(event);
    const panel = this._panelAtPoint(point);
    if (this.interaction.pointSelection !== false && panel === "main") {
      const hit = this._pickPointLayer(point.x, point.y, Number(this.interaction.pointPickRadius) || DEFAULT_INTERACTION.pointPickRadius);
      if (hit) {
        this.dragMode = "point";
        this.select({ layerId: hit.layer.id, index: hit.index });
        this.setCursor({ x: hit.layer.columns.x[hit.index], y: hit.layer.columns.y[hit.index] });
        return;
      }
    }
    if (this.interaction.shiftDragPan && event.shiftKey && this._axesForPanel(panel).length) {
      this.dragMode = "pan";
      this.panState = { panel, point };
      return;
    }
    this.dragMode = "cursor";
    this._pickAt(event);
  }

  _handlePointerMove(event) {
    if (!this.dragging) return;
    this.pendingPointerEvent = event;
    if (this.pointerFrame) return;
    this.pointerFrame = requestAnimationFrame(() => {
      this.pointerFrame = 0;
      const pending = this.pendingPointerEvent;
      this.pendingPointerEvent = null;
      if (!pending || !this.dragging) return;
      if (this.dragMode === "pan") this._panAt(pending);
      else if (this.dragMode !== "point") this._pickAt(pending);
    });
  }

  _handlePointerUp(event) {
    if (!this.dragging) return;
    this.dragging = false;
    this.dragMode = null;
    this.panState = null;
    this.pendingPointerEvent = null;
    this.overlayCanvas.releasePointerCapture?.(event.pointerId);
  }

  _panAt(event) {
    if (!this.panState) return;
    const point = this._pointerPosition(event);
    const previous = this.panState.point;
    const geometry = this.panelGeometry[this.panState.panel];
    if (!geometry) return;
    const deltaX = point.x - previous.x;
    const deltaY = point.y - previous.y;
    const deltas = {};

    if (this.panState.panel === "front") {
      deltas.x = -deltaX / geometry.xTransform.multiplier;
      deltas.z = -deltaY / geometry.zTransform.multiplier;
    } else if (this.panState.panel === "right") {
      deltas.y = -deltaX / geometry.yTransform.multiplier;
      deltas.z = -deltaY / geometry.zTransform.multiplier;
    } else if (this.panState.panel === "top") {
      deltas.x = -deltaX / geometry.xTransform.multiplier;
      deltas.y = -deltaY / geometry.yTransform.multiplier;
    }

    this.panState.point = point;
    this.renderStats.panFrames += 1;
    this.panView(deltas);
  }

  _handleWheel(event) {
    if (!this.interaction.wheelZoom) return;
    const point = this._pointerPosition(event);
    const panel = this._panelAtPoint(point);
    if (!this._axesForPanel(panel).length) return;
    event.preventDefault();
    const geometry = this.panelGeometry[panel];
    if (!geometry) return;
    const rate = Number.isFinite(Number(this.interaction.zoomRate))
      ? Number(this.interaction.zoomRate)
      : DEFAULT_INTERACTION.zoomRate;
    const rawFactor = Math.exp(clamp(event.deltaY, -240, 240) * rate);
    const factor = clamp(rawFactor, 0.5, 2);
    const anchors = {};

    if (panel === "front") {
      anchors.x = geometry.xTransform.invert(clamp(point.x, geometry.inner.x, geometry.inner.x + geometry.inner.width));
      anchors.z = geometry.zTransform.invert(clamp(point.y, geometry.inner.y, geometry.inner.y + geometry.inner.height));
    } else if (panel === "right") {
      anchors.y = geometry.yTransform.invert(clamp(point.x, geometry.inner.x, geometry.inner.x + geometry.inner.width));
      anchors.z = geometry.zTransform.invert(clamp(point.y, geometry.inner.y, geometry.inner.y + geometry.inner.height));
    } else if (panel === "top") {
      anchors.x = geometry.xTransform.invert(clamp(point.x, geometry.inner.x, geometry.inner.x + geometry.inner.width));
      anchors.y = geometry.yTransform.invert(clamp(point.y, geometry.inner.y, geometry.inner.y + geometry.inner.height));
    }

    this.renderStats.wheelZooms += 1;
    this.zoomView(factor, anchors);
  }

  _handleDoubleClick(event) {
    if (!this.interaction.doubleClickReset) return;
    const panel = this._panelAtPoint(this._pointerPosition(event));
    const axes = this._axesForPanel(panel);
    if (!axes.length) return;
    event.preventDefault();
    this.resetView(axes);
  }

  _pickAt(event) {
    const point = this._pointerPosition(event);
    if (pointInRect(point.x, point.y, this.layout.front)) {
      const geometry = this.panelGeometry.front;
      const value = geometry.xTransform.invert(clamp(point.x, geometry.inner.x, geometry.inner.x + geometry.inner.width));
      this.setCursor({ x: value, yIndex: this.cursor.yIndex });
      return;
    }
    if (pointInRect(point.x, point.y, this.layout.right)) {
      const geometry = this.panelGeometry.right;
      const value = geometry.yTransform.invert(clamp(point.x, geometry.inner.x, geometry.inner.x + geometry.inner.width));
      this.setCursor({ xIndex: this.cursor.xIndex, y: value });
      return;
    }
    if (pointInRect(point.x, point.y, this.layout.top)) {
      const geometry = this.panelGeometry.top;
      this.setCursor({
        x: geometry.xTransform.invert(clamp(point.x, geometry.inner.x, geometry.inner.x + geometry.inner.width)),
        y: geometry.yTransform.invert(clamp(point.y, geometry.inner.y, geometry.inner.y + geometry.inner.height)),
      });
      return;
    }
    if (pointInRect(point.x, point.y, this.layout.main)) {
      const bestIndex = this._pickMainVertex(point.x, point.y);
      if (bestIndex >= 0) {
        this.setCursor({
          xIndex: bestIndex % this.grid.columns,
          yIndex: Math.floor(bestIndex / this.grid.columns),
        });
      }
    }
  }

  _pickPointLayer(x, y, radius = DEFAULT_INTERACTION.pointPickRadius) {
    const maximumDistance = Math.max(1, radius) ** 2;
    let best = null;
    let bestDistance = maximumDistance;
    const layers = [...this.layers.values()];
    for (let layerIndex = layers.length - 1; layerIndex >= 0; layerIndex -= 1) {
      const layer = layers[layerIndex];
      if (!layer.style.visible) continue;
      const projection = this._getPointProjection(layer);
      const xs = layer.columns.x;
      const ys = layer.columns.y;
      const zs = layer.columns.z;
      for (let index = 0; index < layer.length; index += 1) {
        if (!layer.isIndexVisible(index)) continue;
        let px;
        let py;
        if (projection) {
          px = projection.x[index];
          py = projection.y[index];
        } else {
          const pointX = xs[index];
          const pointY = ys[index];
          const pointZ = zs[index];
          if (![pointX, pointY, pointZ].every(Number.isFinite)) continue;
          const rawX = pointX * this.basis.right[0] + pointY * this.basis.right[1] + pointZ * this.basis.right[2];
          const rawY = -(pointX * this.basis.up[0] + pointY * this.basis.up[1] + pointZ * this.basis.up[2]);
          px = rawX * this.mainTransform.scale + this.mainTransform.translateX;
          py = rawY * this.mainTransform.scale + this.mainTransform.translateY;
        }
        if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
        const dx = px - x;
        const dy = py - y;
        const distance = dx * dx + dy * dy;
        if (distance <= bestDistance) {
          bestDistance = distance;
          best = { layer, index, distance: Math.sqrt(distance) };
        }
      }
    }
    return best;
  }

  _pickMainVertex(x, y) {
    if (!this.pickBucketsValid) this._buildPickBuckets();
    const main = this.layout.main;
    const centerColumn = clamp(Math.floor((x - main.x) / PICK_BUCKET_SIZE), 0, this.pickBucketColumns - 1);
    const centerRow = clamp(Math.floor((y - main.y) / PICK_BUCKET_SIZE), 0, this.pickBucketRows - 1);
    let bestIndex = -1;
    let bestDistance = Infinity;

    for (let radius = 0; radius <= 2 && bestIndex < 0; radius += 1) {
      const minimumColumn = Math.max(0, centerColumn - radius);
      const maximumColumn = Math.min(this.pickBucketColumns - 1, centerColumn + radius);
      const minimumRow = Math.max(0, centerRow - radius);
      const maximumRow = Math.min(this.pickBucketRows - 1, centerRow + radius);
      for (let row = minimumRow; row <= maximumRow; row += 1) {
        for (let column = minimumColumn; column <= maximumColumn; column += 1) {
          if (radius > 0 && column > minimumColumn && column < maximumColumn && row > minimumRow && row < maximumRow) continue;
          let index = this.pickBucketHeads[row * this.pickBucketColumns + column];
          while (index >= 0) {
            const dx = this.projectedX[index] - x;
            const dy = this.projectedY[index] - y;
            const distance = dx * dx + dy * dy;
            if (distance < bestDistance) {
              bestDistance = distance;
              bestIndex = index;
            }
            index = this.pickBucketNext[index];
          }
        }
      }
    }

    if (bestIndex >= 0) return bestIndex;
    for (let index = 0; index < this.projectedX.length; index += 1) {
      const px = this.projectedX[index];
      const py = this.projectedY[index];
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
      const dx = px - x;
      const dy = py - y;
      const distance = dx * dx + dy * dy;
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }
    return bestIndex;
  }
}
