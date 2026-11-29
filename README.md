# plot3d-lite

`plot3d-lite` is a dependency-free ES-module library for drawing and interactively inspecting regular mathematical surfaces with Canvas 2D. It retains one active projected camera view, uses typed arrays for hot data, and provides optional linked front, right, and top projections.

The library centers on regular `z = f(x, y)` surfaces, discrete camera steps, linked scientific views, and compact irregular point layers. It uses no WebGL, general scene graph, build step, or mandatory runtime dependency.

## Run the demo

From the project directory:

```bash
python3 -m http.server 8000
```

Open `http://localhost:8000/demo/` for the dependency-free renderer.

Open `http://localhost:8000/demo/uplot.html` for the optional **Option B** integration and the version 0.8 data-layer example. uPlot owns the front/right scientific axes and selected curves, while custom draw hooks render the faint slice families, top raster, irregular observations, residual connectors, and selected point. The demo vendors uPlot 1.6.32 as a local ES module. The adapter stylesheet includes the structural uPlot layout rules needed by the canvases and overlays. One snapped linked crosshair is shared across all three uPlot panels; native raw-pointer cursor graphics remain disabled to prevent flicker.


## Basic use

Import the stylesheet and module, provide a target element with a useful height, and construct a plot:

```html
<link rel="stylesheet" href="./src/style.css">
<div id="plot" style="height: 560px"></div>
<script type="module">
  import Plot3D from "./src/index.js";

  const plot = new Plot3D({
    function: (x, y) => Math.sin(x) * Math.cos(y),
    sampling: {
      rows: 41,
      columns: 41,
      xRange: [-Math.PI, Math.PI],
      yRange: [-Math.PI, Math.PI],
    },
  }, document.querySelector("#plot"));
</script>
```

The target becomes the focusable plot root and receives two stacked canvases: an opaque static base and a transparent interaction overlay.

## Function sampling

Use `sampleFunction(fn, options)` directly, or pass `function` and `sampling` to the constructor.

```js
import { sampleFunction } from "./src/index.js";

const grid = sampleFunction(
  (x, y) => x * x - y * y,
  {
    rows: 81,
    columns: 81,
    xRange: [-2, 2],
    yRange: [-2, 2],
    ArrayType: Float32Array,
  },
);
```

`rows` and `columns` must each be at least 2. The range endpoints must be finite and distinct. `Float32Array` is the default storage type.

## Supplied regular-grid data

Pass an initial grid as `new Plot3D({ data: grid }, target)` to draw it directly. A supplied grid takes precedence over `function` and `sampling`. Call `setData()` to replace it using increasing x and y coordinate arrays and row-major z values:

```js
plot.setData({
  xs: new Float32Array([-1, 0, 1]),
  ys: new Float32Array([-1, 0, 1]),
  z: new Float32Array([
     0,  1,  0,
    -1,  0, -1,
     0,  1,  0,
  ]),
  rows: 3,
  columns: 3,
});
```

For observations with different x samples in each y row, pass `data: { xs, ys, z, connectRows: true }`. Use the sorted union of x values and put `NaN` in unobserved slots. The 3D view stitches adjacent rows with triangles through their finite samples, including across missing x slots. An entirely empty row breaks the surface. Use this mode when connections across those gaps are meaningful. Picking, export, contours and linked panels still use the original sparse grid. This mode retains every triangle independently of the regular-grid cell budget.

[CBRS strike × expiry example](demo/strike-expiry.html) uses the 20 supplied marks at four expiries.

The row-major index is:

```js
z[yIndex * columns + xIndex]
```

`normalizeGrid()` validates all dimensions and strictly increasing coordinates. Non-finite z values are ignored when calculating the z range and are omitted from rendering. The final z range always includes zero so origin-centered axes remain available.

## Camera API

Yaw and pitch snap to the nearest 15°. Roll snaps to the nearest 45°. All angles wrap at 360°.

```js
plot.setCamera({ yaw: 90, pitch: 45, roll: 0 });
plot.stepCamera("yaw", 1);
plot.stepCamera("pitch", -1);
plot.stepCamera("roll", 1);
console.log(plot.getCamera());
```

