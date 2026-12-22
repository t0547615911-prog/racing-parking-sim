# Racing & Parking Simulator: Critical Project Review

- **Snapshot:** `/workspace/reference/racing-parking-sim-snapshot`, taken 2026-12-22T15:44:56Z.
- **Method:** read-only review of the code, the 23 screenshots in `artifacts/screenshots/`, the docs, and real-world R8 reference data.
- **Not done:** nothing was built or run.
- **Path convention:** all `file:line` references are relative to `client/src/game/` unless another path is given.
- **Caveat on FPS:** the screenshots were rendered with SwiftShader software GL (see `docs/QA_REPORT.md`, "Environment"). Their FPS values (1–38) say nothing about GPU performance. Their draw-call and triangle counts are valid.

---

## 1. Executive summary

1. **Verdict.** Judged against a commercial racing sim (the cockpit cams of Assetto Corsa, GT7 or Forza), this is a cleanly structured **greybox prototype, not a premium product**.
   - Visuals are roughly 15–20% of the way to that bar.
   - The driving model is roughly 25% of the way.
2. **Cockpit.** Every part is `BoxGeometry`, a torus or a cylinder. It uses 6 flat untextured materials, receives no shadows, and has a mirror that reflects an indoor studio. In every screenshot it reads as uniform mid-grey plastic.
3. **Rendering.** It lacks the three things that make WebGL look expensive:
   - an outdoor environment map: `RoomEnvironment` is used on every outdoor level;
   - any post-processing (AO, bloom, grading or AA after composition);
   - authored PBR textures: the only real texture is one 1k asphalt diffuse map.
4. **The "supercar".** It is a 1,200 kg, 122 kW (~164 hp) car capped at ~185 km/h. Its 5-speed "gearbox" is a speed-band animation that never exceeds ~6,800 rpm. The engine sound is two oscillators at 46–180 Hz, whereas a real V10 runs 83–725 Hz.
5. **Camera.** A 70° vertical FOV gives 102° horizontally at 16:9, and the eye sits 1.15 m above the ground in an SUV-tall cabin. Speed and scale read wrong before any art is involved.
6. **Tracks.** They are polylines of flat rectangles with 90° corners. There is nothing an R8 at 300 km/h could exploit.
7. **Strengths worth keeping:**
   - the module contracts (`contracts.ts`);
   - a fixed-step loop with interpolation;
   - deterministic level builders, the dev panel and a 35-test E2E suite;
   - the Rapier raycast vehicle, which can reach a convincing R8 with a drivetrain module, a parameter retune and load-sensitive grip, without a rewrite.
8. **Budget headroom.** Scenes are 11–54k triangles and 53–156 draw calls, so there is 10–20× headroom for detail.
9. **Recommendation.**
   - Freeze 9 of the 10 levels.
   - Ship one R8-inspired car on one spline circuit.
   - Do the work in this order: view framing → cockpit → lighting/post → drivetrain/handling → audio → track.

---

## 2. Ranked findings

Severity reflects impact on the "premium R8 experience". Fixes give concrete targets.

