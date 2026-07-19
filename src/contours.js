function finiteRange(range) {
  if ((!Array.isArray(range) && !ArrayBuffer.isView(range)) || range.length !== 2) {
    throw new TypeError("contour range must be a two-item array");
  }
  const minimum = Number(range[0]);
  const maximum = Number(range[1]);
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum)) {
    throw new TypeError("contour range values must be finite");
  }
  if (maximum > minimum) return [minimum, maximum];
  const delta = Math.max(1, Math.abs(minimum) * 0.1);
  return [minimum - delta, maximum + delta];
}

function interpolate(level, x0, y0, v0, x1, y1, v1) {
  const denominator = v1 - v0;
  const ratio = Math.abs(denominator) <= Number.EPSILON
    ? 0.5
    : Math.max(0, Math.min(1, (level - v0) / denominator));
  return [x0 + (x1 - x0) * ratio, y0 + (y1 - y0) * ratio];
}

function appendSegment(target, a, b) {
  target.push(a[0], a[1], b[0], b[1]);
}

function cellSegments(target, level, x0, x1, y0, y1, v0, v1, v2, v3) {
  const mask = (v0 >= level ? 1 : 0)
    | (v1 >= level ? 2 : 0)
    | (v2 >= level ? 4 : 0)
    | (v3 >= level ? 8 : 0);
  if (mask === 0 || mask === 15) return;

  const edge = new Array(4);
  const point = (index) => {
    if (edge[index]) return edge[index];
    if (index === 0) edge[index] = interpolate(level, x0, y0, v0, x1, y0, v1);
    else if (index === 1) edge[index] = interpolate(level, x1, y0, v1, x1, y1, v2);
    else if (index === 2) edge[index] = interpolate(level, x1, y1, v2, x0, y1, v3);
    else edge[index] = interpolate(level, x0, y1, v3, x0, y0, v0);
    return edge[index];
  };

  const pairs = {
    1: [[3, 0]], 2: [[0, 1]], 3: [[3, 1]], 4: [[1, 2]],
    6: [[0, 2]], 7: [[3, 2]], 8: [[2, 3]], 9: [[0, 2]],
    11: [[1, 2]], 12: [[1, 3]], 13: [[0, 1]], 14: [[3, 0]],
  };

  if (mask === 5 || mask === 10) {
    const center = (v0 + v1 + v2 + v3) * 0.25;
    if (mask === 5) {
      const selected = center >= level ? [[0, 1], [2, 3]] : [[3, 0], [1, 2]];
      for (const [a, b] of selected) appendSegment(target, point(a), point(b));
    } else {
      const selected = center >= level ? [[3, 0], [1, 2]] : [[0, 1], [2, 3]];
      for (const [a, b] of selected) appendSegment(target, point(a), point(b));
    }
    return;
  }

  for (const [a, b] of pairs[mask] ?? []) appendSegment(target, point(a), point(b));
}

export function generateContourLevels(range, options = {}) {
  const [minimum, maximum] = finiteRange(range);
  if (options.levels != null) {
    const values = Array.from(options.levels, Number)
      .filter(Number.isFinite)
      .filter((value) => value >= minimum && value <= maximum)
      .sort((a, b) => a - b);
    return Object.freeze(Array.from(new Set(values)));
  }
  const count = Math.max(1, Math.min(100, Math.round(Number(options.count) || 10)));
  const step = (maximum - minimum) / (count + 1);
  const levels = new Array(count);
  for (let index = 0; index < count; index += 1) levels[index] = minimum + step * (index + 1);
  return Object.freeze(levels);
}

export function generateContourSegments(grid, levels) {
  if (!grid || !grid.xs || !grid.ys || !grid.z) throw new TypeError("a normalized regular grid is required");
  const rows = Number(grid.rows);
  const columns = Number(grid.columns);
  if (rows < 2 || columns < 2 || grid.z.length !== rows * columns) {
    throw new RangeError("grid dimensions are invalid");
  }
  const result = [];
  for (const levelValue of levels) {
    const level = Number(levelValue);
    if (!Number.isFinite(level)) continue;
    const segments = [];
    for (let yIndex = 0; yIndex < rows - 1; yIndex += 1) {
      const y0 = grid.ys[yIndex];
      const y1 = grid.ys[yIndex + 1];
      for (let xIndex = 0; xIndex < columns - 1; xIndex += 1) {
        const x0 = grid.xs[xIndex];
        const x1 = grid.xs[xIndex + 1];
        const i0 = yIndex * columns + xIndex;
        const v0 = grid.z[i0];
        const v1 = grid.z[i0 + 1];
        const v2 = grid.z[i0 + columns + 1];
        const v3 = grid.z[i0 + columns];
        if (![v0, v1, v2, v3].every(Number.isFinite)) continue;
        cellSegments(segments, level, x0, x1, y0, y1, v0, v1, v2, v3);
      }
    }
    result.push(Object.freeze({ value: level, segments: new Float32Array(segments) }));
  }
  return Object.freeze(result);
}