Changing yaw or pitch projects the vertices and sorts rendered blocks by the depths of their cached centroids. A roll-only change projects the new camera angle and reuses the existing depth order. Each discrete camera update writes the raw projection and then the fitted positions into the same two screen-coordinate buffers.

The package also exports:

```js
import {
  ANGLES_15,
  ANGLES_45,
  normalizeAngle15,
  normalizeAngle45,
  stepAngle15,
  stepAngle45,
  createCameraBasis,
  projectWithBasis,
} from "./src/index.js";
```

The camera basis is orthonormal. Projection returns camera-right, negative camera-up, and camera-forward depth components.

### Euler-angle redundancy

At pitch `90°` and `270°`, different yaw and roll combinations can describe the same visible orientation. `plot3d-lite` deliberately preserves the requested discrete yaw, pitch, and roll values instead of attempting to collapse these Euler-angle-equivalent states. This keeps keyboard stepping predictable even when multiple angle triples render identically.

## Keyboard controls

Click or focus the plot, then use:

| Key | Action |
| --- | --- |
| `A` or `,` | yaw −15° |
| `D` or `.` | yaw +15° |
| `W` | pitch +15° |
| `S` | pitch −15° |
| `Q` | roll −45° |
| `E` | roll +45° |

Three WASD presses turn the view by 45°.

## Cursor API

The plot stores one linked cursor containing x, y, z, and grid indices:

```js
plot.setCursor({ xIndex: 12, yIndex: 18 });
plot.setCursor({ x: 0.5, y: -1.25 });
console.log(plot.getCursor());
```

Coordinate input snaps to the nearest sampled grid point. Selecting in one panel updates the main marker, highlighted front and right slices, orthographic markers, and top crosshair.

Dragging the cursor updates only the transparent overlay. The built-in panels restore the point pixels beneath the previous cursor marker or slice. Moving the cursor across a stationary cloud adds no point draws. Front and right panels with cursor-dependent point styles repaint their points when the corresponding slice changes. It does not reproject or repaint the complete surface. Selected front and right paths are retained by slice index, so changing only x reuses the front path and changing only y reuses the right path. Dense selected paths use pixel-column first/min/max/last decimation.

## Panels API

The optional linked panels are:

- front: x-z curves, with all constant-y slices faintly drawn;
- right: y-z curves, with all constant-x slices faintly drawn;
- top: x-y height-intensity map and linked crosshair.

```js
plot.setPanels({ front: true, right: false, top: true });
```

Panel visibility does not change or resample the grid data.

## Optional uPlot fundamental views (Option B)

The core renderer remains dependency-free. For more capable standalone 2D axes and dense selected-slice rendering, attach the optional uPlot adapter and disable the duplicate built-in panels.

Install or otherwise provide uPlot, then import the adapter stylesheet. It contains the essential structural uPlot CSS, so a separate `uPlot.min.css` import is not required:

```js
import uPlot from "uplot";
import Plot3D from "plot3d-lite";
import { attachUPlotPanels } from "plot3d-lite/uplot";
import "plot3d-lite/style.css";
import "plot3d-lite/uplot-panels.css";

const plot = new Plot3D({
  function: surface,
  panels: { front: false, right: false, top: false },
  axes: {
    x: { label: "x", unit: "rad", format: "pi" },
    y: { label: "y", unit: "rad", format: "pi" },
    z: { label: "z", format: "engineering" },
  },
}, document.querySelector("#surface"));

const panels = attachUPlotPanels(plot, {
  uPlot,
  maxFaintSlices: 36,
  faintAlpha: 0.18,
  height: 280,
  minHeight: 240,
}, document.querySelector("#fundamental-views"));
```

Generated panel targets receive an explicit height and a dedicated chart mount before uPlot is constructed, then are remeasured after layout and through `ResizeObserver`. This prevents charts from being initialized from a zero-height, `min-height`-only, hidden, or not-yet-laid-out container. Override `height` for taller scientific panels.

The adapter implements Option B:

- the selected front slice is one normal uPlot series;
- the selected right slice is one normal uPlot series;
- all faint constant-y curves are one custom cached `Path2D` hook;
- all faint constant-x curves are one custom cached `Path2D` hook;
- the top view uses uPlot for x/y scales, axes, cursor, drag zoom, and sizing, with a custom cached heat-map raster underlay;
- cursor indices and x/y/z view ranges remain authoritative in `Plot3D`;
- changing only x rebuilds the selected right column but reuses the selected front row;
- changing only y rebuilds the selected front row but reuses the selected right column.

