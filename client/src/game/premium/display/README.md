# Virtual cockpit display

2D canvas instrument cluster for the 12.3" screen behind the wheel, exposed as a `THREE.CanvasTexture`.
It depends only on `three` and `../types`.

```ts
import { VirtualCockpitDisplay } from './display/VirtualCockpitDisplay';

const vc = new VirtualCockpitDisplay({ width: 1600, height: 600, accent: '#e3192c', maxFps: 30 });
screenMaterial.map = vc.texture;  // colorSpace = SRGBColorSpace, anisotropy 8
vc.playStartup();                 // on ignition (~1.6 s sweep, LED cascade, fade-in)
// every frame:
vc.update(telemetry, dt);         // true if it redrew (texture.needsUpdate was set)
vc.setLayout('classic');          // 'performance' (default) | 'classic'
vc.dispose();
```

- `VirtualCockpitOptions`: `width`, `height`, `spec` (`InstrumentSpec`), `accent`, `maxFps`, plus `layout`
  (initial layout) and `odometerKm` (start value; speed is integrated on top).
- `update(t, dt)` takes `Partial<CockpitTelemetry>` and sanitises it in place, with the same rules as
  `sanitizeTelemetry()`. Missing optional fields are shown as dashes or hidden. `driveMode` keeps its
  last value. When `limiter` is absent, it is inferred from rpm > redline.
- Optional `DisplayTelemetryExtras`: `lapDelta` (live delta, s) and `lastLapTime`. Without them, LAST
  and DELTA are captured when `lap` increments (last lap vs. the previous best).
- `ready: Promise<void>` resolves once the bundled Barlow fonts load, and the display then redraws
  itself. Until then it uses Liberation Sans Narrow / Arial Narrow. Any canvas size works: drawing
  happens in a 1600 x 600 design space that is scaled uniformly and letter-boxed.

## Layouts
- **performance**: central 270° rev counter (0 to maxRpm/1000, 100 rpm minor ticks, red zone from
  `redlineRpm`), big gear, digital speed. The ticks light up behind a glowing arc and an accent
  needle. Left panel: g-meter (crosshair, 0.5/1.0/1.5 g rings, dot with fading trail, session peaks)
  and throttle/brake bars. Right panel: lap time, best, last, coloured delta with a bar, lap counter, objective.
- **classic**: speed dial left (0 to maxSpeedKmh), rpm dial right; gear, speed, lap time, delta and objective between them.
- Both layouts have a 15-LED shift strip (green, amber, red). It fills progressively from about 75 % of the
  idle-to-redline band and all LEDs flash at the limiter. Both also share the status line: drive mode with level bars,
  outside/oil/coolant temperatures, clock, fuel segments and odometer.

## Visual language
- Deep blue-black base with a cool central lift, an elliptical vignette, deterministic fine grain and a
  faint line mask, so the background never reads as flat #000.
- Hairline geometry, white and cool-grey Barlow / Barlow Condensed typography with tabular digits (no
  jitter). The accent appears only on the needle, red zone, brake, section ticks and performance mode.
- Bloom-friendly: luminous parts (lit ticks, active arc, needle tip, LEDs, g-dot) are near-white or
  full-brightness accent. Glows are pre-rendered sprites added with `lighter`. The background stays dark.
- Motion: needles, g-dot and pedals use critically damped smoothing. A new gear settles in with a
  short scale, fade and slide (up on upshifts, down on downshifts). Mode changes cross-fade with an
  underline sweep. Shift-up chevrons pulse near the redline and turn accent at the limiter.

## Performance
- The static layers (background, unlit ticks, numerals, panels, labels) and the lit-tick layer are cached
  offscreen per layout, and rebuilt only when fonts load. A redraw blits the base, reveals lit ticks through
  a sector clip, then draws the dynamic parts. There is no `shadowBlur` in the hot path, and strings are cached per value.
- With CPU raster at 1600 x 600 in a 2-vCPU sandbox, a redraw takes about 1.3 ms (performance) and 1.7 ms (classic), measured with `?bench=1`. The texture re-uploads only on redraw (`maxFps`, default 30).

## Test page
`display-test.html` (`src/display-test.ts`) runs a deterministic fake drive. Params: `?layout=classic`,
`?t=<s>` (freeze), `?startup=1`, `?gear=R`, `?bench=1`. Keys: L = layout, S = startup.
`BASE_URL=http://localhost:5180 node scripts/shot-display.mjs [filter]` writes
`artifacts/screenshots/display-*.png`.
