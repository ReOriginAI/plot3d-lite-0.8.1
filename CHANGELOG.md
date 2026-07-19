# Changelog

## 0.8.1

- Replaced the hosted demo's multi-file ES-module startup chain with one deferred classic browser bundle.
- Kept a complete inline SVG plot visible until the interactive canvases have committed their first frame.
- Added startup error handling that preserves the static plot instead of exposing an empty workspace.
- Constructed point layers and their relations as one redraw transaction to avoid an intermediate unresolved derived-field frame.
- Added hosted-bundle regression checks for no imports, no module script requirement, inline fallback visibility, and successful browser-bundle generation.

## 0.8.0

- Added a general `PointLayer` API for irregular sampled graphs and point clouds.
- Added zero-copy columnar typed-array input, object-record mapping, optional attributes, and Float32/Float64 coordinate precision.
- Added `LayerRelation` comparison against the reference surface with bilinear or nearest sampling.
- Added lazy target and derived-field columns for difference, absolute difference, relative difference, ratio, target value, and custom numeric functions.
- Added color-by-field, size-by-field, slice fading, filtering, connector lines, and linked projection into the axonometric, front, right, and top views.
- Added persistent dataset selection, `focusSelection()`, and point picking in the axonometric view.
- Added one-hook point-layer rendering to the optional uPlot panels without creating normal uPlot series.
- Added an adaptive axonometric projection cache capped by `maxCachedPointProjections`; front/right/top positions remain zero-cache mappings.
- Expanded memory reporting with layer-owned, caller-referenced, projection-cache, and lazy-relation byte counts.
- Added a 250,000-point benchmark and regression coverage for zero-copy storage, lazy relations, filters, selection, connectors, and uPlot overlay rendering.

## 0.7.7

- Replaced competing native and linked uPlot cursor graphics with one adapter-owned canonical crosshair.
- Kept uPlot pointer tracking and drag/zoom input while disabling its raw pointer lines and points.
- Positioned the linked crosshair from snapped Plot3D data coordinates only, eliminating visible oscillation between raw and snapped positions.
- Added whole-pixel GPU transforms for stable one-pixel cursor lines on mobile displays.
- Added regression coverage for single-cursor ownership and non-interference with uPlot pointer state.

## 0.7.6

- Replaced the monolithic 834 KB hosted HTML page with conventional static assets.
- Moved the renderer to `docs/app.js` so hosts with inline-script restrictions can run it.
- Moved styles to `docs/styles.css`.
- Replaced the base64 fallback image with `docs/preview.png`.
- Kept a visible plot preview until the interactive renderer completes startup.
- Added explicit startup failure reporting while preserving the preview.

## 0.7.5

- Fixed selected front/right uPlot slices so `setData(..., false)` is followed by an explicit redraw.
- Added active constant-coordinate values to the front, right, and top panel headings.
- Added regression coverage for x-only and y-only selected-slice invalidation.

## 0.7.4

- Added a `docs/` deployment directory for direct static hosting and GitHub Pages.
- Documented the iOS Quick Look limitation for downloaded HTML attachments.
- Added iPhone same-Wi-Fi serving instructions in `MOBILE.md`.
- Added safe-area and standalone web-app metadata for hosted mobile Safari.

## 0.7.3

- Replaced module/Blob startup in the standalone mobile page with a classic inline renderer.
- Added a static scientific-plot fallback for document viewers that disable JavaScript.
- Added mobile Safari and JavaScript-disabled rendering checks.

## 0.7.2

- Replaced the default Option B demo entry point with a self-contained HTML document that has no relative runtime imports.
- Embedded uPlot, the Plot3D core, the adapter, and both required stylesheets into `demo/uplot.html`.
- Renamed and rebuilt the generic `section.readouts` area as a namespaced status-card grid.
- Added visible startup and module-load error reporting instead of leaving empty status boxes and a blank panel host.
- Retained the original ES-module demo as `demo/uplot-modular.html` for development-server use.

## 0.7.1