Wheel zoom and double-click reset are linked across every panel that shares the affected axis. Standard uPlot drag selection also updates the shared ranges.

The adapter accepts either one container, where it creates three responsive panel targets, or explicit targets:

```js
const panels = attachUPlotPanels(plot, {
  uPlot,
  targets: {
    front: document.querySelector("#front"),
    right: document.querySelector("#right"),
    top: document.querySelector("#top"),
  },
});
```

By default, attaching the adapter stores and disables the internal panel configuration. `panels.destroy()` destroys all uPlot instances and restores the prior internal panel visibility. Pass `disableInternalPanels: false` or `restoreInternalPanels: false` to change that behavior.

The adapter is exported from `plot3d-lite/uplot` and expects the caller-supplied `uPlot` constructor; importing the core package never imports or bundles uPlot. The package declares uPlot as an optional peer dependency.

## Generic data layers and surface relations

Version 0.8 adds domain-neutral point datasets that can be compared with the regular reference surface. The renderer does not assign financial, physical, medical, or statistical meaning to the points. It only understands coordinates, attributes, derived fields, selection, and relationships.

### Point layers

Use object records for convenience:

```js
const observations = plot.addLayer({
  id: "observations",
  type: "points",
  data: records,
  mapping: {
    id: "sampleId",
    x: "inputA",
    y: "inputB",
    z: "observedValue",
  },
  attributes: {
    confidence: "confidence",
    group: { field: "group", type: "array" },
  },
});
```

For large datasets, use columnar typed arrays. Matching `Float32Array` columns are adopted without copying by default:

```js
const observations = plot.addLayer({
  id: "observations",
  data: {
    length: count,
    columns: {
      x: xValues,
      y: yValues,
      z: measuredValues,
      weight: weights,
    },
  },
  attributes: {
    weight: "weight",
  },
});
```

Coordinates use `Float32Array` by default. Pass `precision: "float64"` when the application needs additional numeric precision. Pass `copy: true` to isolate the layer from caller-owned columns; otherwise a matching typed array is retained by reference.

After conversion, layers retain the mapped columns. To keep the original input accessible through `layer.data`, set `retainSource: true` on the layer. The default value of `layer.data` is `null`.

Point layers project automatically into every view:

- axonometric: `(x, y, z)`;
- front: `(x, z)`;
- right: `(y, z)`;
- top: `(x, y)`.

The uPlot adapter renders these points through one custom draw hook per panel. Point layers never become hundreds or thousands of normal uPlot series.

### Surface relations and lazy derived fields

Relate an irregular point dataset to the reference surface:

```js
const comparison = plot.addRelation({
  id: "observation-reference",
  source: observations,
  target: "surface",
  method: "bilinear",
  fields: {
    residual: "difference",
    absoluteResidual: "absolute-difference",
    relativeResidual: "relative-difference",
    ratio: "ratio",
    expected: "target",
  },
  connectors: {
    visible: true,
    opacity: 0.35,
  },
});
```

Built-in field operators are:

| Operator | Result |
| --- | --- |
| `"target"` | sampled reference-surface z |
| `"difference"` | source z minus target z |
| `"absolute-difference"` | absolute source-target difference |
| `"relative-difference"` | `(source z - target z) / target z` |
| `"ratio"` | `source z / target z` |

A field can also be a low-allocation numeric callback:

```js
fields: {
  score: (sourceZ, targetZ, index, layer) =>
    (sourceZ - targetZ) / layer.attributes.uncertainty[index],
}
```

Target samples and derived columns are lazy. Creating a relation allocates no point-sized arrays. Accessing or styling by the first derived field allocates one target column and one result column. They are released and rebuilt when the source points or reference grid changes.

```js
const residuals = observations.getColumn("residual");
const residualRange = observations.getFieldRange("residual");
```

### Visual encodings

Numeric point fields can drive color and size without modifying the source coordinates:

```js
observations.setStyle({
  colorBy: "residual",
  colorScheme: "coolwarm",
  colorBins: 24,
  sizeBy: "confidence",
  sizeRange: [2.5, 6],
  opacity: 0.9,
});
```

