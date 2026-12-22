# Premium cockpit (R8-RS-inspired interior)

`client/src/game/premium/` is a self-contained package that depends only on `three`. It replaces the box cockpit.

| Piece | File |
|---|---|
| Drop-in `createCockpit(quality)` (CockpitRig contract) | `premium/adapter.ts`, selected in `environment/premiumCockpit.ts` (imported by `Game.ts`) |
| Assembly: cabin + wheel + display + mirrors + baked AO | `premium/cockpit/PremiumCockpit.ts` |
| Flat-bottom wheel: stitching, paddles, satellite pods | `premium/cockpit/SteeringWheel.ts` |
| Dash, cowl, vents, console, doors, A-pillars, glass with frit | `premium/cockpit/Cabin.ts` |
| Live rear-view and side mirrors (render targets; off on `low`) | `premium/cockpit/Mirrors.ts` |
| 12.3" virtual cockpit display (canvas texture, 2 layouts) | `premium/display/VirtualCockpitDisplay.ts` |
| PBR material library (leather, Alcantara, carbon, aluminium, paint) | `premium/materials/` |
| Optional extras, not wired yet: sky/IBL, post FX, head motion, V10 audio | `premium/lighting`, `post`, `camera`, `audio` |

* **Steering:** `Game.ts` passes a steering-wheel angle (`steerAngle·5 + steering·1.4`), which the selector uses 1:1.
* **Fallback:** if the premium build throws, the selector uses the sculpted cockpit in `environment/cockpit.ts`. Mirrors render through their own `onBeforeRender`, so the optional `renderMirrors` hook isn't needed.
* **Fonts:** Barlow (OFL, `premium/assets/fonts/OFL-Barlow.txt`), bundled locally with no CDN.
* **Driving:** easier driving (pedal ramps, eased steering, stability assist, gamepad) comes from `engine/Vehicle.ts` and `Input.ts` on main.
* **Next (needs coordination):** FOV 70 → ~55, eye height, Sky-PMREM environment instead of RoomEnvironment, and PostFX. See `docs/PROJECT_REVIEW.md`.
* **Branding:** no logos or brand names are used; the design is "inspired by" only.
