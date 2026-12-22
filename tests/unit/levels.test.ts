import { describe, expect, it } from 'vitest';
import catalog from '../../shared/levelCatalog.json';
import { LEVELS, getLevel } from '../../client/src/game/levels/levels';
import { LevelRuntime, angleDiff } from '../../client/src/game/levels/LevelRuntime';
import { distPointSeg, pointRectDistance, propRect, rectsOverlap } from '../../client/src/game/levels/builders';
import type { LevelDefinition, VehicleState } from '../../client/src/game/types';

function car(x: number, z: number, yaw: number, forwardSpeed = 0): VehicleState {
  return {
    position: { x, y: 0.5, z },
    rotationY: yaw,
    velocity: { x: 0, y: 0, z: 0 },
    forwardSpeed,
    speedKmh: Math.abs(forwardSpeed) * 3.6,
    gear: '1',
    rpm: 1000,
    steering: 0,
    throttle: 0,
    brake: 0,
    handbrake: false,
    wheelsOnGround: 4,
  };
}

const solidProps = (l: LevelDefinition) => l.props.filter((p) => p.kind !== 'ceiling');
const races = LEVELS.filter((l) => l.type === 'race');

describe('level definitions', () => {
  it('has exactly 10 levels matching the catalog', () => {
    expect(LEVELS).toHaveLength(10);
    for (const entry of catalog) {
      const l = getLevel(entry.id);
      expect(l.slug).toBe(entry.slug);
      expect(l.name).toBe(entry.name);
      expect(l.type).toBe(entry.type);
      expect(l.difficulty).toBe(entry.difficulty);
      expect(l.objective.length).toBeGreaterThan(5);
      expect(l.description.length).toBeGreaterThan(20);
      expect(l.timeLimit).toBeGreaterThan(l.parTime);
    }
    expect(() => getLevel(99)).toThrow();
  });

  it('race levels have roads covering every checkpoint and gates ahead of the start', () => {
    for (const l of races) {
      const cps = l.checkpoints ?? [];
      expect(cps.length, `L${l.id}`).toBeGreaterThanOrEqual(4);
      expect(l.roads.length).toBeGreaterThan(0);
      for (const cp of cps) {
        const onRoad = l.roads.some((r) => distPointSeg(cp.position.x, cp.position.z, r.from, r.to) <= r.width / 2);
        expect(onRoad, `L${l.id} cp on road`).toBe(true);
        expect(cp.width).toBeLessThanOrEqual(Math.max(...l.roads.map((r) => r.width)) + 0.01);
      }
      const s = l.start;
      const fx = -Math.sin(s.rotationY);
      const fz = -Math.cos(s.rotationY);
      const dx = cps[0].position.x - s.position.x;
      const dz = cps[0].position.z - s.position.z;
      const d = Math.hypot(dx, dz);
      expect((dx * fx + dz * fz) / d, `L${l.id} cp0 ahead`).toBeGreaterThan(0.7);
      expect(angleDiff(cps[0].rotationY, s.rotationY)).toBeLessThan(0.5);
      // start on road
      expect(l.roads.some((r) => distPointSeg(s.position.x, s.position.z, r.from, r.to) <= r.width / 2)).toBe(true);
    }
  });

  it('start is clear of props; props stay ≥3 m from checkpoints', () => {
    for (const l of LEVELS) {
      for (const p of solidProps(l)) {
        const r = propRect(p);
        expect(pointRectDistance(l.start.position.x, l.start.position.z, r), `L${l.id} start vs ${p.kind}`).toBeGreaterThan(1.5);
        for (const cp of l.checkpoints ?? []) {
          expect(pointRectDistance(cp.position.x, cp.position.z, r), `L${l.id} cp vs ${p.kind}`).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });

  it('parking levels have a clear parking bay', () => {
    for (const l of LEVELS.filter((x) => x.type === 'parking')) {
      const spot = l.parkingSpot!;
      expect(spot, `L${l.id}`).toBeDefined();
      const bay = { cx: spot.position.x, cz: spot.position.z, hx: spot.width / 2, hz: spot.length / 2, yaw: spot.rotationY };
      for (const p of solidProps(l)) expect(rectsOverlap(bay, propRect(p)), `L${l.id} bay vs ${p.kind}`).toBe(false);
      expect(spot.width).toBeGreaterThan(1.9);
      expect(spot.length).toBeGreaterThan(4.4);
    }
    expect(getLevel(8).indoor).toBe(true);
    expect(getLevel(8).props.some((p) => p.kind === 'ceiling')).toBe(true);
    expect(getLevel(9).parkingSpot!.allowReverseHeading).toBe(false);
    expect(getLevel(10).maxCollisions).toBe(0);
    expect(getLevel(10).props.some((p) => p.kind === 'cone' && p.dynamic)).toBe(true);
    expect((getLevel(10).traffic ?? []).length).toBeGreaterThan(0);
  });

  it('L5 is harder than L1–L4', () => {
    const l5 = getLevel(5);
    const minGate = (l: LevelDefinition) => Math.min(...(l.checkpoints ?? []).map((c) => c.width));
    const ratio = (l: LevelDefinition) => l.timeLimit / l.parTime;
    for (const id of [1, 2, 3, 4]) {
      const l = getLevel(id);
      expect(l5.laps ?? 1).toBeGreaterThan(l.laps ?? 1);
      expect(minGate(l5)).toBeLessThan(minGate(l));
      expect(ratio(l5)).toBeLessThan(ratio(l));
    }
    expect(l5.maxCollisions).toBe(3);
    expect((l5.traffic ?? []).length).toBeGreaterThan(0);
    expect((getLevel(4).traffic ?? []).length).toBeGreaterThan(0);
  });
});

describe('LevelRuntime – race', () => {
  function driveThrough(rt: LevelRuntime, l: LevelDefinition) {
    for (const cp of l.checkpoints!) {
      const fx = -Math.sin(cp.rotationY);
      const fz = -Math.cos(cp.rotationY);
      for (const off of [-6, -3, 0, 3]) rt.update(1 / 60, car(cp.position.x + fx * off, cp.position.z + fz * off, cp.rotationY, 40));
    }
  }

  it('completes after all checkpoints with lap counting', () => {
    const l = getLevel(2);
    const rt = new LevelRuntime(l);
    rt.start();
    const n = l.checkpoints!.length;
    expect(rt.snapshot().checkpointCount).toBe(n);
    driveThrough(rt, l);
    let s = rt.snapshot();
    expect(s.status).toBe('running');
    expect(s.lap).toBe(2);
    expect(s.checkpointIndex).toBe(0);
    driveThrough(rt, l);
    s = rt.snapshot();
    expect(s.status).toBe('completed');
    const res = rt.getResult()!;
    expect(res.completed).toBe(true);
    expect(res.score).toBeGreaterThan(l.scoring.base);
    expect(res.stars).toBe(3);
    expect(res.devAssisted).toBeUndefined();
  });

  it('enforces checkpoint order and ignores far-off positions', () => {
    const l = getLevel(1);
    const rt = new LevelRuntime(l);
    rt.start();
    const cp2 = l.checkpoints![2];
    rt.update(0.016, car(cp2.position.x, cp2.position.z, cp2.rotationY, 20));
    expect(rt.snapshot().checkpointIndex).toBe(0);
    const cp0 = l.checkpoints![0];
    // outside lateral half-width + 0.5
    const rx = Math.cos(cp0.rotationY);
    const rz = -Math.sin(cp0.rotationY);
    const off = cp0.width / 2 + 1;
    rt.update(0.016, car(cp0.position.x + rx * off, cp0.position.z + rz * off, cp0.rotationY, 20));
    expect(rt.snapshot().checkpointIndex).toBe(0);
    rt.update(0.016, car(cp0.position.x, cp0.position.z, cp0.rotationY, 20));
    expect(rt.snapshot().checkpointIndex).toBe(1);
    expect(rt.snapshot().message).toContain('Checkpoint 2/');
    expect(rt.getRespawn().position.x).toBeCloseTo(cp0.position.x);
  });

  it('does not update before start, fails on timeout and on too many collisions', () => {
    const l = getLevel(5);
    const rt = new LevelRuntime(l);
    const before = rt.update(1, car(0, 0, 0));
    expect(before.status).toBe('ready');
    expect(before.elapsed).toBe(0);
    rt.start();
    for (let t = 0; t < l.timeLimit + 1; t += 0.25) rt.update(0.25, car(500, 500, 0));
    expect(rt.snapshot().status).toBe('failed');
    expect(rt.snapshot().failReason).toBe("Time's up!");
    expect(rt.getResult()!.score).toBe(0);
    expect(rt.getResult()!.stars).toBe(0);

    const rt2 = new LevelRuntime(l);
    rt2.start();
    for (let i = 0; i < 3; i++) rt2.registerCollision();
    expect(rt2.snapshot().status).toBe('running');
    rt2.registerCollision();
    expect(rt2.snapshot().status).toBe('failed');
    expect(rt2.getResult()!.failReason).toBe('Too many collisions');
  });

  it('skipToCheckpoint and forceComplete', () => {
    const l = getLevel(3);
    const rt = new LevelRuntime(l);
    rt.start();
    rt.skipToCheckpoint(3);
    expect(rt.snapshot().checkpointIndex).toBe(3);
    expect(rt.getRespawn().position.x).toBeCloseTo(l.checkpoints![2].position.x);
    rt.forceComplete();
    expect(rt.snapshot().status).toBe('completed');
    expect(rt.getResult()!.devAssisted).toBe(true);
  });
});

describe('LevelRuntime – parking', () => {
  it('completes after holding still in the bay', () => {
    const l = getLevel(6);
    const spot = l.parkingSpot!;
    const rt = new LevelRuntime(l);
    rt.start();
    for (let i = 0; i < 60; i++) rt.update(1 / 60, car(spot.position.x, spot.position.z, spot.rotationY, 0));
    let s = rt.snapshot();
    expect(s.parking!.inSpot && s.parking!.aligned && s.parking!.stopped).toBe(true);
    expect(s.parking!.holdProgress).toBeCloseTo(0.5, 1);
    expect(s.status).toBe('running');
    for (let i = 0; i < 70; i++) rt.update(1 / 60, car(spot.position.x, spot.position.z, spot.rotationY, 0));
    s = rt.snapshot();
    expect(s.status).toBe('completed');
    expect(rt.getResult()!.stars).toBe(3);
    expect(rt.getResult()!.score).toBeGreaterThan(l.scoring.base);
  });

  it('accepts reverse heading only when allowed', () => {
    const l6 = getLevel(6);
    const rt = new LevelRuntime(l6);
    rt.start();
    const s6 = l6.parkingSpot!;
    for (let i = 0; i < 200; i++) rt.update(1 / 60, car(s6.position.x, s6.position.z, s6.rotationY + Math.PI, 0));
    expect(rt.snapshot().status).toBe('completed');

    const l9 = getLevel(9);
    const s9 = l9.parkingSpot!;
    const rt9 = new LevelRuntime(l9);
    rt9.start();
    for (let i = 0; i < 400; i++) rt9.update(1 / 60, car(s9.position.x, s9.position.z, s9.rotationY + Math.PI, 0));
    expect(rt9.snapshot().status).toBe('running');
    expect(rt9.snapshot().parking!.aligned).toBe(false);
  });

  it('moving or misaligned car does not complete', () => {
    const l = getLevel(7);
    const spot = l.parkingSpot!;
    const rt = new LevelRuntime(l);
    rt.start();
    for (let i = 0; i < 300; i++) rt.update(1 / 60, car(spot.position.x, spot.position.z, spot.rotationY, 2));
    expect(rt.snapshot().status).toBe('running');
    expect(rt.snapshot().parking!.stopped).toBe(false);
    for (let i = 0; i < 300; i++) rt.update(1 / 60, car(spot.position.x, spot.position.z, spot.rotationY + 0.4, 0));
    expect(rt.snapshot().status).toBe('running');
    expect(rt.snapshot().parking!.aligned).toBe(false);
    expect(rt.snapshot().parking!.holdProgress).toBe(0);
    for (let i = 0; i < 300; i++) rt.update(1 / 60, car(spot.position.x + 5, spot.position.z, spot.rotationY, 0));
    expect(rt.snapshot().parking!.inSpot).toBe(false);
    expect(rt.snapshot().status).toBe('running');
  });

  it('first collision fails L10; forceComplete is dev-assisted', () => {
    const rt = new LevelRuntime(getLevel(10));
    rt.start();
    rt.registerCollision();
    expect(rt.snapshot().status).toBe('failed');

    const rt2 = new LevelRuntime(getLevel(8));
    rt2.start();
    rt2.forceComplete();
    const r = rt2.getResult()!;
    expect(r.completed).toBe(true);
    expect(r.devAssisted).toBe(true);
    expect(r.score).toBeGreaterThan(0);
    // further updates are no-ops
    const s = rt2.update(1, car(0, 0, 0));
    expect(s.status).toBe('completed');
  });
});