A single-color, single-size layer is drawn as one batched Canvas path. Field-driven styles use direct column reads and a small quantized color lookup table. No per-point style objects are created.

Front and right panels can control how points away from the active slice are displayed:

```js
observations.setSliceBehavior({
  mode: "distance-fade",
  tolerance: 0.25,
  minOpacity: 0.1,
});
```

Supported modes are `"all"`, `"nearest"`, `"within-tolerance"`, `"distance-fade"`, `"selected-only"`, and `"hidden"`.

### Selection

Selection is persistent dataset state and remains separate from the transient linked cursor:

```js
plot.select({ layerId: "observations", index: 42 });
plot.select({ layerId: "observations", itemId: "sample-42" });
console.log(plot.getSelection());

plot.focusSelection({
  updateCursor: true,
  centerView: false,
});

plot.clearSelection();
```

Clicking a visible point in the axonometric view selects it and moves the linked cursor to its x/y coordinate. Point picking runs only on pointer-down, not on every drag frame. Set `interaction.pointSelection: false` to disable it or adjust `interaction.pointPickRadius`.

### Filtering and lifecycle

```js
observations.setFilter((point) => point.z > 0);
observations.clearFilter();
observations.setVisible(false);
observations.setData(newColumnarData);

plot.getLayer("observations");
plot.getLayers();
plot.removeRelation("observation-reference");
plot.removeLayer("observations");
```

A filter allocates one byte per point only when enabled. IDs are not indexed in a `Map`; `itemId` lookup is linear by default to avoid a potentially large duplicate index. Applications that perform frequent identifier lookups should maintain their own domain-specific index and call `select({ index })`.

### Point-layer memory and projection cache

Only the axonometric screen projection is eligible for caching. Front, right, and top coordinates are mapped directly from source columns during the draw hook. The default cache budget is 100,000 points:

```js
plot.setPerformance({
  maxSurfaceCells: 50000,
  maxCachedPointProjections: 100000,
});
```

A cached axonometric projection costs eight bytes per point: two `Float32Array` values. Layers above the budget project directly during drawing and retain no screen-coordinate arrays. Set `cacheProjection: false` on an individual layer or set `maxCachedPointProjections: 0` globally for minimum retained memory.

`getMemoryEstimate()` reports layer-owned bytes, caller-owned referenced bytes, projection bytes, and lazy relation bytes separately.

## Linked 2D view ranges

The front, right, and top panels share three scientific scale ranges:

- x is shared by the front and top panels;
- y is shared by the right and top panels;
- z is shared by the front, right, and top color scale.

Set explicit ranges at construction or later:

```js
const plot = new Plot3D({
  function: surface,
  view: {
    x: [-Math.PI / 2, Math.PI / 2],
    y: [-Math.PI, Math.PI],
    z: [-0.75, 0.75],
  },
  onView(view) {
    console.log(view.x, view.y, view.z);
  },
}, target);

plot.setView({ x: [-1, 1], z: [-0.5, 0.5] });
plot.zoomView(0.8, { x: 0, z: 0 });
plot.panView({ x: 0.1, y: -0.2 });
plot.resetView(["x", "z"]);
console.log(plot.getView());
```

Ranges are constrained to the sampled data domain. A factor below one zooms in; a factor above one zooms out. Only the named anchors are zoomed, so `zoomView(0.8, { x: 0 })` changes x while preserving y and z.

Default mouse interaction in the 2D panels is:

| Gesture | Action |
| --- | --- |
| Wheel | zoom the two axes used by that panel around the pointer |
| Shift-drag | pan the two linked axes |
| Double-click | reset the axes used by that panel |
| Plain drag | move the linked cursor |

Interaction can be configured:

```js
interaction: {
  wheelZoom: true,
  shiftDragPan: true,
  doubleClickReset: true,
  zoomRate: 0.0015,
}
```

Changing a view range invalidates only the affected 2D panels. It does not reproject the axonometric surface. The top raster is cropped for x/y navigation and rebuilt only when data or the z color range changes.

## Missing values

Non-finite z values create gaps in front/right curves, omitted cells in the main surface, and transparent holes in the top raster. Cursor requests that land on a missing sample snap to the nearest finite grid point when one exists.

