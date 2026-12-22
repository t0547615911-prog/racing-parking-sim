# Assets & Licences (Agent 3 – Environment)

The game ships **procedural** visuals: geometry and `CanvasTexture`s are generated in code
(`client/src/game/environment/`). Nothing at runtime depends on network assets.

## Used in the build

| File | Source | Licence | Format / size | Notes |
|---|---|---|---|---|
| `client/public/assets/textures/asphalt_02_diff_1k.jpg` | Poly Haven "Asphalt 02" by Rob Tuytel — https://polyhaven.com/a/asphalt_02 (downloaded from `dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/asphalt_02/asphalt_02_diff_1k.jpg`) | CC0 1.0 (public domain, no attribution required) | JPEG 1024×1024, 715 KB (header verified, image data only) | Diffuse map for asphalt roads. Loaded with `THREE.ImageLoader`; until it loads (or if it fails) the road uses the procedural asphalt `CanvasTexture`, so the game never breaks without it. |

Everything else (grass, concrete, pavement, building facades/windows, banners, checkered finish,
car models, trees, lamps, cones, cockpit gauges) is procedural.

## Candidates reviewed (not shipped)

| Asset | URL | Licence | Format / size | Verdict |
|---|---|---|---|---|
| Kenney Car Kit (45–50 low-poly cars, kart racers, debris) | https://kenney.nl/assets/car-kit | CC0 | zip 4.6 MB: GLB/glTF + FBX + OBJ, shared `Textures/colormap.png` | Compatible with `GLTFLoader`, but the zip exceeds the 1.5 MB budget and the toy style clashes with the semi-realistic look. Good future option for traffic cars (single GLBs are ~10–50 KB each). |
| Kenney Toy Car Kit | https://kenney.nl/assets/toy-car-kit | CC0 | GLB/FBX/OBJ | Too toy-like. Not used. |
| Quaternius Cars Bundle (8 cars: sports, sedan, police, taxi, SUV) | https://poly.pizza/bundle/Cars-Bundle-FE5IWe6OMk · https://quaternius.com/packs/cars.html | CC0 | GLB + FBX, ~100–300 KB per car | Compatible (GLB). Would suit parked/traffic cars; not needed because procedural cars are instanced (4 draw calls for all cars). |
| Quaternius GLB mirror (Hugging Face `codepawl/quaternius-glb`) | https://huggingface.co/datasets/codepawl/quaternius-glb | CC0 | GLB (meshopt-compressed "web" variants) | Meshopt variants need `MeshoptDecoder`; not used. |
| Poly Haven asphalt set (asphalt_01/03/04/06/07, clean_asphalt, asphalt_track, aerial_asphalt_01) | https://polyhaven.com/a/asphalt_01 etc. | CC0 | JPG/PNG/EXR, 1K–16K; diffuse/normal/rough/AO | asphalt_02 1K diffuse chosen (above). Normal/roughness maps skipped to stay small. |
| ambientCG (concrete/grass PBR sets) | https://ambientcg.com | CC0 | JPG/PNG zips, 1K ≈ 2–6 MB per set | Over budget; procedural concrete/grass used instead. |

## Rules followed
- Downloads treated as untrusted data: only an image file was downloaded, header-checked, never executed.
- Any future asset must be CC0 (or compatible), < 1.5 MB, recorded here, and loaded with a procedural fallback.
