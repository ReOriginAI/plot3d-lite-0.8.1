const NICE_MULTIPLIERS = Object.freeze([1, 2, 2.5, 5, 10]);
const SUPERSCRIPTS = Object.freeze({
  "-": "⁻",
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
});

function finiteRange(minimum, maximum) {
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum)) {
    throw new TypeError("scale bounds must be finite");
  }
  if (maximum > minimum) return [minimum, maximum];
  const center = minimum;
  const delta = Math.max(1, Math.abs(center) * 0.1);
  return [center - delta, center + delta];
}

function normalizeZero(value) {
  return Object.is(value, -0) || Math.abs(value) < Number.EPSILON ? 0 : value;
}

function superscriptInteger(value) {
  return String(value).split("").map((character) => SUPERSCRIPTS[character] ?? character).join("");
}

function decimalPlaces(increment) {
  if (!Number.isFinite(increment) || increment <= 0) return 0;
  for (let places = 0; places <= 12; places += 1) {
    const scaled = increment * 10 ** places;
    if (Math.abs(scaled - Math.round(scaled)) <= Math.max(1, Math.abs(scaled)) * 1e-10) return places;
  }
  return 12;
}

export function niceIncrement(minimum, maximum, targetCount = 6) {
  [minimum, maximum] = finiteRange(minimum, maximum);
  const count = Math.max(1, Math.floor(targetCount));
  const raw = (maximum - minimum) / count;
  const exponent = Math.floor(Math.log10(raw));
  const magnitude = 10 ** exponent;
  const normalized = raw / magnitude;
  const multiplier = NICE_MULTIPLIERS.find((candidate) => normalized <= candidate) ?? 10;
  return multiplier * magnitude;
}

export function formatPiValue(value, increment = Math.PI / 2) {
  value = normalizeZero(value);
  if (value === 0) return "0";

  const ratio = value / Math.PI;
  const tolerance = Math.max(1e-10, Math.abs(increment / Math.PI) * 1e-6);
  const denominators = [1, 2, 3, 4, 6, 8, 12];

  for (const denominator of denominators) {
    const numerator = Math.round(ratio * denominator);
    if (Math.abs(ratio - numerator / denominator) > tolerance) continue;
    const sign = numerator < 0 ? "−" : "";
    const absolute = Math.abs(numerator);
    if (absolute === 0) return "0";
    if (denominator === 1) {
      if (absolute === 1) return `${sign}π`;
      return `${sign}${absolute}π`;
    }
    const numeratorText = absolute === 1 ? "π" : `${absolute}π`;
    return `${sign}${numeratorText}/${denominator}`;
  }

  return formatTickValue(value, increment);
}

export function formatTickValue(value, increment = 1, mode = "auto") {
  value = normalizeZero(value);
  if (!Number.isFinite(value)) return String(value);
  if (value === 0) return "0";
  if (mode === "pi") return formatPiValue(value, increment);

  const absolute = Math.abs(value);
  const useScientific = mode === "scientific"
    || (mode === "auto" && (absolute >= 1e5 || absolute < 1e-4));
  const useEngineering = mode === "engineering";

  if (useScientific || useEngineering) {
    let exponent = Math.floor(Math.log10(absolute));
    if (useEngineering) exponent = Math.floor(exponent / 3) * 3;
    const coefficient = value / 10 ** exponent;
    const coefficientIncrement = increment / 10 ** exponent;
    const places = Math.max(0, Math.min(6, decimalPlaces(Math.abs(coefficientIncrement))));
    const coefficientText = Number(coefficient.toFixed(places)).toString().replace("-", "−");
    return `${coefficientText}×10${superscriptInteger(exponent)}`;
  }

  const places = decimalPlaces(increment);
  return Number(value.toFixed(places)).toString().replace("-", "−");
}

function nicePiIncrement(minimum, maximum, targetCount) {
  const raw = (maximum - minimum) / Math.max(1, targetCount);
  const candidates = [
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
  ];
  return candidates.find((candidate) => candidate >= raw) ?? niceIncrement(minimum, maximum, targetCount);
}

