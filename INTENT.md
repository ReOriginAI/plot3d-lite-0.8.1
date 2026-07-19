# Design intent

Create a small JavaScript library for drawing and exploring a regular reference surface with Canvas 2D, plus compact irregular datasets that can be compared with that surface. Favor the qualities that make uPlot attractive for 2D work: fast startup, modest memory use, typed-array data, little retained state, and no general scene graph.

The primary reference object is `z = f(x, y)`. Domain-neutral point layers represent sampled graphs, measurements, observations, point clouds, or validation data without assigning application-specific meaning.

Use discrete 45-degree yaw, pitch, and roll rather than free drag rotation. Provide optional CAD-like front x-z, right y-z, and top x-y inspectors.

The front and right projections show the complete family of reference slices faintly, with the selected slice strongly overlaid. Point layers project into every view through overlay hooks rather than separate uPlot series.

Use a static base canvas and transparent interaction overlay. Cursor movement, point selection, and layer styling must not repaint or reproject the complete surface unnecessarily.

Only the active camera projection is retained. A point layer may retain one compact axonometric screen projection within a configurable point budget; front, right, and top positions are mapped directly from source columns.

Included: regular sampled surfaces, irregular point layers, typed arrays, lazy surface relations, derived numeric fields, Canvas 2D, linked cursor, persistent selection, cross-sections, origin-centered axes, discrete views, and dependency-free core ES modules.

Excluded: WebGL, continuous drag rotation, general scene graphs, lighting, materials, arbitrary meshes, animation timelines, and retained projections for every camera state.
