/**
 * The 10 level definitions (ids/slugs/names/types/difficulty match shared/levelCatalog.json).
 * Pure data + deterministic builders; no three/rapier imports.
 */
import type { LevelDefinition, MovingObstacleDef, PropDef, RoadSegment, Vec2 } from '../types';
import {
  CAR_COLORS,
  buildingsAlongRoads,
  lampsAlongRoads,
  mulberry32,
  parkedCar,
  perimeter,
  propClearOfRoads,
  propsAwayFrom,
  scatter,
  trackFromPolyline,
  trafficCar,
  v2,
  v3,
  wallLine,
  yawFromDir,
} from './builders';

const CITY_COLORS = ['#8a8f99', '#a39e93', '#6d7480', '#b5a68f', '#5f6b7a', '#9aa5b1'];
const DUSK_COLORS = ['#3d4452', '#55505e', '#6b5d57', '#2f3640', '#4b4f63'];
const INDUSTRIAL_COLORS = ['#7a7468', '#5d6166', '#8c6f4f', '#6b7b6e'];

/** Remove props too close to gates or the start. */
function clearRace(props: PropDef[], checkpoints: { position: { x: number; z: number } }[], start: { x: number; z: number }): PropDef[] {
  const pts: Vec2[] = [...checkpoints.map((c) => v2(c.position.x, c.position.z)), v2(start.x, start.z)];
  return propsAwayFrom(props, pts, 3.5);
}

// =============================================================== L1
function level1(): LevelDefinition {
  const rng = mulberry32(101);
  const pts = [v2(-80, 60), v2(-80, -60), v2(-40, -100), v2(40, -100), v2(80, -60), v2(80, 60), v2(40, 100), v2(-40, 100)];
  const t = trackFromPolyline(pts, { width: 14, gateWidth: 14, closed: true });
  const buildings = buildingsAlongRoads(t.roads, rng, { setback: 5, minH: 10, maxH: 35, colors: CITY_COLORS });
  const lamps = lampsAlongRoads(t.roads, 30, 2);
  const trees = scatter(rng, 30, 190, 'tree', t.roads, 6, [...buildings, ...lamps]);
  return {
    id: 1,
    slug: 'beginner-city-race',
    name: 'Beginner City Race',
    type: 'race',
    difficulty: 'easy',
    description: 'A relaxed lap around a sunny city block. Wide gates and gentle bends — learn the throttle, brakes and steering.',
    objective: 'Drive through all 8 gates and cross the finish line',
    theme: 'city-day',
    start: t.start,
    timeLimit: 90,
    parTime: 45,
    checkpoints: t.checkpoints,
    laps: 1,
    roads: t.roads,
    props: clearRace([...buildings, ...lamps, ...trees], t.checkpoints, t.start.position),
    groundSize: 420,
    scoring: { base: 1000, timeBonusPerSecond: 20, collisionPenalty: 50, precisionBonus: 0 },
  };
}

// =============================================================== L2
function level2(): LevelDefinition {
  const rng = mulberry32(202);
  const pts = [v2(-150, 120), v2(-150, -120), v2(150, -120), v2(150, 40), v2(60, 40), v2(60, 120)];
  const t = trackFromPolyline(pts, { width: 12, gateWidth: 12, closed: true, gateSpacing: 160 });
  const buildings = buildingsAlongRoads(t.roads, rng, { setback: 4, minH: 25, maxH: 70, colors: DUSK_COLORS, gap: 2 });
  const lamps = lampsAlongRoads(t.roads, 25, 1.8);
  return {
    id: 2,
    slug: 'urban-speed-challenge',
    name: 'Urban Speed Challenge',
    type: 'race',
    difficulty: 'medium',
    description: 'Two laps of a downtown circuit at dusk. Long straights reward top speed — but brake hard for the 90° corners.',
    objective: 'Complete 2 laps of the downtown circuit',
    theme: 'downtown-dusk',
    start: t.start,
    timeLimit: 130,
    parTime: 85,
    checkpoints: t.checkpoints,
    laps: 2,
    roads: t.roads,
    props: clearRace([...buildings, ...lamps], t.checkpoints, t.start.position),
    groundSize: 440,
    scoring: { base: 1500, timeBonusPerSecond: 20, collisionPenalty: 75, precisionBonus: 0 },
  };
}