```js
console.log(plot.getDataStats());
// { rows, columns, vertices, cells, finiteValues, nonFiniteValues }
```


## Color scales

The main surface, top raster, and z color bar share one configurable lookup table. Built-in schemes are `"viridis"`, `"plasma"`, `"coolwarm"`, and `"grayscale"`. The domain can follow the current z view or remain fixed to the complete data range.

```js
const plot = new Plot3D({
  function: surface,
  colors: {
    scheme: "coolwarm",
    domain: "data",
    reverse: false,
    steps: 256,
    nanColor: [0, 0, 0, 0],
  },
}, target);

plot.setColors({ scheme: "plasma" });
console.log(plot.getColors());
```

Custom stops use normalized positions and RGB or RGBA channels:

```js
plot.setColors({
  stops: [
    [0, 20, 30, 80],
    [0.5, 245, 245, 245],
    [1, 150, 20, 30],
  ],
});
```

The package exports `COLOR_SCHEMES`, `normalizeColorOptions()`, `createColorLut()`, `sampleColor()`, `colorFromLut()`, and `cssColorFromLut()`.

## Contour overlays

Optional marching-squares contours can be drawn over the top raster and, when requested, as a projected wire overlay on the axonometric surface. Cells containing non-finite values are skipped, so contour lines do not bridge missing-data holes.

```js
const plot = new Plot3D({
  function: surface,
  contours: {
    show: true,
    top: true,
    main: false,
    count: 12,
    domain: "data",
    lineWidth: 1,
    alpha: 0.7,
  },
}, target);

plot.setContours({ levels: [-1, -0.5, 0, 0.5, 1] });
console.log(plot.getContours());
console.log(plot.getContourLevels());
```

Automatic levels are evenly spaced inside the selected z domain. Explicit levels are sorted, deduplicated, and clipped to that domain. The standalone `generateContourLevels()` and `generateContourSegments()` helpers are exported for non-DOM use.

## Large-grid surface budget

The axonometric renderer limits the number of painted quadrilaterals while retaining all sampled vertices for projection, picking, slices, contours, and the top raster. Dense grids are grouped into regular depth-sorted blocks. A block is omitted if any sample inside it is non-finite, which prevents large cells from bridging discontinuity holes.

```js
const plot = new Plot3D({
  function: surface,
  sampling: { rows: 1001, columns: 1001 },
  performance: { maxSurfaceCells: 50000 },
}, target);

plot.setPerformance({ maxSurfaceCells: 20000 });
console.log(plot.getPerformance());
console.log(plot.getRenderStats().surfaceCells);
```

The effective budget is the smaller of `maxSurfaceCells` and one cell per 25 square CSS pixels of usable main-panel area (minimum 100). Resizing the plot updates the budget. Sub-pixel slivers omit the mesh stroke, while edge-on cells still draw a line. For grids below the effective budget, the stride remains `1 × 1` and every source cell is rendered. `getRenderStats()` reports `surfaceCells`, `surfaceStrideX`, and `surfaceStrideY`.

## Data and image export

Export row-major samples as CSV or combine the base and interaction canvases into an image data URL:

```js
const csv = plot.toCSV();
const finiteOnly = plot.toCSV({ includeNonFinite: false });
const png = plot.toDataURL({ layer: "composite", type: "image/png" });
const baseOnly = plot.toDataURL({ layer: "base" });
```

Image layers are `"base"`, `"overlay"`, and `"composite"`. Export uses the canvas backing resolution, including the capped device-pixel ratio.

## Other methods

