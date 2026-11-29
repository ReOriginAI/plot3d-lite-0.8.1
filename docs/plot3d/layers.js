import { createColorLut, cssColorFromLut } from "./colors.js";

const NUMERIC_TYPES = Object.freeze({
  float32: Float32Array,
  float64: Float64Array,
  int32: Int32Array,
  uint32: Uint32Array,
  int16: Int16Array,
  uint16: Uint16Array,
  int8: Int8Array,
  uint8: Uint8Array,
});

const DEFAULT_POINT_STYLE = Object.freeze({
  visible: true,
  color: "#dc2626",
  stroke: "#ffffff",
  opacity: 0.9,
  radius: 3.5,
  lineWidth: 1.25,
  colorBy: null,
  colorRange: null,
  colorScheme: "coolwarm",
  colorBins: 16,
  sizeBy: null,
  sizeRange: Object.freeze([2.5, 7]),
  selectedRadius: 7,
  selectedStroke: "#111827",
  selectedLineWidth: 2,
});

const DEFAULT_SLICE_BEHAVIOR = Object.freeze({
  mode: "all",
  tolerance: null,
  minOpacity: 0.08,
});

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

function finiteRange(values) {
  let minimum = Infinity;
  let maximum = -Infinity;
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (!Number.isFinite(value)) continue;
    if (value < minimum) minimum = value;
    if (value > maximum) maximum = value;
  }
  return minimum <= maximum ? [minimum, maximum] : [0, 1];
}

function normalizeRange(range, fallback) {
  if (Array.isArray(range) && Number.isFinite(range[0]) && Number.isFinite(range[1]) && range[1] > range[0]) {
    return [range[0], range[1]];
  }
  return [...fallback];
}

function normalizeStyle(style = {}, previous = DEFAULT_POINT_STYLE) {
  const next = { ...previous, ...style };
  next.visible = next.visible !== false;
  next.opacity = clamp(Number(next.opacity ?? 1), 0, 1);
  next.radius = Math.max(0.25, Number(next.radius) || DEFAULT_POINT_STYLE.radius);
  next.lineWidth = Math.max(0, Number(next.lineWidth) || 0);
  next.colorBins = Math.max(2, Math.min(64, Math.round(Number(next.colorBins) || DEFAULT_POINT_STYLE.colorBins)));
  next.sizeRange = normalizeRange(next.sizeRange, DEFAULT_POINT_STYLE.sizeRange);
  next.selectedRadius = Math.max(next.radius, Number(next.selectedRadius) || DEFAULT_POINT_STYLE.selectedRadius);
  next.selectedLineWidth = Math.max(0.5, Number(next.selectedLineWidth) || DEFAULT_POINT_STYLE.selectedLineWidth);
  return Object.freeze(next);
}

function normalizeSliceBehavior(value = {}, previous = DEFAULT_SLICE_BEHAVIOR) {
  const next = typeof value === "string" ? { ...previous, mode: value } : { ...previous, ...value };
  const modes = new Set(["all", "nearest", "within-tolerance", "distance-fade", "selected-only", "hidden"]);
  if (!modes.has(next.mode)) throw new RangeError(`Unknown slice behavior: ${next.mode}`);
  next.tolerance = Number.isFinite(next.tolerance) && next.tolerance > 0 ? Number(next.tolerance) : null;
  next.minOpacity = clamp(Number(next.minOpacity ?? DEFAULT_SLICE_BEHAVIOR.minOpacity), 0, 1);
  return Object.freeze(next);
}

function normalizeDescriptor(value, fallbackField, defaultType = "float32") {
  if (typeof value === "string" || typeof value === "function") {
    return { source: value, type: defaultType };
  }
  if (value && typeof value === "object") {
    return {
      source: value.accessor ?? value.field ?? fallbackField,
      type: value.type ?? defaultType,
      copy: value.copy,
    };
  }
  return { source: fallbackField, type: defaultType };
}

function readValue(source, record, index, records) {
  if (typeof source === "function") return source(record, index, records);
  return record?.[source];
}

function resolveColumn(data, source) {
  if (typeof source === "function") return null;
  const columns = data?.columns ?? data;
  return columns?.[source] ?? null;
}

function arrayByteLength(value) {
  return ArrayBuffer.isView(value) ? value.byteLength : 0;
}

function createColumnFromRecords(records, descriptor) {
  const Type = descriptor.type === "array" ? null : NUMERIC_TYPES[descriptor.type];
  if (!Type && descriptor.type !== "array") throw new RangeError(`Unknown column type: ${descriptor.type}`);
  const column = Type ? new Type(records.length) : new Array(records.length);
  for (let index = 0; index < records.length; index += 1) {
    const value = readValue(descriptor.source, records[index], index, records);
    column[index] = Type ? Number(value) : value;
  }
  return { column, owned: true };
}