// =============================================================== L3
function level3(): LevelDefinition {
  const rng = mulberry32(303);
  const pts = [
    v2(-100, 120),
    v2(-100, 20),
    v2(-70, 20),
    v2(-70, 100),
    v2(-40, 100),
    v2(-40, 0),
    v2(20, 0),
    v2(20, -60),
    v2(80, -60),
    v2(80, 40),
    v2(110, 40),
    v2(110, -120),
  ];
  const t = trackFromPolyline(pts, { width: 10, gateWidth: 10, closed: false, barrierOffset: 0.9, barrierColor: '#d8d8d8' });
  const trees = scatter(rng, 90, 170, 'tree', t.roads, 4, t.barriers, (r) => ({ x: 1.2, y: 7 + r() * 5, z: 1.2 }));
  const rocks = scatter(rng, 20, 170, 'box', t.roads, 5, [...t.barriers, ...trees], (r) => ({ x: 2 + r() * 3, y: 1 + r() * 2, z: 2 + r() * 3 }), ['#7d756b', '#6b655c']);
  return {
    id: 3,
    slug: 'sharp-corner-challenge',
    name: 'Sharp Corner Challenge',
    type: 'race',
    difficulty: 'medium',
    description: 'A twisting mountain pass of hairpins and 90° bends lined with guard rails. Brake early, turn in late.',
    objective: 'Clear every hairpin gate and reach the finish',
    theme: 'mountain-pass',
    start: t.start,
    timeLimit: 85,
    parTime: 50,
    checkpoints: t.checkpoints,
    laps: 1,
    roads: t.roads,
    props: clearRace([...t.barriers, ...trees, ...rocks], t.checkpoints, t.start.position),
    groundSize: 380,
    scoring: { base: 1500, timeBonusPerSecond: 25, collisionPenalty: 75, precisionBonus: 0 },
  };
}

// =============================================================== L4
function level4(): LevelDefinition {
  const rng = mulberry32(404);
  const pts = [v2(-120, 100), v2(-120, -100), v2(120, -100), v2(120, 100)];
  const t = trackFromPolyline(pts, { width: 14, gateWidth: 12, closed: true, gateSpacing: 110 });
  const cross: RoadSegment = { from: v2(0, -170), to: v2(0, 170), width: 10, surface: 'asphalt' };
  const roads = [...t.roads, cross];
  // weave obstacles: lateral barriers / cone clusters blocking half of the road
  const obstacles: PropDef[] = [];
  const block = (x: number, z: number, yaw: number, kind: 'barrier' | 'box') =>
    obstacles.push({ kind, position: v3(x, z), size: kind === 'barrier' ? { x: 5, y: 1, z: 0.8 } : { x: 2, y: 1.6, z: 2 }, rotationY: yaw, color: kind === 'barrier' ? '#e67e22' : '#8c6f4f' });
  const yawS = yawFromDir(0, -1); // left straight heading -z
  const yawE = yawFromDir(1, 0); // bottom straight heading +x
  const yawN = yawFromDir(0, 1);
  block(-120 - 3.5, 20, yawS, 'barrier');
  block(-120 + 3.5, -20, yawS, 'barrier');
  block(-30, -100 + 4, yawE, 'barrier');
  block(-12, -100 - 4, yawE, 'box');
  block(25, -100 + 4, yawE, 'barrier');
  block(120 + 3.5, -10, yawN, 'barrier');
  block(124, 25, yawN, 'box');
  const cones: PropDef[] = [];
  for (let i = 0; i < 8; i++) {
    cones.push({ kind: 'cone', position: v3(40 + i * 3, -100 + (i % 2 ? -4.5 : 4.5)), dynamic: true });
  }
  const traffic: MovingObstacleDef[] = [
    trafficCar([v2(2.5, -165), v2(2.5, 165)], 11, '#f1c40f', 0.1),
    trafficCar([v2(-2.5, 165), v2(-2.5, -165)], 9, '#2980b9', 0.55),
    trafficCar([v2(-90, 103.5), v2(90, 103.5)], 9, '#7f8c8d', 0.7),
    trafficCar([v2(116.5, -80), v2(116.5, 80)], 7, '#27ae60', 0.2),
  ];
  const buildings = buildingsAlongRoads(roads, rng, {
    setback: 6,
    minH: 8,
    maxH: 18,
    colors: INDUSTRIAL_COLORS,
    minW: 16,
    maxW: 30,
    minD: 14,
    maxD: 24,
    gap: 6,
  });
  const crates = scatter(rng, 25, 190, 'box', roads, 4, buildings, (r) => ({ x: 1.5 + r(), y: 1.5 + r(), z: 1.5 + r() }), ['#8c6f4f', '#2e86c1']);
  const lamps = lampsAlongRoads(roads, 35, 2);
  return {
    id: 4,
    slug: 'traffic-obstacle-race',
    name: 'Traffic and Obstacle Race',
    type: 'race',
    difficulty: 'hard',
    description: 'An industrial district full of moving trucks, cross traffic, barriers and cones. Pick your gaps — more than 5 hits and you are out.',
    objective: 'Weave through traffic to the finish (max 5 collisions)',
    theme: 'industrial-traffic',
    start: t.start,
    timeLimit: 80,
    parTime: 48,
    checkpoints: t.checkpoints,
    laps: 1,
    maxCollisions: 5,
    roads,
    props: [...clearRace([...obstacles, ...cones], t.checkpoints, t.start.position), ...clearRace([...buildings, ...crates, ...lamps], t.checkpoints, t.start.position)],
    traffic,
    groundSize: 420,
    scoring: { base: 2000, timeBonusPerSecond: 25, collisionPenalty: 100, precisionBonus: 0 },
  };
}

