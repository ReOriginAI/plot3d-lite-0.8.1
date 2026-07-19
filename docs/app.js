import uPlot from "./vendor/uPlot.esm.js";
import Plot3D from "./plot3d/Plot3D.js";
import { attachUPlotPanels } from "./plot3d/UPlotPanels.js";

function surface(x, y) {
  return Math.sin(x) * Math.cos(y)
    + 0.18 * Math.sin(2 * x + 0.7 * y)
    + 0.12 * x / Math.PI;
}

const cameraOutput = document.querySelector("#camera");
const cursorOutput = document.querySelector("#cursor");
const viewOutput = document.querySelector("#view");
const liveWorkspace = document.querySelector("#live-workspace");
const staticFallback = document.querySelector("#static-fallback");
const runtimeStatus = document.querySelector("#runtime-status");
let rendererReady = false;

function rangeText(range) {
  return `[${range[0].toFixed(2)}, ${range[1].toFixed(2)}]`;
}

function reportFailure(error) {
  if (rendererReady) return;
  const message = error instanceof Error ? error.message : String(error ?? "Unknown startup error");
  if (runtimeStatus) {
    runtimeStatus.textContent = `Interactive renderer unavailable · ${message}`;
    runtimeStatus.dataset.error = "true";
  }
  if (liveWorkspace) liveWorkspace.hidden = true;
  if (staticFallback) staticFallback.hidden = false;
  document.documentElement.classList.add("plot3d-demo-fallback");
  console.error("plot3d-lite web demo startup failed", error);
}

window.addEventListener("error", (event) => reportFailure(event.error ?? event.message));
window.addEventListener("unhandledrejection", (event) => reportFailure(event.reason));

function boot() {
  if (!liveWorkspace) throw new Error("Missing #live-workspace element");
  if (!document.querySelector("#plot")) throw new Error("Missing #plot element");
  if (!document.querySelector("#panels")) throw new Error("Missing #panels element");

  // The workspace must be measurable while Plot3D and uPlot construct their canvases.
  // Keep the static SVG visible until the first interactive frame is committed.
  liveWorkspace.hidden = false;
  liveWorkspace.setAttribute("aria-busy", "true");

  const plot = new Plot3D({
    function: surface,
    sampling: {
      rows: 101,
      columns: 101,
      xRange: [-Math.PI, Math.PI],
      yRange: [-Math.PI, Math.PI],
    },
    panels: { front: false, right: false, top: false },
    axes: {
      x: { label: "x", unit: "rad", format: "pi" },
      y: { label: "y", unit: "rad", format: "pi" },
      z: { label: "z", format: "auto" },
    },
    colors: { scheme: "viridis", domain: "view" },
    contours: { show: true, main: true, top: false, count: 10 },
    performance: { maxSurfaceCells: 30000 },
    onCamera(camera) {
      if (cameraOutput) cameraOutput.textContent = `Camera — ${camera.yaw}° / ${camera.pitch}° / ${camera.roll}°`;
    },
    onCursor(cursor) {
      if (cursorOutput) cursorOutput.textContent = `Cursor — x ${cursor.x.toFixed(3)}, y ${cursor.y.toFixed(3)}, z ${cursor.z.toFixed(3)}`;
    },
    onView(view) {
      if (viewOutput) viewOutput.textContent = `View — x ${rangeText(view.x)}, y ${rangeText(view.y)}, z ${rangeText(view.z)}`;
    },
  }, document.querySelector("#plot"));

  const observationCount = 180;
  const observationX = new Float32Array(observationCount);
  const observationY = new Float32Array(observationCount);
  const observationZ = new Float32Array(observationCount);
  const confidence = new Float32Array(observationCount);
  let largestResidualIndex = 0;
  let largestResidual = 0;

  for (let index = 0; index < observationCount; index += 1) {
    const x = -Math.PI + 2 * Math.PI * ((index * 73 % 181) / 180);
    const y = -Math.PI + 2 * Math.PI * ((index * 109 % 179) / 178);
    const residual = 0.05 * Math.sin(index * 1.7) + (index % 47 === 0 ? 0.42 : 0);
    observationX[index] = x;
    observationY[index] = y;
    observationZ[index] = surface(x, y) + residual;
    confidence[index] = 0.2 + 0.8 * ((index * 37 % 101) / 100);
    if (Math.abs(residual) > largestResidual) {
      largestResidual = Math.abs(residual);
      largestResidualIndex = index;
    }
  }

  const observations = plot.addLayer({
    id: "observations",
    name: "Irregular observations",
    data: {
      length: observationCount,
      columns: {
        x: observationX,
        y: observationY,
        z: observationZ,
        confidence,
      },
    },
    attributes: { confidence: "confidence" },
    style: {
      colorBy: "residual",
      colorScheme: "coolwarm",
      colorBins: 24,
      sizeBy: "confidence",
      sizeRange: [2.5, 5.5],
      stroke: "#ffffff",
    },
    sliceBehavior: {
      mode: "distance-fade",
      tolerance: Math.PI / 7,
      minOpacity: 0.12,
    },
  }, false);

  plot.addRelation({
    id: "observation-reference",
    source: observations,
    target: "surface",
    fields: {
      residual: "difference",
      relativeResidual: "relative-difference",
    },
    connectors: {
      visible: true,
      opacity: 0.35,
    },
  }, false);
  plot.select({ layerId: observations.id, index: largestResidualIndex });

  const panels = attachUPlotPanels(plot, {
    uPlot,
    maxFaintSlices: 32,
    faintAlpha: 0.17,
    height: 300,
    minHeight: 260,
    disableInternalPanels: true,
  }, document.querySelector("#panels"));

  const camera = plot.getCamera();
  if (cameraOutput) cameraOutput.textContent = `Camera — ${camera.yaw}° / ${camera.pitch}° / ${camera.roll}°`;
  const cursor = plot.getCursor();
  if (cursorOutput) cursorOutput.textContent = `Cursor — x ${cursor.x.toFixed(3)}, y ${cursor.y.toFixed(3)}, z ${cursor.z.toFixed(3)}`;
  const view = plot.getView();
  if (viewOutput) viewOutput.textContent = `View — x ${rangeText(view.x)}, y ${rangeText(view.y)}, z ${rangeText(view.z)}`;

  document.querySelectorAll("button[data-axis]").forEach((button) => {
    button.addEventListener("click", () => {
      plot.stepCamera(button.dataset.axis, Number(button.dataset.direction));
    });
  });

  document.querySelector("#reset")?.addEventListener("click", () => plot.resetView());
  document.querySelector("#colors")?.addEventListener("change", (event) => {
    plot.setColors({ scheme: event.target.value, stops: null });
  });

  // Commit synchronously so the fallback is never removed before canvases draw.
  plot.flush();
  window.__plot3dDemo = { plot, panels, observations };

  const reveal = () => {
    rendererReady = true;
    liveWorkspace.removeAttribute("aria-busy");
    if (runtimeStatus) {
      runtimeStatus.textContent = `Renderer ready · ${observationCount} observations`;
      delete runtimeStatus.dataset.error;
    }
    if (staticFallback) staticFallback.hidden = true;
    document.documentElement.classList.add("plot3d-demo-ready");
  };

  if (typeof requestAnimationFrame === "function") requestAnimationFrame(reveal);
  else reveal();

  window.addEventListener("beforeunload", () => {
    panels.destroy();
    plot.destroy();
  }, { once: true });
}

try {
  boot();
} catch (error) {
  reportFailure(error);
}