- Bundled the essential uPlot structural CSS into `uplot-panels.css`, so the adapter renders correctly without a separate `uPlot.min.css` import.
- Generated front, right, and top targets now receive an explicit configurable height before uPlot construction.
- Raised the default adapter panel height to 280 px with a 240 px minimum.
- Added dedicated title and chart-mount regions so uPlot titles no longer expand beyond the panel and clip the bottom axis.
- Added deferred layout remeasurement to handle grid layout, hidden-to-visible transitions, and late style application.
- Resize from `ResizeObserver` content rectangles, with a window-resize fallback.
- Added an in-panel diagnostic when uPlot construction throws.
- The bundled Option B demo now runs without loading the vendor stylesheet separately.
- Added regression coverage for undersized initial containers and observer-driven resizing.

## 0.7.0

- Added the optional `plot3d-lite/uplot` Option B adapter.
- Front and right selected slices are normal uPlot series, while faint slice families are custom cached drawing hooks rather than hundreds of uPlot series.
- Added a uPlot-managed top x-y panel with a custom cached scientific raster underlay.
- Linked uPlot scale and cursor changes back to the authoritative Plot3D x/y/z view and grid cursor state.
- Added linked wheel zoom and double-click reset for the uPlot panels.
- Added Plot3D event subscriptions through `on()` / `off()`, plus zero-copy `getGridData()` and `getAxes()` accessors for adapters.
- Added optional uPlot peer metadata, adapter styles, a self-contained vendored integration demo, and automated Option B integration tests.

## 0.6.0

- Added shared configurable color lookup tables for the main surface, top raster, and z color bar.
- Added viridis, plasma, cool-warm, grayscale, reversed, and custom-stop color scales.
- Added marching-squares contour generation with optional top and axonometric overlays.
- Added `setColors()`, `getColors()`, `setContours()`, `getContours()`, and `getContourLevels()`.
- Added adaptive depth-sorted surface-cell budgets for large regular grids.
- Adaptive surface blocks refuse to bridge cells containing non-finite samples.
- Added `setPerformance({ maxSurfaceCells })` and surface LOD statistics.
- Added CSV and composited canvas data-URL export methods.
- Added standalone color and contour helper exports and expanded automated coverage.

## 0.5.0

- Added shared x/y/z view ranges for linked scientific zoom and pan across the front, right, and top panels.
- Added `setView()`, `getView()`, `resetView()`, `zoomView()`, and `panView()`.
- Added wheel zoom, Shift-drag pan, and double-click reset for the 2D panels.
- Added constructor `view`, `interaction`, and `onView` options.
- Added exported range helpers for normalization, constrained zooming, and constrained panning.
- Added finite/non-finite data statistics through `getDataStats()`.
- Cursor selection now snaps to the nearest finite sampled point when the requested grid point is missing.
- Top-view raster cells now use four-corner averages and remain transparent across missing-data holes.
- Top-view drawing crops the retained raster to the current linked x/y view instead of regenerating it during x/y navigation.

## 0.4.0

- Added a dirty-bit microtask commit scheduler and public `batch()` / `flush()` methods.
- Added region-specific base and overlay invalidation.
- Added an in-place roll fast path that rotates retained raw projected coordinates and reuses depth ordering.
- Added adaptive axis margins based on measured tick-label widths.
- Added an optional top-panel z color bar sharing the z tick formatter.
- Replaced the grayscale top raster with a cached perceptual scientific color map and lookup table.
- Extended render statistics and the benchmark with roll-rotation throughput.

## 0.3.0

- Added adaptive scientific axes with shared x/y/z tick generation.
- Added decimal, scientific, engineering, custom, and multiples-of-pi tick formatting.
- Added axis labels, units, grid lines, zero lines, and sparse ticks on the main 3D axes.
- Camera changes now repaint only the axonometric base region; linked 2D base panels remain intact.
- Cached front/right slice-family paths and selected-slice paths.
- Added pixel-column decimation for dense selected curves.
- Replaced top-panel per-cell painting with a cached ImageData raster and one drawImage operation.
- Added frame-coalesced pointer updates and screen-space bucket picking.
- Added retained panel-coordinate arrays and render statistics.

## 0.2.0

- Added discrete yaw, pitch, and roll controls over the complete 0°–315° range.
- Added painter-ordered Canvas 2D surface cells and origin-centered axes.
- Added optional linked front, right, and top inspection panels.
- Added nearest-grid cursor picking with overlay-only redraws.
- Added function sampling and supplied regular-grid data APIs.
- Added typed-array scratch-memory reporting.
- Added a responsive dependency-free demo, Node tests, and a projection benchmark.