// =============================================================== L5
function level5(): LevelDefinition {
  const rng = mulberry32(505);
  const pts = [
    v2(-100, 60),
    v2(-100, -60),
    v2(-60, -60),
    v2(-60, -20),
    v2(-30, -20),
    v2(-30, -90),
    v2(40, -90),
    v2(60, -78),
    v2(80, -90),
    v2(110, -90),
    v2(110, 20),
    v2(98, 38),
    v2(110, 56),
    v2(110, 90),
    v2(40, 90),
    v2(40, 40),
    v2(10, 40),
    v2(10, 100),
    v2(-60, 100),
  ];
  const t = trackFromPolyline(pts, { width: 10, gateWidth: 8, closed: true, barrierOffset: 0.8, barrierColor: '#c0392b' });
  const lamps = lampsAlongRoads(t.roads, 30, 3);
  const stands = scatter(rng, 14, 160, 'building', t.roads, 12, [...t.barriers, ...lamps], (r) => ({ x: 14 + r() * 10, y: 8 + r() * 10, z: 10 + r() * 6 }), DUSK_COLORS);
  const traffic: MovingObstacleDef[] = [
    trafficCar([v2(112.5, -75), v2(112.5, 10)], 12, '#f39c12', 0.0),
    trafficCar([v2(-103, 40), v2(-103, -50)], 10, '#8e44ad', 0.5),
    trafficCar([v2(-20, -87.5), v2(35, -87.5)], 9, '#ecf0f1', 0.25),
  ];
  return {
    id: 5,
    slug: 'championship-challenge',
    name: 'Championship Challenge',
    type: 'race',
    difficulty: 'extreme',
    description: 'The title decider: 3 laps of a narrow, barrier-lined night circuit packed with chicanes and hairpins. Tight gates, a brutal clock, and only 3 hits allowed.',
    objective: '3 laps · narrow gates · max 3 collisions',
    theme: 'night-championship',
    start: t.start,
    timeLimit: 155,
    parTime: 135,
    checkpoints: t.checkpoints,
    laps: 3,
    maxCollisions: 3,
    roads: t.roads,
    props: clearRace([...t.barriers, ...lamps, ...stands], t.checkpoints, t.start.position),
    traffic,
    groundSize: 380,
    scoring: { base: 3000, timeBonusPerSecond: 30, collisionPenalty: 150, precisionBonus: 0 },
  };
}