| id | area | severity | evidence | why it looks or feels unprofessional | concrete fix |
|---|---|---|---|---|---|
| F01 | Cockpit construction & materials | critical | `environment/cockpit.ts:92-98` defines 6 materials with no maps. `:117-121`, `:205-240` show every part is a box or beam. Visible in all 23 screenshots, e.g. `level-01-beginner-city-race.png`. | Hard 90° box edges, no bevels, seams, stitching, grain or material contrast. Nothing reads as leather, Alcantara, carbon or aluminium. Dash, door, pillar and console are the same grey. | Author a glTF interior: 80–150k tris, every visible edge bevelled 2–5 mm. Use 6 tiling PBR sets at 1k (albedo + normal + ORM): Nappa (~1 mm grain), Alcantara, 2×2 twill carbon, brushed aluminium, soft-touch plastic, piano black. Add one 2k baked AO/lightmap for the cabin and KTX2 compression. Budget ≤40 draw calls. |
| F02 | Steering wheel | critical | `cockpit.ts:156-183`: a `TorusGeometry(0.19, 0.019)` rim, 3 box spokes, a 28×45×45 mm protruding orange box marker, a cylinder hub and a white disc "logo". Seen in `devtools-physics-debug.png` (x 430–850, y 470–720). | It is the largest object on screen and the least detailed. Its outer diameter is 418 mm at 0.52 m from the eye, so it subtends 44°; a real wheel subtends ~34°. No flat bottom, paddles, buttons, thumb rests or stitching. The marker is a brick sitting on the rim. | Model an 8–15k-tri wheel: outer Ø 365–370 mm, flat bottom (−25 mm), elliptical rim 30×38 mm thickening to 40 mm at the 9/3 thumb rests. Add perforated-leather grip zones and a 20 mm red stitched 12-o'clock band flush with the rim. Add two satellite pods: left has a red START/STOP button and drive-mode; right has a performance-mode rotary and exhaust button. Add ~70 mm aluminium paddles that rotate with the wheel and travel 6 mm on each shift. Place it 0.60 m ahead of the eye, 0.36 m below, with 22° rake. Use no trademark badge. |
| F03 | View framing: FOV, eye height, cabin scale | critical | `engine/CameraRig.ts:33` sets vFOV to 70, which is 102° horizontal at 16:9. `CameraRig.ts:14` places the eye 1.15 m above the ground. `cockpit.ts:207-208` puts the header and headliner +0.30/+0.38 m above the eye, i.e. 1.45–1.53 m above the ground; the R8 roof is 1.24 m. | 102° hFOV on a monitor shrinks the road, flattens depth and kills the sense of speed. The eye height and cabin are SUV proportions, while an R8 driver's eye is ~1.0 m above the ground. | Default vFOV 55° (86° horizontal) with a 40–75° slider. Set eye height to 1.03 m (`EYE_OFFSET.y = 0.26`). Put the headliner at +0.17 to +0.20 m from the eye. Author the cockpit for 55° and check framing at 45/55/70°. |
| F04 | Performance envelope | critical | `engine/Vehicle.ts:32` mass 1200; `:55` maxDriveForce 6400; `:56` enginePower 122 kW; `:57-58` topSpeed 53 m/s with a taper. `tests/unit/vehicle.test.ts:47-73` asserts 0–100 in 4–8 s and a 165–195 km/h top speed. | This is a ~164 hp hatchback: 0–100 in ~6 s against 3.1 s, and a ~185 km/h top speed against 331 km/h. No supercar feel is possible. | Mass 1,700 kg. Power 456 kW, produced by a torque curve × real ratios. Cap traction from tyre load. Drop the artificial taper so top speed is drag-limited at ~331 km/h. Details in §3. |
| F05 | Gearbox & rpm model | critical | `Vehicle.ts:117` `GEAR_TOP_KMH=[32,62,96,136,1000]`. `:365-390` computes rpm as `base + frac·(6400−base) + thr·400`. `types.ts:167` limits Gear to `'R','N','1'..'5'`. | The rev needle animates by speed band, so a V10 that revs to 8,700 can never be shown or heard. 5th gear runs from 136 km/h to top speed. There is no limiter, no shift time and no downshift blip. | 7-speed DCT using overall ratios 13.97/9.29/6.75/5.08/4.00/3.17/2.34. Derive rpm from wheel speed. Idle 1,000, limiter 8,700. 80 ms upshift torque cut, 120 ms downshift with blip, auto and paddle modes. Details in §3.2. |
| F06 | Engine audio | critical | `engine/Audio.ts:47-52`: a sawtooth and a square into a lowpass. `:87` sets `f = 28 + rpm/7000·150` Hz. `:90` sets the cutoff to `400 + 0.25·rpm + 600·thr`. | The fundamental runs 46 to ~180 Hz. A V10's firing frequency is rpm/60×5, i.e. 83 Hz at idle and 725 Hz at 8,700. The result sounds like a buzzing generator. There is no load character, shift, limiter, tyre, wind or cabin acoustics. | Layered engine. Either use licensed loops (on-load/off-load × 8 rpm bands, crossfaded, pitch ±8%), or an additive synth at orders 2.5/5/7.5/10 plus intake noise and a waveshaper. Add a DCT shift "bark", a limiter stutter, and overrun crackle when lifting above 5,000 rpm. Add tyre scrub ∝ slip, wind ∝ v² (bandpassed noise at 300–1,500 Hz) and a cabin convolution IR. |
| F07 | Environment reflections | critical | `environment/buildWorld.ts:183-197`: `RoomEnvironment` PMREM is used for every theme. In `devtools-physics-debug.png` the rear-view mirror is a flat white rectangle. | Every glossy surface reflects a grey indoor studio, not the sky: clearcoat, chrome strip, mirror, parked cars. This is the single biggest material-realism defect. | Use a per-level 2k HDR (e.g. Poly Haven CC0 outdoor) → PMREM, with the sun direction matched to the HDRI. Alternatively build it with `pmrem.fromScene()` from the existing Sky shader at load. Set envMapIntensity 1.0 and hemisphere 0.15–0.3. |
| F08 | Post-processing & AA | high | `engine/Game.ts:125` sets `antialias` only. `Game.ts:602` calls `renderer.render` directly. There is no composer anywhere. | No AO, so crevices and building bases look pasted on. No bloom, so gauges and lamps look flat. No grading or vignette. If a composer is added naively, the default-framebuffer MSAA is lost. | Composer chain: HalfFloat render target (4× MSAA) → GTAO at half resolution (radius 0.5 m) → selective bloom (threshold 1.0 linear, strength 0.35, radius 0.4) → AgX or Neutral tone mapping → SMAA on "medium" → vignette 0.15. Map these to the low/medium/high tiers. |
| F09 | Cockpit lighting & shadows | high | `cockpit.ts:242-245` sets `castShadow` and `receiveShadow` to false on everything. `buildWorld.ts:312` sets hemisphere 0.45–1.05 and the sun 2.2–3.0. | The cabin is lit like open air. There is no roof shadow and no sun patch sweeping the dash in corners. The dash is as bright as the road, so the interior turns mid-grey and loses depth. The player's car also casts no shadow on the road. | Set receiveShadow on cockpit meshes. Add an invisible shadow-only proxy for roof, pillars and body (`colorWrite:false`) so the cabin is shaded and the car's shadow lands on the road. Bake AO. Scale cabin ambient to 0.35–0.5. |
| F10 | Instrument cluster | high | `cockpit.ts:134-146`: a 512×192 canvas on a 0.40×0.15 m plane. `:68-69`: 260 km/h dial and 8,000 rpm dial with red from 6,500. `:261`: redraw at most every 66 ms (~15 Hz). Numbers are illegible in `level-01-beginner-city-race.png`. | The plane spans ~430 px at 1080p today and ~1,100 px at 4K with vFOV 55, so a 512 px canvas is blurry. The font is generic sans, needles step at 15 Hz, and the scales don't match the car. Rays from the eye at slopes −0.30 to −0.37 hit the rim tube, so the rim hides the dial centres. | Use a 12.3"-class panel (0.29×0.11 m) at ≥1440×540, or 2048×768 on high. Redraw on change every frame. Tach 0–9 with redline 8,700 and LED shift lights from 7,800. Place the centre at y −0.20, z −0.82 from the eye so the readouts sit above the rim. Add a "performance" layout: central tach, digital speed, gear, lap delta. |
| F11 | Steering-wheel rotation ratio | high | `Game.ts:518` calls `setSteering(v.steerAngle * 8)`. | 8:1 gives 275° at full lock and ~80° at 100 km/h, so the wheel barely turns and doesn't match any road car. Keyboard steps move the wheel in visible linear ramps. | Hand-wheel angle = roadwheel × 15, i.e. ±492° (2.7 turns lock-to-lock). Add a second-order visual follower (ωn 18 rad/s, ζ 0.8) and a 720°/s limit so digital input looks like hands. |
| F12 | Weight distribution & inertia | high | `Vehicle.ts:36` sets COM `z −0.15` against axles at z −1.35 and +1.30. `Vehicle.ts:37` sets inertia (2300, 2600, 650). | The static balance is 55/45 F/R, which is front-engine hatch behaviour; the R8 is ~41/59. This wrongs turn-in, traction and lift-off behaviour. Yaw inertia is sedan-like for the mass. | `com = (0, −0.32, +0.21)`, which puts the CoG 0.45 m above the ground. Inertia (2250, 2480, 560) at 1,700 kg. See §3.1. |
| F13 | Tyre grip model | high | `Vehicle.ts:49-51`: frictionSlip 1.9 front / 2.0 rear, sideFrictionStiffness 1.0. `:150` sets angularDamping 0.6. | In Rapier's Bullet-derived clamp, frictionSlip ≈ peak µ, so the car pulls ~1.9–2.0 g laterally, about 1.8× a road R8. Grip is binary (glued, then sliding) with no load sensitivity. The 0.6 angular damping bleeds yaw artificially, so rotation feels syrupy. | frictionSlip 1.15 F / 1.25 R. sideFrictionStiffness 0.85. Per-step load sensitivity. Anti-roll impulses. angularDamping 0.05. See §3.4. |
| F14 | Steering at speed; no Ackermann | high | `Vehicle.ts:71-75` and `:244`: the max roadwheel angle is 0.172 rad at 100 km/h and 0.126 at 200. `:288-289` sets the same angle on both front wheels. | One key tap at 200 km/h commands 0.126 rad, which demands ~15 g of lateral acceleration, so the front saturates and snaps. Parallel steer scrubs in parking manoeuvres. | Cap with `δmax(v) = clamp(L·1.1µg/v² + 0.02, 0.035, 0.57)`. steerRate 1.5/s. Add 60% Ackermann. See §3.5. |
| F15 | Fixed-step catch-up | high | `Game.ts:29-32`: STEP 1/60, MAX_SUBSTEPS 30. `:398` clamps dt to 0.5. `:413-420` silently drops leftover time. `:440-444` runs `built.update` every substep. | One slow frame triggers up to 30 full physics, world and runtime updates, which makes the next frame slower: a spiral. `devtools-physics-debug.png` shows 1 FPS at 140 ms frames. On real GPUs this shows as hitches and rubber-banding after loads or tab switches. | MAX_SUBSTEPS 5 at 60 Hz, or run the vehicle at 120 Hz with max 8, and accept slow motion beyond that. Run the visual-only `built.update` once per frame. Keep `runtime.update` per step. |
| F16 | Mirrors | high | `cockpit.ts:96-97`: mirrorMat metalness 1, roughness 0.08. `:213-219` has no render target. `:229` makes the left mirror an 80×120×180 mm red paint box with no glass. | The interior mirror is the brightest object on screen and shows nothing. The red slab at the far left of every screenshot is this mirror housing, not the bonnet, and it reads as a brick. | One 512×256 rear render target at 30 Hz (near 0.1, far 300 m), shared by the interior and both side mirror glasses (UV-cropped and flipped). Model and paint the housings. Make the interior mirror frameless, ~240×65 mm. |
| F17 | Track design | high | `levels/builders.ts:180-230` builds straight road quads between polyline points plus circle caps. `levels/levels.ts:100-110` (L3) uses 90° polyline corners. `buildWorld.ts:406-499` is flat, with no kerbs. | Every corner is two flat rectangles meeting at 90°. There is no variety of radius, camber, elevation, kerbs, run-off or braking boards. It reads as a car park with gates and gives a 330 km/h car nothing to do. | One spline track: centripetal Catmull-Rom, corner radii 25–250 m, elevation ±12 m, 2–3% crossfall, kerbs 0.15 m × 1.2 m, run-off 10–25 m, 100/200/300 m boards. See §5. |
| F18 | Road & ground materials | high | `environment/textures.ts:77-112`: a 1k diffuse-only asphalt photo (`client/public/assets/textures/asphalt_02_diff_1k.jpg`, the only texture asset). `buildWorld.ts:406-499`: constant roughness 0.88 and flat-colour markings. `:365-403`: a 6–10 m tile repeated over a ±700 m plane. | The road reads as a printed decal with no response to low sun and no racing line. Tiling is obvious all the way to the horizon. | 2k asphalt set (albedo/normal/ORM) at a 4–6 m tile. Add a macro variation map at 60–100 m and a detail normal at 0.5 m. Make markings a decal mesh at roughness 0.6. Darken the racing line and add rubber marks in braking zones. |
| F19 | Input | high | `engine/Input.ts:83-94` reads the keyboard as 0/1 for throttle, brake and steer. | No analogue control, gamepad or wheel, no paddles, no look-left/right. A sim cannot be driven smoothly at the limit with digital input. | Gamepad API: stick steer with 0.08 deadzone and 1.6 exponent, triggers for throttle and brake. Read wheel axes through the same API. Paddles on Q/E and LB/RB. Look left/right on Z/X. Keyboard throttle ramps 0→1 over 0.25 s. |
| F20 | Car body invisible from the seat | medium | `cockpit.ts:186-201`: the bonnet is hidden because the dash top sits at sightline slope −0.234 against the bonnet front at −0.185, leaving ~1° visible. There are no wing crowns. | There is no visual reference for the nose or width. On mid-engine cars the front-wing crowns at the lower corners of the windscreen are the main placement and speed cue. | Model wing crowns that rise 2–3° above the cowl line at about ±0.75 m from the car centre. Lower the cowl so 2–3° of front bodywork is visible. |
| F21 | HUD duplicates the cluster | medium | `ui/Hud.tsx:18-20` has a 240 km/h scale and rpm/7000. `ui/Hud.tsx:124-165` draws a HUD speedo, while `cockpit.ts:68-69` uses 260 km/h and 8,000 rpm and the car tops out at ~185. Seen in `level-01-beginner-city-race.png` (bottom right). | Two speedometers are on screen with three different scales, and the HUD speedo overlaps the cockpit's right side. | Use one telemetry source. Hide the HUD speedo when the cockpit cluster is active, but keep the `hud-speed` testid that `tests/e2e/controls.spec.ts:18` uses. The HUD shows only lap, sector delta and objective, in ≤12% of the screen. |
| F22 | Camera head motion | medium | `engine/CameraRig.ts:64-112`: look-into-turn is 0.07 rad × steer input; vibration is 0.0007 m. The car group inherits the full chassis roll and pitch. | Head yaw follows key presses instead of the car's rotation. The horizon rolls 1:1 with the body, which feels cheap and causes motion sickness. There is no speed texture. | Head yaw = 0.3 × yawRate, clamped ±0.14 rad, τ 0.25 s. Stabilise the horizon at 50% of roll and 30% of pitch. Add vibration of 0.3–1.2 mm at 15–25 Hz scaled by speed and surface. Optional +4° FOV at 300 km/h. |
| F23 | World art | medium | `buildWorld.ts:514-528` builds box buildings with facade UV/12–14 m. `:625-698` builds 7-segment cone mountains and hemisphere hills. `:823-838` builds icosahedron and cone trees. `textures.ts:200-250` is a 256² facade with a 4×4 window grid. Seen in `level-02-urban-speed-challenge.png`, `level-03-sharp-corner-challenge.png`, `level-06-basic-straight-parking.png`. | Identical repeating facades, faceted mountains and lollipop trees read as 2005-era procedural greybox. | For the hero track only: a modular kit of ≤30 assets, alpha-to-coverage tree impostors, heightfield terrain with 2–3 splat layers, and a distant skyline from the HDRI. |
| F24 | Paint PBR | medium | `cockpit.ts:96` paint metalness 0.55. Parked and traffic cars in `buildWorld.ts:143-177` use metalness 0.6. | Paint is a dielectric base under clearcoat. Metalness 0.5–0.6 darkens and tints reflections, so it looks like anodised plastic. | MeshPhysical: metalness 0–0.1 (use a flake normal map for metallic paint), base roughness 0.35–0.45, clearcoat 1, clearcoatRoughness 0.03–0.06. |
| F25 | Exposure & ambient balance | medium | `buildWorld.ts:54-65`: sunI 2.2–3.0, hemiI up to 1.05, envI 0.25–0.6. `:309` sets `scene.background` to the fog colour. Seen washed out in `level-01-beginner-city-race.png`. | Hemisphere and env light both add ambient (double-counting). With ACES this gives a milky, low-contrast image. | Once an HDRI is present: hemisphere ≤0.2, env intensity 1.0, sun 3–4 at exposure 0.9–1.0. Try `NeutralToneMapping` or `AgXToneMapping`. Use the HDRI or sky as the background. |
| F26 | Shadow resolution | medium | `buildWorld.ts:321-334`: one 2048 map over ±60 m, i.e. 5.9 cm/texel, normalBias 0.03. | Contact shadows are soft and blurry. Anything beyond 60 m is unshadowed. | CSM with 3 cascades (0–12 m, 12–60 m, 60–250 m at 2048), or a dedicated 1024 cockpit shadow camera covering ±2 m (≈4 mm/texel). |
| F27 | UI aesthetic | medium | `ui/styles.css:12` uses system-ui. `:26-38` draws neon cyan/red grid gradients. `:49-69` styles italic uppercase buttons. Seen in `m3-01-main-menu.png` and `parking-09-completed.png`. | An arcade neon look in a generic OS font contradicts the luxury brief. | Graphite/black palette with one deep-red accent (#b3121b) and white text. An OFL wide grotesk with tabular figures. A menu hero render of the car under the HDRI. 150–250 ms ease-out motion. |
| F28 | Bundle & load path | medium | `ui/App.tsx:2` imports `Game` statically. `Game.ts:7` uses `rapier3d-compat`, which inlines the WASM as base64. `vite.config.ts:13` raises `chunkSizeWarningLimit` to 4000. | The ~5.3 MB chunk loads before the main menu, and the size warning was silenced rather than fixed. | Load the game with `import()` at level start. Use `@dimforge/rapier3d` (separate .wasm, streaming compile). Split three and Rapier with `manualChunks`. Compress meshes with meshopt and textures with KTX2. |
| F29 | Cockpit contract is too thin | medium | `contracts.ts:48-55` exposes only `root`, `setSteering`, `setGauges` and `dispose`. `Game.ts:249-252` and `:518-519` are the only calls. | A premium cockpit needs dt, throttle, brake, shift and limiter events, lap delta, light state, env map, renderer access (mirrors) and quality. None of these is passed. | Add optional `update?(dt, t: CockpitTelemetry)`, `setEnvironment?(env)` and `setQuality?(q)`. Because they are optional, the old cockpit still compiles. |
| F30 | Brakes & aero application | medium | `Vehicle.ts:61` brakeForce 11,500 N. `:282-283`. `:330-336` applies downforce 0.6·v² at the COM. | Braking is ~0.98 g and not grip-limited, so there is no lock-up or ABS feel. Downforce at the COM has no aero balance. At 330 km/h it would be 5.1 kN, 3–4× a road R8. | brakeForce 21 kN, front share 0.62, per-wheel ABS cap at 0.95·µ·Fz. Downforce coefficient 0.15, split 40/60, applied at the axles. |
| F31 | Gate & parking visuals | medium | `buildWorld.ts:954-1034` builds posts, a beam, a sans-serif banner and an additive curtain. `:1037-1088` adds a rotating arrow and a cyan/yellow beam pillar. Seen in `parking-06-aligned.png`. | Arcade curtains contradict a premium sim and block the road view. | Painted timing lines plus a start/finish gantry. Make sectors invisible and show delta on the cluster. Show parking aids in the cluster (top-view) instead of a light pillar. |
| F32 | Arcade drive logic | low | `Vehicle.ts:254-255`: throttle + brake gives zero drive. `:264-272`: braking below 1 m/s auto-engages reverse. `:339-352`: self-righting torque whenever `up.y<0.94`, even on the ground. | No left-foot braking or launch control. A DCT needs a deliberate R selection. The self-righting is an invisible hand on kerbs and banking. | Select R by holding a key at standstill. Launch control: brake + throttle holds 4,500 rpm. Self-right only when airborne or on fewer than 2 wheels for more than 0.5 s. |
| F33 | Unit test locks the arcade envelope | low | `tests/unit/vehicle.test.ts:47-73` asserts 0–100 in 4–8 s, a 165–195 km/h top speed and gear `'5'`. `:77-100` asserts reverse at 18–28 km/h. | Any realistic retune fails CI, so the tests block physics work. | Replace with R8 targets within ±10%. See §3.7. |
| F34 | Traffic & parked cars | low | `buildWorld.ts:143-177` and `:733-772` build extruded low-poly bodies with opaque `#141a22` glass. Seen in `level-07-parallel-parking.png`. | Toy cars next to a premium hero car. | Drop them from the hero track, or use 3–5k-tri LODs with reflective glass. |
| F35 | Night & dusk lighting | low | `buildWorld.ts:54-65`: `lampLights` is 0–3. `:841-877` builds the lamps. In `level-02-urban-speed-challenge.png` and `level-05-championship-challenge.png` the windows are flat beige. | Few real lights and flat emissive windows. | Out of scope for the one-track plan. If kept, use baked lightmaps and varied emissive textures. |

---

## 3. Physics and handling deep-dive

### 3.0 How the Rapier controller behaves (affects how to tune)

`DynamicRayCastVehicleController` is a port of Bullet's `btRaycastVehicle`. The points below are Bullet semantics; verify them against the rapier 0.21 source before tuning.

- **Suspension.** Force = `stiffness · compression · chassisMass`, so stiffness and damping are per unit mass.
  - At 32 the static sag is g/(4·32) = 7.7 cm for any mass.
  - The ride frequency is ≈1.8 Hz, which is already in the R8 range.
  - Damping ratio is ζ ≈ 0.42 in bump and 0.57 in rebound. Both are sensible; keep them.
- **Friction clamp.**
  - The combined impulse is clamped to `suspensionForce · dt · frictionSlip`, with the forward impulse weighted 0.5. So frictionSlip ≈ peak lateral µ.
  - Longitudinal force is limited by the engine force or brake value, not by the tyre, so wheels never spin and brakes never lock.
  - **Drive and brake must therefore be capped per wheel against `wheelSuspensionForce(i)`.**
- **Brake value.** It is a maximum rolling-friction impulse per step. The current `·dt` scaling (`Vehicle.ts:282-285`) is correct.
- **What is missing.** There is no slip-angle curve, no anti-roll bar and no load sensitivity. All three are cheap to add with per-step impulses and `setWheelFrictionSlip`, which `Vehicle.ts:295/300` already calls every step.

### 3.1 Parameters: current vs Audi R8 V10 performance (Type 4S) vs suggested

| parameter (`Vehicle.ts` line) | current | R8 reference | suggested | note |
|---|---|---|---|---|
| mass (`:32`) | 1,200 kg | 1,595 kg dry; 1,645–1,660 kg kerb (V10 plus/performance coupé) | **1,700 kg** (kerb + driver) | Suspension is mass-scaled, so frequencies are unchanged. |
| COM (`:36`) | (0, −0.38, −0.15): 55/45 F/R, h 0.39 m | 41/59 F/R (Wikipedia 40.6/59.4; Autocar 42/58); CoG ~0.45 m (estimate) | **(0, −0.32, +0.21)** | z = −1.35 + 0.59·2.65 |
| inertia pitch/yaw/roll (`:37`) | 2300 / 2600 / 650 | Estimate for a 1.7 t mid-engine car: 0.75 × box inertia | **2250 / 2480 / 560** | Yaw radius of gyration 1.21 m. |
| wheelbase / track | 2.65 / 1.60 m | 2.650; track 1.638 F / 1.599 R | keep; wheelX **0.82 F / 0.80 R** | |
| wheelRadius | 0.34 all | 245/30 R20 = 0.328 m; 305/30 R20 = 0.346 m | **0.328 F / 0.346 R** | `addWheel` takes the radius per wheel. |
| suspension stiffness (`:45`) | 32 (all) | ride ~1.7–2.0 Hz | **28 F / 38 R** | Sag 7.2 / 7.6 cm keeps the car level at 41/59. ~1.85 Hz. |
| compression / relaxation | 2.4 / 3.2 | ζ 0.3–0.5 bump, 0.5–0.7 rebound | keep | |
| max travel | 0.25 m | ~0.10–0.12 m | **0.12 m** | Less wallow over kerbs. |
| anti-roll bars | none | front-biased roll stiffness | **22 kN/m F, 14 kN/m R** | Apply ±k·(compL−compR) at the hard points. |
| frictionSlip (`:49-50`) | 1.9 / 2.0 | road tyres ≈ 1.0–1.15 g skidpad | **1.15 F / 1.25 R** + load sensitivity | The rear bias gives stable throttle-on balance. |
| sideFrictionStiffness (`:51`) | 1.0 | — | **0.85** | Softer build-up before the clamp. |
| angularDamping (`:150`) | 0.6 | not physical | **0.05** | Let the tyres damp yaw. |
| frontDriveShare (`:54`) | 0.35 fixed | quattro multi-plate clutch, rear-biased, variable | **0.30**, rising to 0.45 when rear slip exceeds front slip by 5% | |
| enginePower (`:56`) | 122 kW constant | 456 kW (620 PS) @ 8,000 rpm; 580 Nm @ 6,600 rpm | **torque table (§3.2)** | |
| maxDriveForce (`:55`) | 6,400 N | 1st gear at the wheel: 580·13.97·0.85/0.346 ≈ 19.9 kN; traction-limited ~18 kN | **remove**; cap each wheel at 1.1·Fz | |
| topSpeed / taper (`:57-58`) | 53 m/s / 7 m/s | 331 km/h, drag-limited, in 6th at ~8,000 rpm | **remove**; limiter 8,700 rpm | |
| aeroDrag | 0.42 | ½ρ·Cd·A ≈ 0.43 (Cd ~0.36, A ~1.95 m²) | **0.43–0.45** (tune so vmax = 331 km/h with η 0.85) | |
| downforce (`:69`) | 0.6·v² at COM | ~100–150 kg at vmax (estimate) | **0.15·v², 40/60 at the axles** | Current value is 3–4× too high at vmax. |
| rollingResistance | 180 N | Crr ~0.013 | **0.013·m·g = 217 N** | |
| engine braking | 320 + 13·v N | friction torque through the gearing | **T = −(30 + 0.007·rpm) Nm × ratio** | ~0.11 g in 2nd at 7,000 rpm |
| brakeForce / bias (`:61-62`) | 11,500 N, 0.65 F | 100–0 km/h ≈ 31–34 m (~1.25 g) | **21,000 N, 0.62 F**, ABS cap 0.95·µ·Fz | 31 m at 1,700 kg |
| maxSteerLow (`:71`) | 0.60 rad | Turning circle 11.2 m gives bicycle 0.57 rad (outer 28°, inner 39°) | **0.57 + 60% Ackermann** | |
| high-speed steer (`:72-73`) | 0.12 rad asymptote, 45 km/h falloff | 1 g at 200 km/h needs ~0.04 rad | **formula in §3.5** | |
| visual ratio (`Game.ts:518`) | 8:1 (275°) | ~15–16:1 (Type 42 "slightly over three turns" lock-to-lock) | **15:1 (±492°)** | |
| gears (`:117`) | 5, cosmetic | 7-speed S tronic DCT | **7, real ratios** | |
| idle / max rpm | 850 / ~6,800 | ~1,000 / 8,700 | **1,000 / 8,700 cut** | |
| physics rate (`Game.ts:29-32`) | 60 Hz, 30 substeps | — | **120 Hz vehicle, max 8 substeps** | At 330 km/h, 60 Hz is 1.5 m per step. |

### 3.2 Drivetrain model (replaces `forwardForce` and `updateGearbox`, `Vehicle.ts:357-390`)

Sources for the ratios:
- The Audi UK V10 performance tech data gives overall ratios of gear × final drive. Two final drives are used: 4.458 for R/1/4/5 and 3.588 for 2/3/6/7.
- Gears are 3.133 / 2.588 / 1.880 / 1.140 / 0.898 / 0.884 / 0.653.

```ts
const G   = [13.969, 9.287, 6.746, 5.080, 4.003, 3.171, 2.343]; // overall ratio per gear
const G_R = 11.801, ETA = 0.85, R_WHEEL = 0.346;                // rear rolling radius
const IDLE = 1000, LIMIT = 8700;
const TQ: [number, number][] = [                                // rpm, Nm (peak 580 @ 6600; 456 kW @ 8000)
  [1000,320],[2000,380],[3000,430],[4000,480],[5000,530],[6000,565],[6600,580],[7500,565],[8000,545],[8700,480]];

rpmWheel = |vRear| / R_WHEEL * G[g] * 60 / (2π);
rpm = g === 0 && rpmWheel < 1300 ? max(rpmWheel, IDLE + 2500 * thr) : max(rpmWheel, IDLE); // clutch slip in 1st
T   = thr * lerp(TQ, rpm) - (1 - thr) * (30 + 0.007 * rpm);   // drive or overrun friction torque
if (rpm >= LIMIT) T = Math.min(T, 0);                          // hard cut; ±150 rpm stutter for audio and needle
if (shifting) T = 0;                                           // 80 ms up, 120 ms down (+ throttle blip)
F   = T * G[g] * ETA / R_WHEEL;                                // split 0.30 F / 0.70 R
Fi  = clamp(Fi, -1.1 * Fz_i, 1.1 * Fz_i);                      // Fz_i = c.wheelSuspensionForce(i)
// auto mode: upshift at 8,500 if thr > 0.9 (linear down to 6,000 at thr 0.3);
//            downshift when the target-gear rpm is under 7,800 while braking, or rpm < 2,000
```

Speed at 8,700 rpm in each gear (rear radius 0.346 m):

| gear | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
|---|---|---|---|---|---|---|---|
| km/h | 81 | 122 | 168 | 223 | 283 | 357 (drag-limited ~331 at ~8,000 rpm) | 483 (overdrive cruise) |

### 3.3 Weight transfer

With COM height 0.45 m, wheelbase 2.65 m and track 1.62 m:
- longitudinal transfer is 0.17·a/g of the total weight;
- lateral transfer is 0.28·a/g.

Rapier produces this naturally once the COM is right, because forces act at the contact points. Two things change how it plays:

- **Anti-roll bars (§3.1).** Front-biased roll stiffness gives mild, stable limit understeer.
- **Load sensitivity.** This is what makes trail-braking and lift-off rotation work.

### 3.4 Grip and load sensitivity, per step

```ts
// Fz0 = static load per wheel (front 0.205·m·g, rear 0.295·m·g)
mu_i = mu0_axle * clamp(1 - 0.10 * (Fz_i / Fz0_i - 1), 0.80, 1.10);
c.setWheelFrictionSlip(i, handbrake && rear ? mu_i * 0.45 : mu_i);
```

- **Wheelspin and lock-up.** When a wheel's drive or brake force hits its cap (§3.2, §3.6), set a `slip` flag in `VehicleState` and feed it to audio (squeal) and the cluster (TC/ABS lamp).

### 3.5 Steering

- **Roadwheel cap for digital and gamepad input.** `δmax(v) = clamp(2.65·(1.1·µ·9.81)/v² + 0.02, 0.035, 0.57)`, which gives:
  - 0.19 rad at 50 km/h;
  - 0.064 rad at 100 km/h;
  - 0.035 rad at 200 km/h.
  - Real wheel peripherals bypass the cap.
- **Rates.** steerRate 1.5/s at low speed and 0.9/s above 150 km/h. Return 3.0/s.
- **Ackermann.** R = L/tan δ, then δin = atan(L/(R − t/2)) and δout = atan(L/(R + t/2)). Blend 60% Ackermann with 40% parallel.
- **Visual wheel.** ×15, followed by the spring-damper follower from F11.
  - At 100 km/h the full keyboard input shows ~55° of hand angle.
  - At 200 km/h it shows ~30°, which matches what a real driver's hands do.

### 3.6 Brakes

- **Force and bias.** Total 21 kN with a 62/38 bias. Under 1.25 g the dynamic front load is 0.41 + 0.17·1.25 = 0.62.
- **ABS.** Cap each wheel's brake impulse at `0.95·µ_i·Fz_i·dt`.
- **Handbrake.** Keep it (rear µ × 0.45, 6 kN) as a gameplay aid. Note that the real car has an electric parking brake.

### 3.7 Validation targets (replace `tests/unit/vehicle.test.ts:47-100`)

| test | target |
|---|---|
| 0–100 km/h | 2.9–3.4 s |
| 0–200 km/h | 9.5–11 s |
| top speed | 320–340 km/h in 6th |
| 100–0 km/h | 30–35 m |
| steady-state skidpad | 1.0–1.2 g |
| static balance | 41 ± 2% front |
| settled ride height | ±1 cm level F/R |

The reverse test becomes "R selected at standstill, ≤ 40 km/h".

### 3.8 Low-FPS substep issue

The `Game.ts:391-429` loop clamps dt to 0.5 s. It then runs ≤30 steps, each doing `vehicle.step`, `world.step`, `built.update` (traffic, cones, gates) and `runtime.update`, and then zeroes the accumulator.

Three changes:
1. Cap at 5 steps (60 Hz) or 8 steps (120 Hz); if more were needed, drop the time (slow motion).
2. Move `built.update` (`Game.ts:440-444`, visual-only moving props) to once per frame.
3. Show a "performance" warning when steps hit the cap for more than 1 s.

---

## 4. Independent work vs coordination with the active agent

### 4a. Can be done independently: new modules in `/workspace/premium-cockpit`, zero edits to shared files

1. **`PremiumCockpit` implementing today's `CockpitRig`** (`contracts.ts:48-55`). It drops in at `Game.ts:249`; the swap itself is a 2-line change (see 4b). Compatibility rules it must follow:
   - **Frame.** Root origin = eye; −Z forward, +Y up; car centreline at x = +0.37 (LHD). It is parented to `eyeAnchor` (`Game.ts:251`), so it inherits chassis motion and the camera moves inside it.
   - **Steering.** `setSteering(a)` receives roadwheel × 8 (`Game.ts:518`). Use `hand = (a / 8) · 15` with an internal smoothing follower.
   - **Gauges and timing.** `setGauges(kmh, rpm, gear)` is called once per frame (`Game.ts:519`). Use it as the per-frame tick, with `performance.now()` for dt.
   - **Current value ranges.** rpm ≤ ~6,800 and gears '1'–'5' must render sensibly today. The layout is ready for 9,000 rpm and gears 1–7.
   - **Shadows.** Set `castShadow`/`receiveShadow` on its own meshes and ship its own shadow-only body proxy.
   - **Mirrors.** Use `mesh.onBeforeRender(renderer, scene, camera)` to render a rear camera into a render target. Throttle to 30 Hz, hide the cockpit root and guard against re-entrancy while rendering. This avoids any contract change.
   - **Environment.** Use `scene.environment` when an HDRI is present; otherwise use a module-owned PMREM, built on the first `onBeforeRender` call.
   - **Disposal.** `dispose()` must free geometries, textures and render targets.
2. **`EngineAudioV10`**, with the same public API as `Audio.ts`: `attach()`, `setSound(enabled, volume)`, `update(rpm, throttle, active)` and `dispose()`. It can be swapped in later at file level.
3. **`Drivetrain.ts` + `VehicleSpecR8.ts` + vitest specs.** These are pure TypeScript: torque table, gear logic, rpm from wheel speed, shift timing and the steering cap formula.
4. **`PostFX.ts`**: the composer chain and quality tiers, developed against a test scene.
5. **Assets**: HDRIs, PBR sets (asphalt, kerb, grass, interior), the KTX2/meshopt pipeline, and an OFL UI font.
6. **Track generator**: a spline to road, kerb, run-off and collider builder that returns a `BuiltWorld`-shaped object (`contracts.ts:29-40`), tested in isolation.

### 4b. Needs coordination: shared files the other agent owns and is editing

`contracts.ts` requires PM approval per its header. The agent was in milestone 4 and fixing E2E tests in `Game.ts` at 15:37. Batch the changes below into one integration change after their suite is green.

| change | files / lines | why it must be coordinated |
|---|---|---|
| Swap the cockpit factory | `Game.ts:22, 249` | `Game.ts` is under active edit (pause, `__RPS__`, debug toggles). |
| Optional `update`/`setEnvironment`/`setQuality` on `CockpitRig`; a `CockpitTelemetry` type | `contracts.ts:48-55` | Contract change needs PM approval. |
| `Gear` extended to '1'–'7'; `VehicleState` gets throttle, brake, slip, latG/longG, shifting and limiter | `types.ts:167-186` | Touches the HUD, `LevelRuntime`, the dev panel and the tests. |
| FOV 55 + slider; eye height 1.03 m | `CameraRig.ts:14, 33`; settings types | Changes the framing of every level and the E2E screenshots. |
| Post-FX hook; resize; quality | `Game.ts:125-131, 321-324, 602` | Lives in the render loop. |
| Physics retune + drivetrain integration | `Vehicle.ts:31-77, 117, 238-390`; `tests/unit/vehicle.test.ts:47-100` | Breaks the current unit tests. Level `timeLimit`/`parTime` values (e.g. `levels.ts:52-53`) assume a 185 km/h car. |
| HDRI / tone mapping / ambient rebalance | `buildWorld.ts:54-65, 183-197, 309-350`; `Game.ts:126-127` | The environment agent's file; affects all 10 themes. |
| Loop substep fix | `Game.ts:32, 413-421, 440-444` | Shared loop. |
| Remove the HUD speedo | `ui/Hud.tsx:124-165` | `tests/e2e/controls.spec.ts:18` reads `hud-speed`; keep the testid. |
| Lazy-load the game; non-compat Rapier | `ui/App.tsx:2`, `Game.ts:7`, `vite.config.ts:13`, `package.json` | Changes the build. |
| Analogue input, paddles, look keys | `engine/Input.ts` | Owned by the engine agent; also changes the input contract. |

---

## 5. Roadmap: one polished R8-inspired car on one great track

Items are in priority order. Effort: **S** < 1 day, **M** 1–3 days, **L** > 3 days.

1. **S. Freeze scope and protect IP.**
   - Hide levels 2–10 behind a "Classic" menu.
   - Name the car generically, e.g. "V10 Coupé".
   - Use no Audi rings, "R8", "quattro" or "S tronic" in assets or UI.
2. **S. Re-frame the view** (F03). vFOV 55° with a 40–75° slider, eye height 1.03 m.
   - **Done when:** the horizon sits at ~45% from the top and the cowl at ~62–65%.
3. **L. Premium cockpit v1 as a drop-in `CockpitRig`** (F01, F02, F10, F16, F20). R8-inspired content:
   - the "monoposto" arc wrapping the driver from door to console;
   - a 12.3"-class virtual cluster under a stitched leather visor;
   - **no central screen** (unlike the current blank one at `cockpit.ts:149-153`), but three round centre vents with integrated climate knobs plus two outer round vents;
   - a short DCT selector, wing crowns visible, a frameless mirror, live mirrors and a shadow proxy.
   - **Done when:** at 1080p and 55°, all cluster text is legible; no untextured surface is visible; ≤40 draw calls; ≤150k tris.
4. **M. Lighting stack** (F07, F09, F25, F26). HDRI → PMREM per time of day, AgX or Neutral tone mapping, hemisphere ≤0.2, cockpit shadow camera (1024, ±2 m), cabin AO.
5. **M. Post-FX** (F08). MSAA render target, GTAO, selective bloom, SMAA, vignette, mapped to quality tiers. Integrate with a 1-line hook at `Game.ts:602`.
6. **S. Loop fix** (F15): substep cap, once-per-frame visuals, 120 Hz vehicle.
7. **M. 7-speed DCT drivetrain + telemetry contract** (F04, F05, F29). Includes the unit-test rewrite (§3.7).
8. **M. Handling retune** (F12–F14, F30). Mass, COM and inertia; tyres with load sensitivity; ARBs; ABS brakes; steering cap and Ackermann.
   - **Done when:** the §3.7 targets pass.
9. **M. V10 audio** (F06). Engine layers, shift and limiter events, tyre, wind and cabin IR, driven by the new telemetry.
10. **S. Wheel animation** (F11). 15:1 ratio, follower, paddle travel on shift events, shift lights.
11. **S–M. Input** (F19): Gamepad and wheel analogue input, paddles, look-left/right, keyboard ramps.
12. **L. Hero track** (F17, F18, F23, F31):
    - 3.5–4.5 km, 12–16 corners with radii 25–250 m, elevation ±12 m;
    - kerbs, run-off, braking boards, a start gantry;
    - a 2k PBR asphalt set plus decals, and a modular trackside kit;
    - a time-trial loop with sectors, a ghost and delta on the cluster.
13. **S. Camera feel** (F22): yaw-rate look-ahead, horizon stabilisation, speed vibration.
14. **M. HUD and menu restyle** (F21, F27): minimal HUD, premium palette and type, hero render in the menu.
15. **S. Performance and loading** (F28): lazy game chunk, non-compat Rapier, KTX2/meshopt. Profile on a real mid-range GPU with a target of 60 FPS at 1440p "high".
16. **S. Regression guard.** Golden screenshots of the cockpit at 45/55/70° FOV and of the track at 3 fixed cameras.

---

### Sources (real-world reference data)
- [Audi R8 (Type 4S): Wikipedia](https://en.wikipedia.org/wiki/Audi_R8_(Type_4S)): mass and weight distribution.
- [Audi UK tech data, R8 V10 performance quattro Spyder (620 PS)](https://press.audi.co.uk/assets/documents/original/7915-AudiR8V10performancequattroSpyder52FSIStronic620PSTechnicalDataUKMarch201.pdf): 620 PS @ 8,000, 580 Nm @ 6,600, overall ratios.
- [Audi UK tech data, R8 V10 plus 610 PS](https://press.audi.co.uk/assets/documents/original/25807-AudiUK00018636AudiR8V10plus610PS.pdf) and [R8 GT RWD](https://press.audi.co.uk/assets/documents/original/34211-AudiR8GTRWDTechDataUKAugust2023.pdf): gear sets and the two final drives.
- [TheCarConnection, 2020 R8 specs](https://www.thecarconnection.com/specifications/audi_r8_2020): gear ratios.
- [Autocar, 2015 R8 V10 Plus](https://www.autocar.co.uk/car-news/motor-shows-geneva-motor-show/2015-audi-r8-v10-plus-first-ride-plus-video): 42/58 distribution.
- [Drive.com.au, R8 V10 Plus review](https://www.drive.com.au/reviews/audi-r8-v10-plus-review/): "slightly more than three turns lock to lock" (Type 42).
- [Jordan Times, R8 V10 Plus](https://jordantimes.com/news/features/audi-r8-v10-plus-agile-responsive-and-visceral-yet-practical): 11.2 m turning circle.
- Values marked "estimate" (CoG height, inertia, downforce, cockpit dimensions) are engineering approximations. Validate them against reference photos and telemetry.
