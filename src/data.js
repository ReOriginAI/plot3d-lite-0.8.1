function assertIntegerAtLeast(value, name, minimum) {
  if (!Number.isInteger(value) || value < minimum) {
    throw new RangeError(`${name} must be an integer >= ${minimum}`);
  }
}

function assertRange(range, name) {
  if (!Array.isArray(range) && !ArrayBuffer.isView(range)) {
    throw new TypeError(`${name} must be a two-item array`);
  }
  if (range.length !== 2 || !Number.isFinite(range[0]) || !Number.isFinite(range[1])) {
    throw new TypeError(`${name} must contain two finite numbers`);
  }
  if (range[0] === range[1]) {
    throw new RangeError(`${name} endpoints must differ`);
  }
}

function scanZRange(z, suppliedMin, suppliedMax) {
  let zMin = Number.isFinite(suppliedMin) ? suppliedMin : Infinity;
  let zMax = Number.isFinite(suppliedMax) ? suppliedMax : -Infinity;
  let finiteCount = 0;

  for (let index = 0; index < z.length; index += 1) {
    const value = z[index];
    if (!Number.isFinite(value)) continue;
    finiteCount += 1;
    if (!Number.isFinite(suppliedMin) && value < zMin) zMin = value;
    if (!Number.isFinite(suppliedMax) && value > zMax) zMax = value;
  }

  if (!Number.isFinite(zMin)) zMin = 0;
  if (!Number.isFinite(zMax)) zMax = 0;

  zMin = Math.min(zMin, 0);
  zMax = Math.max(zMax, 0);

  return {
    zMin,
    zMax,
    finiteCount,
    nonFiniteCount: z.length - finiteCount,
  };
}

export function normalizeGrid({
  xs,
  ys,
  z,
  connectRows = false,
  rows = ys?.length,
  columns = xs?.length,
  zMin,
  zMax,
} = {}) {
  assertIntegerAtLeast(rows, "rows", 2);
  assertIntegerAtLeast(columns, "columns", 2);

  if (!xs || typeof xs.length !== "number" || xs.length !== columns) {
    throw new RangeError(`xs length must equal columns (${columns})`);
  }
  if (!ys || typeof ys.length !== "number" || ys.length !== rows) {
    throw new RangeError(`ys length must equal rows (${rows})`);
  }
  if (!z || typeof z.length !== "number" || z.length !== rows * columns) {
    throw new RangeError(`z length must equal rows * columns (${rows * columns})`);
  }

  for (let i = 0; i < xs.length; i += 1) {
    if (!Number.isFinite(xs[i])) throw new TypeError("xs must contain only finite values");
    if (i > 0 && xs[i] <= xs[i - 1]) throw new RangeError("xs must be strictly increasing");
  }
  for (let i = 0; i < ys.length; i += 1) {
    if (!Number.isFinite(ys[i])) throw new TypeError("ys must contain only finite values");
    if (i > 0 && ys[i] <= ys[i - 1]) throw new RangeError("ys must be strictly increasing");
  }

  const values = scanZRange(z, zMin, zMax);

  return {
    xs,
    ys,
    z,
    rows,
    columns,
    connectRows,
    zMin: values.zMin,
    zMax: values.zMax,
    xMin: xs[0],
    xMax: xs[columns - 1],
    yMin: ys[0],
    yMax: ys[rows - 1],
    finiteCount: values.finiteCount,
    nonFiniteCount: values.nonFiniteCount,
  };
}

export function sampleFunction(fn, {
  rows = 41,
  columns = 41,
  xRange = [-Math.PI, Math.PI],
  yRange = [-Math.PI, Math.PI],
  ArrayType = Float32Array,
} = {}) {
  if (typeof fn !== "function") throw new TypeError("fn must be a function");
  assertIntegerAtLeast(rows, "rows", 2);
  assertIntegerAtLeast(columns, "columns", 2);
  assertRange(xRange, "xRange");
  assertRange(yRange, "yRange");
  if (typeof ArrayType !== "function") throw new TypeError("ArrayType must be a typed-array constructor");

  const xs = new ArrayType(columns);
  const ys = new ArrayType(rows);
  const z = new ArrayType(rows * columns);
  const xStep = (xRange[1] - xRange[0]) / (columns - 1);
  const yStep = (yRange[1] - yRange[0]) / (rows - 1);

  for (let xIndex = 0; xIndex < columns; xIndex += 1) {
    xs[xIndex] = xRange[0] + xStep * xIndex;
  }
  for (let yIndex = 0; yIndex < rows; yIndex += 1) {
    ys[yIndex] = yRange[0] + yStep * yIndex;
  }

  for (let yIndex = 0; yIndex < rows; yIndex += 1) {
    const y = ys[yIndex];
    const rowOffset = yIndex * columns;
    for (let xIndex = 0; xIndex < columns; xIndex += 1) {
      z[rowOffset + xIndex] = fn(xs[xIndex], y);
    }
  }

  return normalizeGrid({ xs, ys, z, rows, columns });
}


// Stitch consecutive sampled rows in increasing x order. Each step advances
// one edge, choosing the shorter cross-row diagonal when both are available.
export function triangulateRows({ rows, columns, xs, z }) {
  let previous = [];
  const triangles = [];
  for (let row = 0; row < rows; row += 1) {
    const current = [];
    const offset = row * columns;
    for (let col = 0; col < columns; col += 1) {
      if (Number.isFinite(z[offset + col])) current.push(col);
    }
    if (previous.length && current.length) {
      let a = 0;
      let b = 0;
      while (a + 1 < previous.length || b + 1 < current.length) {
        const lower = offset - columns + previous[a];
        const upper = offset + current[b];
        if (b + 1 === current.length || (a + 1 < previous.length &&
          Math.abs(xs[previous[a + 1]] - xs[current[b]]) <= Math.abs(xs[current[b + 1]] - xs[previous[a]]))) {
          a += 1;
          triangles.push(lower, offset - columns + previous[a], upper);
        } else {
          b += 1;
          triangles.push(lower, offset + current[b], upper);
        }
      }
    }
    previous = current;
  }
  return Uint32Array.from(triangles);
}