function createColumnFromColumns(data, descriptor, length, copyDefault) {
  const source = resolveColumn(data, descriptor.source);
  if (source == null) throw new TypeError(`Missing column: ${String(descriptor.source)}`);
  if (typeof source.length !== "number" || source.length !== length) {
    throw new RangeError(`Column ${String(descriptor.source)} length must be ${length}`);
  }
  if (descriptor.type === "array") {
    if (!copyDefault && descriptor.copy !== true && Array.isArray(source)) return { column: source, owned: false };
    return { column: Array.from(source), owned: true };
  }
  const Type = NUMERIC_TYPES[descriptor.type];
  if (!Type) throw new RangeError(`Unknown column type: ${descriptor.type}`);
  if (!copyDefault && descriptor.copy !== true && source instanceof Type) return { column: source, owned: false };
  return { column: Type.from(source, Number), owned: true };
}

function inferLength(data, mapping) {
  if (Array.isArray(data)) return data.length;
  if (Number.isInteger(data?.length) && data.length >= 0) return data.length;
  for (const name of ["x", "y", "z"]) {
    const descriptor = normalizeDescriptor(mapping?.[name], name);
    const column = resolveColumn(data, descriptor.source);
    if (column && typeof column.length === "number") return column.length;
  }
  throw new TypeError("Point-layer data must be an array of records or a columnar object with length");
}


function uniformStep(values) {
  if (values.length < 2) return null;
  const step = (values[values.length - 1] - values[0]) / (values.length - 1);
  if (!Number.isFinite(step) || step <= 0) return null;
  const tolerance = Math.max(1e-12, Math.abs(step) * 1e-5);
  for (let index = 1; index < values.length - 1; index += 1) {
    if (Math.abs(values[index] - (values[0] + step * index)) > tolerance) return null;
  }
  return step;
}

function lowerInterval(values, target) {
  if (target < values[0] || target > values[values.length - 1]) return -1;
  if (target === values[values.length - 1]) return values.length - 2;
  let low = 0;
  let high = values.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >>> 1;
    if (values[middle] <= target) low = middle;
    else high = middle;
  }
  return low;
}

function nearestIndex(values, target) {
  if (target <= values[0]) return 0;
  const last = values.length - 1;
  if (target >= values[last]) return last;
  const lower = lowerInterval(values, target);
  return Math.abs(values[lower] - target) <= Math.abs(values[lower + 1] - target) ? lower : lower + 1;
}

function builtinField(operator, sourceZ, targetZ) {
  switch (operator) {
    case "target": return targetZ;
    case "difference": return sourceZ - targetZ;
    case "absolute-difference": return Math.abs(sourceZ - targetZ);
    case "relative-difference": return targetZ === 0 ? Number.NaN : (sourceZ - targetZ) / targetZ;
    case "ratio": return targetZ === 0 ? Number.NaN : sourceZ / targetZ;
    default: throw new RangeError(`Unknown relation field operator: ${operator}`);
  }
}

export class PointLayer {
  constructor(plot, specification = {}) {
    if (!plot) throw new TypeError("PointLayer requires a Plot3D instance");
    const id = String(specification.id ?? "").trim();
    if (!id) throw new TypeError("PointLayer id is required");
    this.plot = plot;
    this.id = id;
    this.name = String(specification.name ?? id);
    this.type = "points";
    this.precision = specification.precision === "float64" ? "float64" : "float32";
    this.copy = specification.copy === true;
    this.retainSource = specification.retainSource === true;
    this.mapping = { x: "x", y: "y", z: "z", ...(specification.mapping ?? {}) };
    this.attributeMapping = { ...(specification.attributes ?? {}) };
    this.cacheProjection = specification.cacheProjection !== false;
    this.style = normalizeStyle(specification.style);
    this.sliceBehavior = normalizeSliceBehavior(specification.sliceBehavior);
    this.version = 0;
    this.columns = Object.create(null);
    this.columnOwnership = Object.create(null);
    this.attributes = Object.create(null);
    this.attributeOwnership = Object.create(null);
    this.ids = null;
    this.idsOwned = false;
    this.filterMask = null;
    this._fieldRanges = new Map();
    this._derivedProviders = new Map();
    this._mainProjection = null;
    this.setData(specification.data ?? [], { notify: false });
  }