// =============================================================== L6
function level6(): LevelDefinition {
  const rng = mulberry32(606);
  const lot: RoadSegment = { from: v2(0, 40), to: v2(0, -28), width: 44, surface: 'concrete', centerLine: false };
  const street: RoadSegment = { from: v2(-80, 50), to: v2(80, 50), width: 10, surface: 'asphalt' };
  const bayZ = -20;
  const cars: PropDef[] = [];
  for (const k of [-4, -2, 2, 3, 5]) cars.push(parkedCar(k * 3.2, bayZ, 0, CAR_COLORS[(k + 9) % CAR_COLORS.length]));
  const curbs: PropDef[] = [{ kind: 'curb', position: v3(0, -24.6), size: { x: 40, y: 0.15, z: 0.4 } }];
  const lamps: PropDef[] = [-20, 0, 20].map((x) => ({ kind: 'lamp' as const, position: v3(x, -26), size: { x: 0.3, y: 6, z: 0.3 } }));
  const houses = buildingsAlongRoads([street], rng, { setback: 8, minH: 6, maxH: 9, colors: ['#d9cbb0', '#b8c4cf', '#e8e1d5'], minW: 10, maxW: 14, gap: 8 }).filter((p) =>
    propClearOfRoads(p, [lot], 4),
  );
  const trees = scatter(rng, 40, 110, 'tree', [lot, street], 5, [...houses, ...curbs, ...lamps]);
  return {
    id: 6,
    slug: 'basic-straight-parking',
    name: 'Basic Straight Parking',
    type: 'parking',
    difficulty: 'easy',
    description: 'A quiet suburban lot. Pull straight into the highlighted bay between the parked cars and stop.',
    objective: 'Park in the highlighted bay and hold for 2 s',
    theme: 'suburb-lot',
    start: { position: v3(0, 30), rotationY: 0 },
    timeLimit: 60,
    parTime: 25,
    parkingSpot: {
      position: v3(0, bayZ),
      rotationY: 0,
      width: 3.2,
      length: 6,
      positionTolerance: 0.9,
      angleTolerance: 0.3,
      allowReverseHeading: true,
      holdSeconds: 2,
    },
    roads: [lot, street],
    props: [...cars, ...curbs, ...lamps, ...houses, ...trees],
    groundSize: 240,
    scoring: { base: 1000, timeBonusPerSecond: 15, collisionPenalty: 100, precisionBonus: 500 },
  };
}

// =============================================================== L7
function level7(): LevelDefinition {
  const rng = mulberry32(707);
  const street: RoadSegment = { from: v2(-90, 0), to: v2(90, 0), width: 12, surface: 'asphalt' };
  const yawE = yawFromDir(1, 0);
  const bayZ = 4.75;
  const cars: PropDef[] = [parkedCar(-5.95, bayZ, yawE, '#2c3e50'), parkedCar(5.95, bayZ, yawE, '#c0392b')];
  for (const x of [-26, -19, 18, 31, 40]) cars.push(parkedCar(x, bayZ, yawE, CAR_COLORS[Math.abs(x) % CAR_COLORS.length]));
  for (const x of [-40, -12, 22]) cars.push(parkedCar(x, -bayZ, yawE + Math.PI, CAR_COLORS[(Math.abs(x) + 3) % CAR_COLORS.length]));
  const curbs: PropDef[] = [...wallLine(v2(-90, 6.4), v2(90, 6.4), 'curb', 0.15, 0.6, undefined, 12), ...wallLine(v2(-90, -6.4), v2(90, -6.4), 'curb', 0.15, 0.6, undefined, 12)];
  const buildings = buildingsAlongRoads([street], rng, { setback: 6, minH: 12, maxH: 30, colors: CITY_COLORS, gap: 0.5 });
  const lamps: PropDef[] = [];
  for (let x = -75; x <= 75; x += 25) lamps.push({ kind: 'lamp', position: v3(x, 8), size: { x: 0.3, y: 6, z: 0.3 } });
  return {
    id: 7,
    slug: 'parallel-parking',
    name: 'Parallel Parking',
    type: 'parking',
    difficulty: 'medium',
    description: 'A busy city street. Slip into the 7.5 m gap between two parked cars, parallel to the curb.',
    objective: 'Parallel park between the two cars and hold for 2 s',
    theme: 'city-street',
    start: { position: v3(-45, 1.8), rotationY: yawE },
    timeLimit: 90,
    parTime: 35,
    parkingSpot: {
      position: v3(0, bayZ),
      rotationY: yawE,
      width: 2.4,
      length: 6.5,
      positionTolerance: 0.6,
      angleTolerance: 0.2,
      allowReverseHeading: false,
      holdSeconds: 2,
    },
    roads: [street],
    props: [...cars, ...curbs, ...buildings, ...lamps],
    groundSize: 220,
    scoring: { base: 1500, timeBonusPerSecond: 15, collisionPenalty: 150, precisionBonus: 600 },
  };
}

