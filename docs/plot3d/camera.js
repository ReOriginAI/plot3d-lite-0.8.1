export const ANGLES_15 = Object.freeze(Array.from({ length: 24 }, (_, i) => i * 15));
export const ANGLES_45 = Object.freeze([
  0, 45, 90, 135, 180, 225, 270, 315,
]);

function snapAngle(value, increment) {
  if (!Number.isFinite(value)) return 0;
  return ((Math.round(value / increment) * increment) % 360 + 360) % 360;
}

export function normalizeAngle15(value) {
  return snapAngle(value, 15);
}

export function normalizeAngle45(value) {
  return snapAngle(value, 45);
}

export function stepAngle15(value, direction = 1) {
  return normalizeAngle15(normalizeAngle15(value) + Math.sign(direction || 1) * 15);
}

export function stepAngle45(value, direction = 1) {
  return normalizeAngle45(normalizeAngle45(value) + Math.sign(direction || 1) * 45);
}

export function createCameraBasis(yawDeg, pitchDeg, rollDeg) {
  const yaw = normalizeAngle15(yawDeg) * Math.PI / 180;
  const pitch = normalizeAngle15(pitchDeg) * Math.PI / 180;
  const roll = normalizeAngle45(rollDeg) * Math.PI / 180;

  const sy = Math.sin(yaw);
  const cy = Math.cos(yaw);
  const sp = Math.sin(pitch);
  const cp = Math.cos(pitch);
  const sr = Math.sin(roll);
  const cr = Math.cos(roll);

  const forward = new Float64Array([
    cp * cy,
    cp * sy,
    sp,
  ]);

  const right0 = new Float64Array([
    -sy,
    cy,
    0,
  ]);

  const up0 = new Float64Array([
    -sp * cy,
    -sp * sy,
    cp,
  ]);

  const right = new Float64Array([
    right0[0] * cr + up0[0] * sr,
    right0[1] * cr + up0[1] * sr,
    right0[2] * cr + up0[2] * sr,
  ]);

  const up = new Float64Array([
    -right0[0] * sr + up0[0] * cr,
    -right0[1] * sr + up0[1] * cr,
    -right0[2] * sr + up0[2] * cr,
  ]);

  return { right, up, forward };
}

export function projectWithBasis(
  x,
  y,
  z,
  basis,
  out = new Float64Array(3),
) {
  out[0] =
    x * basis.right[0] +
    y * basis.right[1] +
    z * basis.right[2];

  out[1] = -(
    x * basis.up[0] +
    y * basis.up[1] +
    z * basis.up[2]
  );

  out[2] =
    x * basis.forward[0] +
    y * basis.forward[1] +
    z * basis.forward[2];

  return out;
}