```js
plot.setFunction(fn, sampling);
plot.setData(grid);
plot.setSize({ width: 900, height: 600 });
plot.setAxes({ z: { label: "amplitude", unit: "V" } });
plot.setColors({ scheme: "plasma", domain: "data" });
plot.setContours({ show: true, top: true, count: 10 });
plot.setPerformance({ maxSurfaceCells: 50000, maxCachedPointProjections: 100000 });
plot.setView({ x: [-1, 1], y: [-2, 2], z: [-0.5, 0.5] });
plot.zoomView(0.8, { x: 0, y: 0 });
plot.panView({ x: 0.1 });
plot.resetView();
plot.batch(() => {
  plot.setPanels({ front: true, right: false, top: true });
  plot.setCamera({ yaw: 135, roll: 45 });
});
plot.flush();
plot.project(x, y, z);
plot.getRenderStats();
plot.getGridData();
plot.getAxes();
plot.addLayer({ id: "samples", type: "points", data, mapping });
plot.addRelation({ id: "comparison", source: "samples", target: "surface", fields });
plot.select({ layerId: "samples", index: 0 });
plot.getLayers();
plot.getRelations();
const unsubscribe = plot.on("cursor", (cursor) => console.log(cursor));
unsubscribe();
plot.toCSV();
plot.toDataURL({ layer: "composite" });
plot.redraw(true);
plot.destroy();
```

`setSize()` applies an explicit pixel size to the root. Without it, `ResizeObserver` tracks the target element. Device pixel ratio is capped at 2.

Most setters queue one microtask commit. Multiple synchronous setter calls therefore collapse into one render automatically. `batch(callback)` explicitly groups a larger update, while `flush()` forces pending work to render synchronously. `project(x, y, z)` calls `flush()` before returning screen-space `x`, screen-space `y`, and camera `depth`, so its result always matches the current camera and layout.

`on(eventName, listener)` subscribes to `"data"`, `"camera"`, `"cursor"`, `"view"`, `"axes"`, `"colors"`, `"panels"`, `"layer"`, `"relation"`, `"selection"`, or `"destroy"`. It returns an unsubscribe function. `getGridData()` exposes zero-copy typed-array references by default for adapters; pass `{ copy: true }` when isolation is required.

`destroy()` disconnects observation, notifies `"destroy"` listeners, removes listeners and canvases, and releases the plot root class.

## Memory model

Only the current projection and adaptive rendered-cell order are retained. Visiting additional camera states does not allocate cached projections.

Scratch typed arrays include:

- two `Float32Array` buffers holding the current screen x and y (eight bytes per vertex);
- adaptive rendered-cell depth and average z values;
- painter-order indices and block mean x/y coordinates;
- screen-space picking bucket links, allocated on the first surface pick and rebuilt on demand after camera or layout changes;
- mapped x/y panel coordinates.

```js
const estimate = plot.getMemoryEstimate();
console.log(estimate.bytes, estimate.kib, estimate.arrays);
```

Grid replacements with the same vertex count reuse the projection buffers. Matching rendered block counts reuse cell buffers. The point overlay saves a small marker-sized bitmap in the main view and the clipped plot interior in each enabled side panel with points. `getMemoryEstimate().pointPatchPixelBytes` reports their estimated RGBA pixel storage separately from the typed-array total.

The total counts retained core scratch arrays, layer-owned arrays, projection caches, and materialized relation arrays. Layer references to caller-owned typed arrays are reported separately but are not added to the owned total. Source surface-grid arrays, JavaScript object overhead, and browser-managed canvas pixel memory remain excluded.

For `V` vertices, `F` source cells, and `R` rendered surface cells:

- yaw/pitch change: `O(V)` projection and adaptive depth work, ordering, then `O(R)` main-panel drawing; the 2D base panels are not repainted;
- roll change: `O(V)` projection and viewport fitting, and `O(R)` main-panel drawing while reusing depth and cell order;
- cursor movement: overlay-only, with at most one pointer update per animation frame;
- selected-slice path rebuild: `O(columns)` only when y changes and `O(rows)` only when x changes;
- main-view picking: expected local `O(k)` lookup through screen buckets, with an `O(V)` fallback only when nearby buckets are empty.

## CSS variables

Override these variables on the plot root:

```css
#plot {
  --plot3d-panel: #fff;
  --plot3d-text: #17202a;
  --plot3d-muted: #718096;
  --plot3d-border: #cbd5e0;
  --plot3d-accent: #2563eb;
  --plot3d-first-slice: #db2777;
  --plot3d-second-slice: #059669;
}
```

## Tests and benchmark

```bash
npm test
npm run check
npm run bench
```

With the local HTTP server running, open `/bench/canvas.html` to measure module loading, construction, discrete camera turns, same-size grid updates, and cursor movement with 25,000 points across all four Canvas views.

