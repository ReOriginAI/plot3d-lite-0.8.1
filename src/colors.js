const PRESET_STOPS = Object.freeze({
  viridis: Object.freeze([
    Object.freeze([0.00, 68, 1, 84]),
    Object.freeze([0.25, 59, 82, 139]),
    Object.freeze([0.50, 33, 145, 140]),
    Object.freeze([0.75, 94, 201, 98]),
    Object.freeze([1.00, 253, 231, 37]),
  ]),
  grayscale: Object.freeze([
    Object.freeze([0.00, 20, 20, 20]),
    Object.freeze([1.00, 245, 245, 245]),
  ]),
  coolwarm: Object.freeze([
    Object.freeze([0.00, 59, 76, 192]),
    Object.freeze([0.50, 235, 235, 235]),
    Object.freeze([1.00, 180, 4, 38]),
  ]),
  plasma: Object.freeze([
    Object.freeze([0.00, 13, 8, 135]),
    Object.freeze([0.25, 126, 3, 168]),
    Object.freeze([0.50, 204, 71, 120]),
    Object.freeze([0.75, 248, 149, 64]),
    Object.freeze([1.00, 240, 249, 33]),
  ]),
});

export const COLOR_SCHEMES = Object.freeze(Object.keys(PRESET_STOPS));

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

function normalizeChannel(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? clamp(Math.round(number), 0, 255) : fallback;
}

function normalizeStop(stop) {
  if ((!Array.isArray(stop) && !ArrayBuffer.isView(stop)) || stop.length < 4) {
    throw new TypeError("color stops must be [position, r, g, b] or [position, r, g, b, a]");
  }
  const position = Number(stop[0]);
  if (!Number.isFinite(position)) throw new TypeError("color stop positions must be finite");
  return [
    clamp(position, 0, 1),
    normalizeChannel(stop[1]),
    normalizeChannel(stop[2]),
    normalizeChannel(stop[3]),
    stop.length >= 5 ? normalizeChannel(stop[4], 255) : 255,
  ];
}

export function normalizeColorOptions(options = {}, previous = null) {
  const base = previous ?? {
    scheme: "viridis",
    reverse: false,
    domain: "view",
    steps: 256,
    nanColor: [0, 0, 0, 0],
    stops: null,
  };
  const scheme = options.scheme ?? base.scheme;
  const suppliedStops = Object.hasOwn(options, "stops")
    ? options.stops
    : (Object.hasOwn(options, "scheme") ? null : base.stops);
  if (!COLOR_SCHEMES.includes(scheme) && suppliedStops == null) {
    throw new RangeError(`Unknown color scheme: ${scheme}`);
  }
  const domain = options.domain ?? base.domain;
  if (domain !== "view" && domain !== "data") {
    throw new RangeError('color domain must be "view" or "data"');
  }
  const steps = clamp(Math.round(Number(options.steps ?? base.steps) || 256), 2, 4096);
  const nanSource = options.nanColor ?? base.nanColor;
  if ((!Array.isArray(nanSource) && !ArrayBuffer.isView(nanSource)) || nanSource.length < 3) {
    throw new TypeError("nanColor must be an RGB or RGBA array");
  }
  const nanColor = [
    normalizeChannel(nanSource[0]),
    normalizeChannel(nanSource[1]),
    normalizeChannel(nanSource[2]),
    nanSource.length >= 4 ? normalizeChannel(nanSource[3], 255) : 255,
  ];
  const stops = suppliedStops == null
    ? null
    : Array.from(suppliedStops, normalizeStop).sort((a, b) => a[0] - b[0]);
  if (stops && stops.length < 2) throw new RangeError("at least two color stops are required");
  return Object.freeze({
    scheme,
    reverse: Boolean(options.reverse ?? base.reverse),
    domain,
    steps,
    nanColor: Object.freeze(nanColor),
    stops: stops ? Object.freeze(stops.map((stop) => Object.freeze(stop))) : null,
  });
}

export function getColorStops(options = {}) {
  const normalized = normalizeColorOptions(options);
  return normalized.stops ?? PRESET_STOPS[normalized.scheme];
}

export function sampleColor(stops, value) {
  const t = clamp(Number(value) || 0, 0, 1);
  let lower = stops[0];
  let upper = stops[stops.length - 1];
  for (let index = 1; index < stops.length; index += 1) {
    if (t <= stops[index][0]) {
      lower = stops[index - 1];
      upper = stops[index];
      break;
    }
  }
  const span = Math.max(Number.EPSILON, upper[0] - lower[0]);
  const ratio = (t - lower[0]) / span;
  const alpha0 = lower.length >= 5 ? lower[4] : 255;
  const alpha1 = upper.length >= 5 ? upper[4] : 255;
  return [
    Math.round(lower[1] + (upper[1] - lower[1]) * ratio),
    Math.round(lower[2] + (upper[2] - lower[2]) * ratio),
    Math.round(lower[3] + (upper[3] - lower[3]) * ratio),
    Math.round(alpha0 + (alpha1 - alpha0) * ratio),
  ];
}

export function createColorLut(options = {}) {
  const normalized = normalizeColorOptions(options);
  const stops = normalized.stops ?? PRESET_STOPS[normalized.scheme];
  const lut = new Uint8ClampedArray(normalized.steps * 4);
  for (let index = 0; index < normalized.steps; index += 1) {
    let t = index / Math.max(1, normalized.steps - 1);
    if (normalized.reverse) t = 1 - t;
    lut.set(sampleColor(stops, t), index * 4);
  }
  return lut;
}

export function colorFromLut(lut, value) {
  const steps = Math.max(1, lut.length >> 2);
  const index = Math.round(clamp(Number(value) || 0, 0, 1) * (steps - 1)) * 4;
  return [lut[index], lut[index + 1], lut[index + 2], lut[index + 3]];
}

export function cssColorFromLut(lut, value) {
  const [red, green, blue, alpha] = colorFromLut(lut, value);
  if (alpha >= 255) return `rgb(${red} ${green} ${blue})`;
  return `rgb(${red} ${green} ${blue} / ${(alpha / 255).toFixed(3)})`;
}