  setData(data, { notify = true } = {}) {
    const length = inferLength(data, this.mapping);
    const recordMode = Array.isArray(data);
    const coordinateType = this.precision;
    const nextColumns = Object.create(null);
    const nextOwnership = Object.create(null);
    for (const name of ["x", "y", "z"]) {
      const descriptor = normalizeDescriptor(this.mapping[name], name, coordinateType);
      descriptor.type = coordinateType;
      const result = recordMode
        ? createColumnFromRecords(data, descriptor)
        : createColumnFromColumns(data, descriptor, length, this.copy);
      nextColumns[name] = result.column;
      nextOwnership[name] = result.owned;
    }

    const nextAttributes = Object.create(null);
    const nextAttributeOwnership = Object.create(null);
    for (const [name, value] of Object.entries(this.attributeMapping)) {
      const descriptor = normalizeDescriptor(value, name, "float32");
      const result = recordMode
        ? createColumnFromRecords(data, descriptor)
        : createColumnFromColumns(data, descriptor, length, this.copy);
      nextAttributes[name] = result.column;
      nextAttributeOwnership[name] = result.owned;
    }

    let ids = null;
    let idsOwned = false;
    if (this.mapping.id != null) {
      const descriptor = normalizeDescriptor(this.mapping.id, "id", "array");
      const result = recordMode
        ? createColumnFromRecords(data, descriptor)
        : createColumnFromColumns(data, descriptor, length, this.copy);
      ids = result.column;
      idsOwned = result.owned;
    }

    this.data = this.retainSource ? data : null;
    this.length = length;
    this.columns = nextColumns;
    this.columnOwnership = nextOwnership;
    this.attributes = nextAttributes;
    this.attributeOwnership = nextAttributeOwnership;
    this.ids = ids;
    this.idsOwned = idsOwned;
    this.filterMask = null;
    this.version += 1;
    this._fieldRanges.clear();
    this._mainProjection = null;
    for (const provider of new Set(this._derivedProviders.values())) provider.invalidate();
    if (notify) this.plot._notifyLayerChanged(this, "data");
    return this;
  }

  setStyle(style = {}) {
    this.style = normalizeStyle(style, this.style);
    this._colorCssLut = null;
    this.plot._notifyLayerChanged(this, "style");
    return this;
  }

  setVisible(visible) {
    return this.setStyle({ visible: Boolean(visible) });
  }

  get sliceDependsOnCursor() {
    const mode = this.sliceBehavior.mode;
    return mode === "nearest" || mode === "within-tolerance" || mode === "distance-fade";
  }

  setSliceBehavior(behavior) {
    this.sliceBehavior = normalizeSliceBehavior(behavior, this.sliceBehavior);
    this.plot._notifyLayerChanged(this, "slice-behavior");
    return this;
  }

  setFilter(predicate) {
    if (predicate == null) return this.clearFilter();
    if (typeof predicate !== "function") throw new TypeError("filter predicate must be a function");
    const mask = new Uint8Array(this.length);
    const point = { x: 0, y: 0, z: 0, index: 0, layer: this };
    for (let index = 0; index < this.length; index += 1) {
      point.x = this.columns.x[index];
      point.y = this.columns.y[index];
      point.z = this.columns.z[index];
      point.index = index;
      mask[index] = predicate(point, index, this) ? 1 : 0;
    }
    this.filterMask = mask;
    this.plot._notifyLayerChanged(this, "filter");
    return this;
  }

  clearFilter() {
    if (!this.filterMask) return this;
    this.filterMask = null;
    this.plot._notifyLayerChanged(this, "filter");
    return this;
  }

  isIndexVisible(index) {
    return index >= 0 && index < this.length && (!this.filterMask || this.filterMask[index] !== 0);
  }

  getColumn(name) {
    if (this.columns[name]) return this.columns[name];
    if (this.attributes[name]) return this.attributes[name];
    const provider = this._derivedProviders.get(name);
    return provider ? provider.getField(name) : null;
  }

  getFieldRange(name) {
    if (this._fieldRanges.has(name)) return this._fieldRanges.get(name);
    const values = this.getColumn(name);
    if (!values) return null;
    const range = finiteRange(values);
    this._fieldRanges.set(name, range);
    return range;
  }

  getPoint(index, target = {}) {
    if (!Number.isInteger(index) || index < 0 || index >= this.length) return null;
    target.index = index;
    target.id = this.ids ? this.ids[index] : index;
    target.x = this.columns.x[index];
    target.y = this.columns.y[index];
    target.z = this.columns.z[index];
    target.layerId = this.id;
    return target;
  }