// =============================================================== L8
function level8(): LevelDefinition {
  const X0 = -32,
    X1 = 32,
    Z0 = -28,
    Z1 = 28,
    H = 3.2;
  const floor: RoadSegment = { from: v2(0, Z1), to: v2(0, Z0), width: X1 - X0, surface: 'concrete', centerLine: false };
  const props: PropDef[] = [...perimeter(X0, X1, Z0, Z1, 'wall', H, 0.5, '#8d8d8d')];
  // ceiling slabs
  for (let x = X0; x < X1; x += 16)
    for (let z = Z0; z < Z1; z += 14) props.push({ kind: 'ceiling', position: v3(x + 8, z + 7, H), size: { x: 16, y: 0.3, z: 14 } });
  // pillars: central spine + along the back of the outer rows
  for (const x of [-16, -8, 0, 8, 16, 24]) props.push({ kind: 'pillar', position: v3(x, 0), size: { x: 0.8, y: H, z: 0.8 } });
  for (const x of [-12, -4, 4, 12, 20, 28]) {
    props.push({ kind: 'pillar', position: v3(x, 25.5), size: { x: 0.8, y: H, z: 0.8 } });
    props.push({ kind: 'pillar', position: v3(x, -25.5), size: { x: 0.8, y: H, z: 0.8 } });
  }
  // bays: centres x = 24 - 2.8k; rows at z = ±20.25 (outer) and ±7.75 (central)
  const target = { x: 24, z: -20.25 };
  const rng = mulberry32(808);
  for (let k = -1; k <= 15; k++) {
    const x = 24 - 2.8 * k;
    if (x > 28.5) continue;
    for (const z of [20.25, 7.75, -7.75, -20.25]) {
      if (Math.abs(x - target.x) < 0.1 && Math.abs(z - target.z) < 0.1) continue;
      const neighbour = Math.abs(z - target.z) < 0.1 && Math.abs(x - target.x) < 3;
      if (neighbour || rng() < 0.55) props.push(parkedCar(x, z, rng() < 0.5 ? 0 : Math.PI, pick8(rng)));
    }
  }
  return {
    id: 8,
    slug: 'underground-parking-garage',
    name: 'Underground Parking Garage',
    type: 'parking',
    difficulty: 'medium',
    description: 'A dim underground garage with pillars and low ceilings. Find the highlighted bay at the far end of the lower aisle.',
    objective: 'Navigate the garage and park in the highlighted bay',
    theme: 'underground-garage',
    indoor: true,
    start: { position: v3(-26, 24), rotationY: 0 },
    timeLimit: 120,
    parTime: 45,
    parkingSpot: {
      position: v3(target.x, target.z),
      rotationY: 0,
      width: 2.8,
      length: 5.5,
      positionTolerance: 0.6,
      angleTolerance: 0.2,
      allowReverseHeading: true,
      holdSeconds: 2,
    },
    roads: [floor],
    props,
    groundSize: 120,
    scoring: { base: 1500, timeBonusPerSecond: 15, collisionPenalty: 150, precisionBonus: 600 },
  };
}
function pick8(rng: () => number): string {
  return CAR_COLORS[Math.floor(rng() * CAR_COLORS.length) % CAR_COLORS.length];
}

// =============================================================== L9
function level9(): LevelDefinition {
  const yawOut = yawFromDir(1, 0); // bay faces the aisle (+x) => must reverse in
  const bay = { x: -6.5, z: -30 };
  const aisle: RoadSegment = { from: v2(0, 40), to: v2(0, -50), width: 12, surface: 'concrete', centerLine: false };
  const pad: RoadSegment = { from: v2(-4, -30), to: v2(-10, -30), width: 20, surface: 'concrete', centerLine: false };
  const props: PropDef[] = [
    parkedCar(bay.x, bay.z - 2.9, yawOut, '#2c3e50'),
    parkedCar(bay.x, bay.z + 2.9, yawOut, '#ecf0f1'),
    parkedCar(bay.x, bay.z - 5.8, yawOut, '#c0392b'),
    parkedCar(bay.x, bay.z + 5.8, yawOut, '#2980b9'),
    ...wallLine(v2(-11, -42), v2(-11, -18), 'wall', 2, 0.4, '#9da3a8', 6),
    ...wallLine(v2(7, 40), v2(7, -52), 'barrier', 1, 0.6, '#f1c40f', 4),
    ...wallLine(v2(-7, -54), v2(7, -54), 'barrier', 1, 0.6, '#f1c40f', 4),
  ];
  for (let z = 35; z >= 0; z -= 7) props.push({ kind: 'cone', position: v3(-5, z) }, { kind: 'cone', position: v3(5.5, z) });
  return {
    id: 9,
    slug: 'precision-parking-challenge',
    name: 'Precision Parking Challenge',
    type: 'parking',
    difficulty: 'hard',
    description: 'A tight bay between parked cars on the precision course. You must reverse in — nose-in does not count. Max 2 collisions.',
    objective: 'Reverse into the tight bay and hold for 3 s',
    theme: 'precision-course',
    start: { position: v3(0, 25), rotationY: 0 },
    timeLimit: 120,
    parTime: 50,
    maxCollisions: 2,
    parkingSpot: {
      position: v3(bay.x, bay.z),
      rotationY: yawOut,
      width: 2.5,
      length: 5,
      positionTolerance: 0.35,
      angleTolerance: 0.1,
      allowReverseHeading: false,
      holdSeconds: 3,
    },
    roads: [aisle, pad],
    props,
    groundSize: 160,
    scoring: { base: 2000, timeBonusPerSecond: 20, collisionPenalty: 250, precisionBonus: 1000 },
  };
}

