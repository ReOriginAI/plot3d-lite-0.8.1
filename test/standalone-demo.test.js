import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const demoRoot = new URL("../demo/", import.meta.url);

test("served uPlot demo exposes the data-layer example through normal modules", async () => {
  const html = await readFile(new URL("uplot.html", demoRoot), "utf8");
  const js = await readFile(new URL("uplot-demo.js", demoRoot), "utf8");

  assert.match(html, /plot3d-lite 0\.8\.1 — data layers/);
  assert.match(html, /<link rel="stylesheet" href="\.\.\/src\/style\.css">/);
  assert.match(html, /<link rel="stylesheet" href="\.\.\/src\/uplot-panels\.css">/);
  assert.match(html, /<script type="module" src="\.\/uplot-demo\.js"><\/script>/);
  assert.doesNotMatch(html, /section class=["']readouts["']/i);
  assert.match(html, /class="status-grid"/);
  assert.match(js, /plot\.addLayer\(/);
  assert.match(js, /plot\.addRelation\(/);
  assert.match(js, /colorBy:\s*"residual"/);
  assert.match(js, /sizeBy:\s*"confidence"/);
  assert.match(js, /connectors:\s*\{/);
  assert.match(js, /attachUPlotPanels/);
});