  indexOfId(id) {
    if (!this.ids) return Number.isInteger(id) && id >= 0 && id < this.length ? id : -1;
    for (let index = 0; index < this.ids.length; index += 1) {
      if (this.ids[index] === id) return index;
    }
    return -1;
  }

  getColorCssLut() {
    if (this._colorCssLut) return this._colorCssLut;
    const lut = createColorLut({ scheme: this.style.colorScheme, steps: this.style.colorBins });
    this._colorCssLut = Array.from({ length: this.style.colorBins }, (_, index) =>
      cssColorFromLut(lut, index / Math.max(1, this.style.colorBins - 1)));
    return this._colorCssLut;
  }

  registerDerivedField(name, provider) {
    const existing = this._derivedProviders.get(name);
    if (existing && existing !== provider) throw new Error(`Derived field already exists on ${this.id}: ${name}`);
    this._derivedProviders.set(name, provider);
    this._fieldRanges.delete(name);
  }

  unregisterDerivedProvider(provider) {
    for (const [name, value] of [...this._derivedProviders]) {
      if (value === provider) {
        this._derivedProviders.delete(name);
        this._fieldRanges.delete(name);
      }
    }
  }

  getMemoryEstimate() {
    let ownedBytes = 0;
    let referencedBytes = 0;
    const visit = (value, owned) => {
      const bytes = arrayByteLength(value);
      if (owned) ownedBytes += bytes;
      else referencedBytes += bytes;
    };
    for (const name of ["x", "y", "z"]) visit(this.columns[name], this.columnOwnership[name]);
    for (const [name, value] of Object.entries(this.attributes)) visit(value, this.attributeOwnership[name]);
    visit(this.ids, this.idsOwned);
    if (this.filterMask) ownedBytes += this.filterMask.byteLength;
    if (this._mainProjection) ownedBytes += this._mainProjection.x.byteLength + this._mainProjection.y.byteLength;
    return {
      bytes: ownedBytes + referencedBytes,
      ownedBytes,
      referencedBytes,
      count: this.length,
      projectionBytes: this._mainProjection ? this._mainProjection.x.byteLength + this._mainProjection.y.byteLength : 0,
    };
  }

  destroy() {
    for (const provider of new Set(this._derivedProviders.values())) provider.destroy?.();
    this._derivedProviders.clear();
    this._mainProjection = null;
    this.filterMask = null;
    this.data = null;
    this.plot = null;
  }
}

export class LayerRelation {
  constructor(plot, specification = {}) {
    if (!plot) throw new TypeError("LayerRelation requires a Plot3D instance");
    const id = String(specification.id ?? "").trim();
    if (!id) throw new TypeError("LayerRelation id is required");
    const source = typeof specification.source === "string"
      ? plot.getLayer(specification.source)
      : specification.source;
    if (!(source instanceof PointLayer)) throw new TypeError("relation source must be a point layer or layer id");
    const target = specification.target ?? "surface";
    if (target !== "surface" && target !== plot) {
      throw new RangeError('The initial relation target must be "surface"');
    }
    this.plot = plot;
    this.id = id;
    this.source = source;
    this.target = "surface";
    this.method = specification.method === "nearest" ? "nearest" : "bilinear";
    this.precision = specification.precision === "float64" ? "float64" : "float32";
    this.fields = new Map();
    const fields = specification.fields ?? { difference: "difference" };
    for (const [name, descriptor] of Object.entries(fields)) {
      const normalized = typeof descriptor === "string" || typeof descriptor === "function"
        ? descriptor
        : descriptor?.compute ?? descriptor?.op;
      if (typeof normalized !== "string" && typeof normalized !== "function") {
        throw new TypeError(`Invalid relation field descriptor: ${name}`);
      }
      this.fields.set(name, normalized);
      source.registerDerivedField(name, this);
    }
    this.connectors = Object.freeze({
      visible: specification.connectors?.visible === true,
      color: specification.connectors?.color ?? "#64748b",
      opacity: clamp(Number(specification.connectors?.opacity ?? 0.45), 0, 1),
      lineWidth: Math.max(0.25, Number(specification.connectors?.lineWidth) || 1),
    });
    this.version = 0;
    this._sourceVersion = -1;
    this._gridReference = null;
    this._targetValues = null;
    this._fieldCache = new Map();
  }

  invalidate() {
    this._targetValues = null;
    this._fieldCache.clear();
    this._sourceVersion = -1;
    this._gridReference = null;
    this.version += 1;
    for (const name of this.fields.keys()) this.source._fieldRanges.delete(name);
    return this;
  }