// =============================================================== L10
function level10(): LevelDefinition {
  const deck: RoadSegment = { from: v2(0, 60), to: v2(0, -60), width: 60, surface: 'concrete', centerLine: false };
  const lane: RoadSegment = { from: v2(0, 58), to: v2(0, -2), width: 10, surface: 'asphalt', centerLine: false };
  const props: PropDef[] = [...perimeter(-30, 30, -62, 62, 'wall', 1.2, 0.5, '#b0b6bb')];
  props.push(...wallLine(v2(-5.5, 46), v2(-5.5, 0), 'barrier', 1, 0.6, '#e74c3c', 4));
  props.push(...wallLine(v2(5.5, 46), v2(5.5, 0), 'barrier', 1, 0.6, '#e74c3c', 4));
  [36, 28, 20, 12, 4].forEach((z, i) => {
    const x = i % 2 === 0 ? -2 : 2;
    props.push({ kind: 'cone', position: v3(x, z), dynamic: true }, { kind: 'cone', position: v3(x * 1.6, z), dynamic: true });
  });
  const bay = { x: 10, z: -50 };
  for (const dx of [-5.4, -2.7, 2.7, 5.4]) props.push(parkedCar(bay.x + dx, bay.z, 0, CAR_COLORS[Math.round(dx * 10 + 60) % CAR_COLORS.length]));
  const traffic: MovingObstacleDef[] = [
    { path: [v3(-24, -10), v3(24, -10)], speed: 4, size: { x: 1.8, y: 1.4, z: 3.6 }, color: '#f39c12', loop: false, phase: 0.2 },
    { path: [v3(24, -22), v3(-24, -22)], speed: 5, size: { x: 1.8, y: 1.4, z: 3.6 }, color: '#16a085', loop: false, phase: 0.6 },
    { path: [v3(-24, -38), v3(24, -38)], speed: 3.5, size: { x: 1.8, y: 1.4, z: 3.6 }, color: '#8e44ad', loop: false, phase: 0.0 },
  ];
  return {
    id: 10,
    slug: 'ultimate-parking-challenge',
    name: 'Ultimate Parking Challenge',
    type: 'parking',
    difficulty: 'extreme',
    description: 'A rooftop gauntlet: thread the cone slalom, dodge the moving carts and park in a razor-tight bay. One touch and it is over.',
    objective: 'Slalom, dodge the carts, park perfectly — zero collisions',
    theme: 'rooftop-ultimate',
    start: { position: v3(0, 54), rotationY: 0 },
    timeLimit: 75,
    parTime: 40,
    maxCollisions: 0,
    parkingSpot: {
      position: v3(bay.x, bay.z),
      rotationY: 0,
      width: 2.4,
      length: 5,
      positionTolerance: 0.3,
      angleTolerance: 0.08,
      allowReverseHeading: true,
      holdSeconds: 3,
    },
    roads: [deck, lane],
    props,
    traffic,
    groundSize: 200,
    scoring: { base: 3000, timeBonusPerSecond: 25, collisionPenalty: 500, precisionBonus: 1500 },
  };
}

export const LEVELS: LevelDefinition[] = [level1(), level2(), level3(), level4(), level5(), level6(), level7(), level8(), level9(), level10()];

export function getLevel(id: number): LevelDefinition {
  const lvl = LEVELS.find((l) => l.id === id);
  if (!lvl) throw new Error(`Unknown level id ${id}`);
  return lvl;
}
