import Plot3D, { ANGLES_15, ANGLES_45 } from "../src/index.js";

function surface(x, y) {
  return Math.sin(x) * Math.cos(y)
    + 0.18 * Math.sin(2 * x + 0.7 * y)
    + 0.12 * x / Math.PI;
}

const target = document.querySelector("#plot");
const cameraReadout = document.querySelector("#cameraReadout");
const cursorReadout = document.querySelector("#cursorReadout");
const memoryReadout = document.querySelector("#memoryReadout");
const renderReadout = document.querySelector("#renderReadout");
const viewReadout = document.querySelector("#viewReadout");
const selects = {
  yaw: document.querySelector("#yaw"),
  pitch: document.querySelector("#pitch"),
  roll: document.querySelector("#roll"),
};

for (const [axis, select] of Object.entries(selects)) {
  const angles = axis === "roll" ? ANGLES_45 : ANGLES_15;
  for (const angle of angles) {
    const option = document.createElement("option");
    option.value = String(angle);
    option.textContent = angle === 0 ? "0° / 360°" : `${angle}°`;
    select.append(option);
  }
}

function formatNumber(value) {
  return Number.isFinite(value) ? value.toFixed(3) : "non-finite";
}

function formatRange(range) {
  return `[${range[0].toFixed(3)}, ${range[1].toFixed(3)}]`;
}

function updateView(view) {
  viewReadout.textContent = `2D view — x ${formatRange(view.x)}, y ${formatRange(view.y)}, z ${formatRange(view.z)}`;
}

function updateRenderStats() {
  queueMicrotask(() => {
    const stats = plot.getRenderStats();
    renderReadout.textContent = `Commits — ${stats.commits}; roll fast paths — ${stats.rollRotations}; surface cells — ${stats.surfaceCells.toLocaleString()} (${stats.surfaceStrideX}×${stats.surfaceStrideY}); contours — ${stats.contourSegments.toLocaleString()}`;
  });
}

function updateCamera(camera) {
  cameraReadout.textContent = `Camera — yaw ${camera.yaw}°, pitch ${camera.pitch}°, roll ${camera.roll}°`;
  for (const [axis, select] of Object.entries(selects)) select.value = String(camera[axis]);
  updateRenderStats();
}

function updateCursor(cursor) {
  cursorReadout.textContent = `Cursor — x ${formatNumber(cursor.x)}, y ${formatNumber(cursor.y)}, z ${formatNumber(cursor.z)} [${cursor.xIndex}, ${cursor.yIndex}]`;
  updateRenderStats();
}

const plot = new Plot3D({
  function: surface,
  sampling: {
    rows: 41,
    columns: 41,
    xRange: [-Math.PI, Math.PI],
    yRange: [-Math.PI, Math.PI],
  },
  camera: { yaw: 45, pitch: 45, roll: 0 },
  panels: { front: true, right: true, top: true },
  axes: {
    x: { format: "pi", label: "x" },
    y: { format: "pi", label: "y" },
    z: { format: "auto", label: "z" },
    main: { ticks: true, values: "sparse" },
    colorBar: { show: true, label: "z" },
  },
  colors: { scheme: "viridis", domain: "view" },
  contours: { show: true, top: true, main: false, count: 10 },
  performance: { maxSurfaceCells: 50000 },
  interaction: {
    wheelZoom: true,
    shiftDragPan: true,
    doubleClickReset: true,
  },
  onCamera: updateCamera,
  onCursor: updateCursor,
  onView: updateView,
}, target);

updateCamera(plot.getCamera());
updateCursor(plot.getCursor());
updateView(plot.getView());
const memory = plot.getMemoryEstimate();
memoryReadout.textContent = `Scratch memory — ${memory.bytes.toLocaleString()} bytes (${memory.kib.toFixed(2)} KiB)`;
updateRenderStats();

document.querySelectorAll("button[data-axis]").forEach((button) => {
  button.addEventListener("click", () => {
    plot.stepCamera(button.dataset.axis, Number(button.dataset.direction));
    target.focus({ preventScroll: true });
  });
});

for (const [axis, select] of Object.entries(selects)) {
  select.addEventListener("change", () => plot.setCamera({ [axis]: Number(select.value) }));
}

for (const name of ["front", "right", "top"]) {
  document.querySelector(`#${name}`).addEventListener("change", (event) => {
    plot.setPanels({ [name]: event.target.checked });
  });
}


document.querySelector("#colorBar").addEventListener("change", (event) => {
  plot.setAxes({ colorBar: { show: event.target.checked } });
  updateRenderStats();
});


document.querySelector("#resetView").addEventListener("click", () => {
  plot.resetView();
  target.focus({ preventScroll: true });
});


document.querySelector("#colorScheme").addEventListener("change", (event) => {
  plot.setColors({ scheme: event.target.value, stops: null });
  updateRenderStats();
});

document.querySelector("#contours").addEventListener("change", (event) => {
  plot.setContours({ show: event.target.checked || document.querySelector("#mainContours").checked, top: event.target.checked });
  updateRenderStats();
});

document.querySelector("#mainContours").addEventListener("change", (event) => {
  plot.setContours({ show: event.target.checked || document.querySelector("#contours").checked, main: event.target.checked });
  updateRenderStats();
});

document.querySelector("#surfaceBudget").addEventListener("change", (event) => {
  plot.setPerformance({ maxSurfaceCells: Number(event.target.value) });
  updateRenderStats();
});

document.querySelector("#exportImage").addEventListener("click", () => {
  const link = document.createElement("a");
  link.href = plot.toDataURL({ layer: "composite" });
  link.download = "plot3d-lite.png";
  link.click();
});