  _ensureFresh() {
    if (this._sourceVersion !== this.source.version || this._gridReference !== this.plot.grid) this.invalidate();
    this._sourceVersion = this.source.version;
    this._gridReference = this.plot.grid;
  }

  getTargetValues() {
    this._ensureFresh();
    if (this._targetValues) return this._targetValues;
    const Type = NUMERIC_TYPES[this.precision];
    const values = new Type(this.source.length);
    const { xs, ys, z, columns } = this.plot.grid;
    const sourceX = this.source.columns.x;
    const sourceY = this.source.columns.y;
    const xStep = uniformStep(xs);
    const yStep = uniformStep(ys);
    const xLast = xs.length - 1;
    const yLast = ys.length - 1;
    for (let index = 0; index < values.length; index += 1) {
      const x = sourceX[index];
      const y = sourceY[index];
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        values[index] = Number.NaN;
        continue;
      }
      if (this.method === "nearest") {
        if (x < xs[0] || x > xs[xs.length - 1] || y < ys[0] || y > ys[ys.length - 1]) {
          values[index] = Number.NaN;
          continue;
        }
        values[index] = z[nearestIndex(ys, y) * columns + nearestIndex(xs, x)];
        continue;
      }
      const x0 = xStep == null
        ? lowerInterval(xs, x)
        : (x < xs[0] || x > xs[xLast] ? -1 : Math.min(xLast - 1, Math.floor((x - xs[0]) / xStep)));
      const y0 = yStep == null
        ? lowerInterval(ys, y)
        : (y < ys[0] || y > ys[yLast] ? -1 : Math.min(yLast - 1, Math.floor((y - ys[0]) / yStep)));
      if (x0 < 0 || y0 < 0) {
        values[index] = Number.NaN;
        continue;
      }
      const x1 = x0 + 1;
      const y1 = y0 + 1;
      const z00 = z[y0 * columns + x0];
      const z10 = z[y0 * columns + x1];
      const z01 = z[y1 * columns + x0];
      const z11 = z[y1 * columns + x1];
      if (![z00, z10, z01, z11].every(Number.isFinite)) {
        values[index] = Number.NaN;
        continue;
      }
      const tx = xs[x1] === xs[x0] ? 0 : (x - xs[x0]) / (xs[x1] - xs[x0]);
      const ty = ys[y1] === ys[y0] ? 0 : (y - ys[y0]) / (ys[y1] - ys[y0]);
      const lower = z00 + (z10 - z00) * tx;
      const upper = z01 + (z11 - z01) * tx;
      values[index] = lower + (upper - lower) * ty;
    }
    this._targetValues = values;
    return values;
  }

  getField(name) {
    if (!this.fields.has(name)) return null;
    this._ensureFresh();
    if (this._fieldCache.has(name)) return this._fieldCache.get(name);
    const descriptor = this.fields.get(name);
    const sourceZ = this.source.columns.z;
    const targetZ = this.getTargetValues();
    const Type = NUMERIC_TYPES[this.precision];
    const values = new Type(this.source.length);
    for (let index = 0; index < values.length; index += 1) {
      const observed = sourceZ[index];
      const reference = targetZ[index];
      values[index] = Number.isFinite(observed) && Number.isFinite(reference)
        ? (typeof descriptor === "function"
          ? descriptor(observed, reference, index, this.source)
          : builtinField(descriptor, observed, reference))
        : Number.NaN;
    }
    this._fieldCache.set(name, values);
    return values;
  }

  setConnectors(options = {}) {
    this.connectors = Object.freeze({
      ...this.connectors,
      ...options,
      visible: options.visible ?? this.connectors.visible,
      opacity: clamp(Number(options.opacity ?? this.connectors.opacity), 0, 1),
      lineWidth: Math.max(0.25, Number(options.lineWidth ?? this.connectors.lineWidth) || 1),
    });
    this.plot._notifyRelationChanged(this, "connectors");
    return this;
  }

  getMemoryEstimate() {
    let bytes = this._targetValues?.byteLength ?? 0;
    for (const values of this._fieldCache.values()) bytes += values.byteLength;
    return { bytes, fieldCount: this._fieldCache.size, targetBytes: this._targetValues?.byteLength ?? 0 };
  }

  destroy() {
    this.source?.unregisterDerivedProvider(this);
    this._fieldCache.clear();
    this._targetValues = null;
    this.plot = null;
    this.source = null;
  }
}

export function createPointLayer(plot, specification) {
  return new PointLayer(plot, specification);
}

export function createLayerRelation(plot, specification) {
  return new LayerRelation(plot, specification);
}
