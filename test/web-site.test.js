import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import test from "node:test";

const root = new URL("../docs/", import.meta.url);

test("hosted web demo uses one classic bundle and an inline plotted fallback", async () => {
  const html = await readFile(new URL("index.html", root), "utf8");
  const source = await readFile(new URL("app.js", root), "utf8");
  const bundle = await readFile(new URL("app.bundle.js", root), "utf8");
  const css = await readFile(new URL("styles.css", root), "utf8");
  const layerSource = await readFile(new URL("plot3d/layers.js", root), "utf8");
  const plotSource = await readFile(new URL("plot3d/Plot3D.js", root), "utf8");
  const bundleInfo = await stat(new URL("app.bundle.js", root));

  assert.match(html, /<script defer src="\.\/app\.bundle\.js"><\/script>/);
  assert.doesNotMatch(html, /type="module"/);
  assert.match(html, /<link rel="stylesheet" href="\.\/styles\.css">/);
  assert.match(html, /class="plot3d-demo-inline-preview"/);
  assert.match(html, /<svg[^>]+viewBox="0 0 1200 720"/);
  assert.doesNotMatch(html, /<img src="\.\/preview\.png"/);
  assert.match(html, /id="static-fallback"/);
  assert.match(html, /id="live-workspace"[^>]*hidden/);

  assert.match(source, /from "\.\/plot3d\/Plot3D\.js"/);
  assert.match(source, /from "\.\/plot3d\/UPlotPanels\.js"/);
  assert.match(source, /plot\.addLayer\([\s\S]*?\}, false\);/);
  assert.match(source, /plot\.addRelation\([\s\S]*?\}, false\);/);
  assert.match(source, /plot\.flush\(\)/);
  assert.match(source, /requestAnimationFrame\(reveal\)/);
  assert.match(source, /Interactive renderer unavailable/);

  assert.ok(bundleInfo.size > 100_000, "the browser bundle contains the renderer and uPlot");
  assert.doesNotMatch(bundle, /\bimport\s+(?:[\w*{]|\()/);
  assert.doesNotMatch(bundle, /from\s+["']\.\//);
  assert.match(bundle, /Renderer ready/);
  assert.match(bundle, /Irregular observations/);

  assert.match(layerSource, /class PointLayer/);
  assert.match(layerSource, /class LayerRelation/);
  assert.match(plotSource, /_drawPointLayers/);
  assert.match(css, /\.plot3d-uplot-panels/);
  assert.match(css, /\.plot3d-demo-inline-preview/);
  assert.match(css, /plot3d-uplot-linked-cursor--vertical/);
});