The tests use the built-in `node:test` and `node:assert/strict` modules. The Node benchmark times standalone projection and rotation arithmetic, generates contours, and compares 250,000 zero-copy observations with the surface without requiring a browser DOM.

## Scientific axes and optimized 2D panels

Version 0.7 retains the adaptive dependency-free axes in the built-in front, right, and top views, while also offering the optional uPlot adapter described above. Tick increments use scientific-friendly `1`, `2`, `2.5`, and `5` multiples of powers of ten. Tick labels can use automatic decimal/scientific formatting, engineering notation, multiples of π, or a caller-supplied formatter.

```js
const plot = new Plot3D({
  function: (x, y) => Math.sin(x) * Math.cos(y),
  axes: {
    x: { label: "x", unit: "rad", format: "pi", minSpace: 52 },
    y: { label: "y", unit: "rad", format: "pi", minSpace: 52 },
    z: { label: "amplitude", unit: "V", format: "engineering" },
    main: { ticks: true, values: "sparse" },
    colorBar: { show: true, label: "z", width: 10 },
  },
}, target);
```

Axis options support:

- `show`: show tick labels and axis title;
- `label` and `unit`;
- `minSpace`: approximate minimum pixels between major ticks;
- `grid`: draw major grid lines in the 2D plot rectangle;
- `zeroLine`: emphasize zero when it is in range;
- `format`: `"auto"`, `"scientific"`, `"engineering"`, `"pi"`, or `(value, increment) => string`.

Axis margins are measured from the formatted labels, so long scientific or engineering values reserve additional space instead of clipping. The top view includes an optional perceptual z color bar whose ticks reuse the z-axis formatter.

Axes can be updated without resampling data:

```js
plot.setAxes({
  z: { label: "pressure", unit: "kPa", format: "engineering" },
  colorBar: { show: true, label: "pressure" },
});
```

The linked 2D views use a uPlot-inspired invalidation and caching model:

- setter calls are combined by a dirty-bit microtask commit scheduler;
- `batch()` combines related data, layout, camera, and axis changes into one commit;
- camera changes repaint only the axonometric region and its overlay marker;
- front and right faint slice families are retained as one path each;
- the active front path changes only with `yIndex`;
- the active right path changes only with `xIndex`;
- dense selected curves preserve first/min/max/last values per pixel column;
- the top intensity map is retained as a perceptual-color raster and blitted with one `drawImage()`;
- the top z color bar uses the same z tick splits and formatter as the front and right views;
- pointer movement is limited to one pick/update per animation frame;
- axonometric picking uses a screen-space bucket index instead of scanning every vertex in the common case.

Inspect redraw behavior with:

```js
console.log(plot.getRenderStats());
// {
//   commits, batchedCommits, fullRedraws, mainRedraws,
//   overlayRedraws, rollRotations, colorBarDraws,
//   viewChanges, wheelZooms, panFrames, ...
// }
```

The public scale helpers are also exported:

```js
import {
  createLinearTransform,
  formatPiValue,
  formatTickValue,
  generateLinearTicks,
  niceIncrement,
  normalizeScaleRange,
  constrainLinearRange,
  zoomLinearRange,
  panLinearRange,
} from "./src/index.js";
```

## iPhone Safari

Do not open `demo/uplot.html` directly from iPhone Downloads or Files for interactive use. iOS displays downloaded HTML through Quick Look, which does not execute the renderer.

Serve the project over HTTP on the same Wi-Fi:

```bash
python3 -m http.server 8000 --bind 0.0.0.0
```

Then open `http://COMPUTER-LAN-IP:8000/docs/` in Safari, or publish the ready-to-host `docs/` directory over HTTPS. Upload every file in `docs/` together; `index.html` loads the same-origin `app.js`, `styles.css`, and `preview.png` assets. See `MOBILE.md`.


### Linked slice synchronization

Moving the axonometric cursor immediately redraws the selected constant-y front slice and constant-x right slice. Panel titles show the active slice coordinates.


## Hosted demo reliability

The `docs/` deployment uses `app.bundle.js`, a deferred classic script with no runtime imports. The page keeps an inline SVG representation of the surface and linked panels visible until the Canvas and uPlot renderers complete their first frame. If the host blocks JavaScript, visitors still see the plotted data rather than an empty workspace.