export function generateLinearTicks(minimum, maximum, pixelSpan, options = {}) {
  [minimum, maximum] = finiteRange(minimum, maximum);
  const minSpace = Math.max(12, Number(options.minSpace) || 48);
  const targetCount = Math.max(1, Math.floor(Math.max(1, pixelSpan) / minSpace));
  const increment = options.format === "pi"
    ? nicePiIncrement(minimum, maximum, targetCount)
    : niceIncrement(minimum, maximum, targetCount);
  const epsilon = increment * 1e-9;
  const first = Math.ceil((minimum - epsilon) / increment) * increment;
  const values = [];
  const maximumTicks = 1000;

  for (let index = 0; index < maximumTicks; index += 1) {
    const value = normalizeZero(first + index * increment);
    if (value > maximum + epsilon) break;
    if (value >= minimum - epsilon) values.push(value);
  }

  if (values.length === 0) values.push(normalizeZero((minimum + maximum) / 2));

  const formatter = typeof options.format === "function"
    ? options.format
    : (value) => formatTickValue(value, increment, options.format || "auto");

  return {
    minimum,
    maximum,
    increment,
    values,
    labels: values.map((value) => formatter(value, increment)),
  };
}

export function createLinearTransform(minimum, maximum, pixelMinimum, pixelMaximum) {
  [minimum, maximum] = finiteRange(minimum, maximum);
  const multiplier = (pixelMaximum - pixelMinimum) / (maximum - minimum);
  const offset = pixelMinimum - minimum * multiplier;
  return Object.freeze({
    minimum,
    maximum,
    multiplier,
    offset,
    map(value) {
      return value * multiplier + offset;
    },
    invert(pixel) {
      return (pixel - offset) / multiplier;
    },
  });
}

export function normalizeScaleRange(range, fallback) {
  const source = range ?? fallback;
  if ((!Array.isArray(source) && !ArrayBuffer.isView(source)) || source.length !== 2) {
    throw new TypeError("scale range must be a two-item array");
  }
  const minimum = Number(source[0]);
  const maximum = Number(source[1]);
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum)) {
    throw new TypeError("scale range must contain two finite numbers");
  }
  return finiteRange(Math.min(minimum, maximum), Math.max(minimum, maximum));
}

export function constrainLinearRange(range, limits) {
  let [minimum, maximum] = normalizeScaleRange(range);
  if (!limits) return [minimum, maximum];
  const [limitMinimum, limitMaximum] = normalizeScaleRange(limits);
  const limitSpan = limitMaximum - limitMinimum;
  let span = maximum - minimum;

  if (span >= limitSpan) return [limitMinimum, limitMaximum];
  if (minimum < limitMinimum) {
    maximum += limitMinimum - minimum;
    minimum = limitMinimum;
  }
  if (maximum > limitMaximum) {
    minimum -= maximum - limitMaximum;
    maximum = limitMaximum;
  }
  span = maximum - minimum;
  if (span <= 0) return [limitMinimum, limitMaximum];
  return [minimum, maximum];
}

export function zoomLinearRange(range, anchor, factor, limits) {
  const [minimum, maximum] = normalizeScaleRange(range);
  const safeFactor = Number(factor);
  if (!Number.isFinite(safeFactor) || safeFactor <= 0) {
    throw new RangeError("zoom factor must be a finite number greater than zero");
  }
  const safeAnchor = Number.isFinite(anchor) ? anchor : (minimum + maximum) / 2;
  const zoomed = [
    safeAnchor + (minimum - safeAnchor) * safeFactor,
    safeAnchor + (maximum - safeAnchor) * safeFactor,
  ];
  return constrainLinearRange(zoomed, limits);
}

export function panLinearRange(range, delta, limits) {
  const [minimum, maximum] = normalizeScaleRange(range);
  const safeDelta = Number(delta);
  if (!Number.isFinite(safeDelta)) throw new TypeError("pan delta must be finite");
  return constrainLinearRange([minimum + safeDelta, maximum + safeDelta], limits);
}
