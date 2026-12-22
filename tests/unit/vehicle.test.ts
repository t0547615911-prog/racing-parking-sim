import { describe, it, expect, beforeAll } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import { Vehicle, RIDE_HEIGHT } from '../../client/src/game/engine/Vehicle';

const DT = 1 / 60;

function makeWorld() {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  // flat ground, top surface at y = 0
  world.createCollider(RAPIER.ColliderDesc.cuboid(2000, 0.5, 2000).setTranslation(0, -0.5, 0).setFriction(1));
  const v = new Vehicle(world, { x: 0, y: 0, z: 0 }, 0);
  return { world, v };
}

function run(world: RAPIER.World, v: Vehicle, seconds: number, onStep?: (t: number) => void) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    onStep?.(i * DT);
    v.step(DT);
    world.step();
  }
}

function settle(world: RAPIER.World, v: Vehicle) {
  run(world, v, 1.5);
}

describe('Vehicle', () => {
  beforeAll(async () => {
    await RAPIER.init();
  });

  it('settles on its wheels at ride height, upright', () => {
    const { world, v } = makeWorld();
    settle(world, v);
    const s = v.getState();
    const chassisY = v.getChassisPosition().y;
    console.log('settled chassis y', chassisY.toFixed(3), 'wheels', s.wheelsOnGround);
    expect(s.wheelsOnGround).toBe(4);
    expect(Math.abs(chassisY - RIDE_HEIGHT)).toBeLessThan(0.06);
    expect(Math.abs(s.position.y)).toBeLessThan(0.06);
    expect(s.speedKmh).toBeLessThan(0.5);
    world.free();
  });

  it('accelerates: >60 km/h after 5 s, 0-100 ~6 s, top speed ~180, stays upright', () => {
    const { world, v } = makeWorld();
    settle(world, v);
    v.setInput({ throttle: 1 });
    let t100 = -1;
    let t = 0;
    run(world, v, 5, () => {
      t += DT;
      if (t100 < 0 && v.getState().speedKmh >= 100) t100 = t;
    });
    const at5 = v.getState().speedKmh;
    run(world, v, 40, () => {
      t += DT;
      if (t100 < 0 && v.getState().speedKmh >= 100) t100 = t;
    });
    const top = v.getState().speedKmh;
    console.log(`5s: ${at5.toFixed(1)} km/h, 0-100: ${t100.toFixed(2)} s, top: ${top.toFixed(1)} km/h, gear ${v.getState().gear} rpm ${v.getState().rpm}`);
    expect(at5).toBeGreaterThan(60);
    expect(t100).toBeGreaterThan(4);
    expect(t100).toBeLessThan(8);
    expect(top).toBeGreaterThan(165);
    expect(top).toBeLessThan(195);
    expect(v.getUp().y).toBeGreaterThan(0.95);
    expect(v.getState().gear).toBe('5');
    // still heading straight along -Z (yaw ~0)
    expect(Math.abs(v.getState().rotationY)).toBeLessThan(0.05);
    expect(v.getState().position.z).toBeLessThan(-100);
    world.free();
  });

  it('brakes to a stop, then S engages reverse (~25 km/h max)', () => {
    const { world, v } = makeWorld();
    settle(world, v);
    v.setInput({ throttle: 1 });
    run(world, v, 4);
    const before = v.getState().speedKmh;
    v.setInput({ throttle: 0, brake: 1 });
    let stopT = -1;
    let t = 0;
    run(world, v, 3, () => {
      t += DT;
      if (stopT < 0 && v.getState().forwardSpeed < 0.5) stopT = t;
    });
    console.log(`brake from ${before.toFixed(1)} km/h stopped (<0.5 m/s) after ${stopT.toFixed(2)} s`);
    expect(stopT).toBeGreaterThan(0);
    expect(stopT).toBeLessThan(3);
    // keep holding S -> reverse
    run(world, v, 6);
    const s = v.getState();
    console.log(`reverse: fwdSpeed ${s.forwardSpeed.toFixed(2)} m/s (${s.speedKmh.toFixed(1)} km/h) gear ${s.gear}`);
    expect(s.forwardSpeed).toBeLessThan(-3);
    expect(s.speedKmh).toBeLessThan(28);
    expect(s.speedKmh).toBeGreaterThan(18);
    expect(s.gear).toBe('R');
    // W while reversing brakes first, then drives forward
    v.setInput({ brake: 0, throttle: 1 });
    run(world, v, 3);
    expect(v.getState().forwardSpeed).toBeGreaterThan(1);
    expect(v.getUp().y).toBeGreaterThan(0.95);
    world.free();
  });

  it('coasts down when throttle released', () => {
    const { world, v } = makeWorld();
    settle(world, v);
    v.setInput({ throttle: 1 });
    run(world, v, 5);
    const a = v.getState().speedKmh;
    v.setInput({ throttle: 0 });
    run(world, v, 3);
    const b = v.getState().speedKmh;
    run(world, v, 60);
    const c = v.getState().speedKmh;
    console.log(`coast: ${a.toFixed(1)} -> ${b.toFixed(1)} (3s) -> ${c.toFixed(2)} km/h (63s)`);
    expect(b).toBeLessThan(a - 5);
    expect(c).toBeLessThan(1);
    world.free();
  });

  it('+steer (right) decreases yaw (clockwise from above) and moves the car toward +X', () => {
    const { world, v } = makeWorld();
    settle(world, v);
    v.setInput({ throttle: 0.5 });
    run(world, v, 2);
    v.setInput({ throttle: 0.3, steer: 1 });
    run(world, v, 1.5);
    const s = v.getState();
    console.log(`steer right: yaw ${s.rotationY.toFixed(3)} rad, x ${s.position.x.toFixed(2)}, steering ${s.steering.toFixed(2)}`);
    expect(s.rotationY).toBeLessThan(-0.2);
    expect(s.position.x).toBeGreaterThan(0.5);
    expect(s.steering).toBeCloseTo(1, 1);
    expect(v.getUp().y).toBeGreaterThan(0.9);
    world.free();
  });

  it('-steer (left) increases yaw', () => {
    const { world, v } = makeWorld();
    settle(world, v);
    v.setInput({ throttle: 0.5 });
    run(world, v, 2);
    v.setInput({ throttle: 0.3, steer: -1 });
    run(world, v, 1.5);
    expect(v.getState().rotationY).toBeGreaterThan(0.2);
    world.free();
  });

  it('does not roll over in a hard high-speed turn or handbrake slide', () => {
    const { world, v } = makeWorld();
    settle(world, v);
    v.setInput({ throttle: 1 });
    run(world, v, 9);
    const sp = v.getState().speedKmh;
    v.setInput({ throttle: 1, steer: 1 });
    let minUp = 1;
    run(world, v, 4, () => (minUp = Math.min(minUp, v.getUp().y)));
    v.setInput({ throttle: 0, steer: -1, handbrake: true });
    run(world, v, 2, () => (minUp = Math.min(minUp, v.getUp().y)));
    console.log(`hard turn from ${sp.toFixed(0)} km/h: min up.y ${minUp.toFixed(3)}, wheels ${v.getState().wheelsOnGround}`);
    expect(minUp).toBeGreaterThan(0.8);
    world.free();
  });

  it('assists: full-lock turn at speed neither spins nor slides, steering eases in', () => {
    const { world, v } = makeWorld();
    settle(world, v);
    // key tap: after 0.05 s the wheel has barely moved (no twitch), after 0.7 s it is at full lock
    v.setInput({ steer: 1 });
    run(world, v, 0.05);
    const tap = v.getState().steering;
    run(world, v, 0.65);
    const lock = v.getState().steering;
    v.setInput({ steer: 0 });
    run(world, v, 0.6);
    const centred = v.getState().steering;
    expect(tap).toBeGreaterThan(0);
    expect(tap).toBeLessThan(0.12);
    expect(lock).toBeGreaterThan(0.97);
    expect(Math.abs(centred)).toBeLessThan(0.02);
    // full lock at ~120 km/h, throttle pinned, then a sudden flick the other way
    v.setInput({ throttle: 1 });
    run(world, v, 8);
    const sp = v.getState().speedKmh;
    let maxSlip = 0;
    let maxYawRate = 0;
    let lastYaw = v.getState().rotationY;
    const watch = () => {
      const s = v.getState();
      const r = { x: Math.cos(s.rotationY), z: -Math.sin(s.rotationY) };
      const lat = s.velocity.x * r.x + s.velocity.z * r.z;
      maxSlip = Math.max(maxSlip, Math.abs(Math.atan2(lat, Math.max(Math.abs(s.forwardSpeed), 1))));
      let d = s.rotationY - lastYaw;
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      maxYawRate = Math.max(maxYawRate, Math.abs(d) / DT);
      lastYaw = s.rotationY;
    };
    v.setInput({ throttle: 1, steer: 1 });
    run(world, v, 3, watch);
    const yawAfterRight = v.getState().rotationY;
    v.setInput({ throttle: 1, steer: -1 });
    run(world, v, 3, watch);
    const s = v.getState();
    console.log(`assist: from ${sp.toFixed(0)} km/h, max slip ${(maxSlip * 57.3).toFixed(1)} deg, max yaw rate ${maxYawRate.toFixed(2)} rad/s, end ${s.speedKmh.toFixed(0)} km/h`);
    expect(yawAfterRight).toBeLessThan(-0.5); // it does turn
    expect(maxSlip).toBeLessThan(0.14); // < 8 deg sideslip: no slide
    expect(maxYawRate).toBeLessThan(1.2); // no spin
    expect(s.speedKmh).toBeGreaterThan(80); // and it does not scrub its speed away
    expect(v.getUp().y).toBeGreaterThan(0.95);
    world.free();
  });

  it('low-speed control: a short throttle tap creeps, reverse is gentle, full lock gives a tight circle', () => {
    const { world, v } = makeWorld();
    settle(world, v);
    v.setInput({ throttle: 1 });
    run(world, v, 0.2);
    v.setInput({ throttle: 0 });
    const tapKmh = v.getState().speedKmh;
    run(world, v, 4);
    const rolled = Math.abs(v.getState().position.z);
    v.setInput({ brake: 1 });
    run(world, v, 0.5);
    const revKmh = v.getState().speedKmh;
    // tight circle at parking speed
    v.setInput({ brake: 0, throttle: 0 });
    run(world, v, 3);
    v.setInput({ throttle: 0.35, steer: 1 });
    run(world, v, 2);
    const y0 = v.getState().rotationY;
    const kmh = v.getState().speedKmh;
    run(world, v, 1);
    let dyaw = Math.abs(v.getState().rotationY - y0);
    if (dyaw > Math.PI) dyaw = Math.PI * 2 - dyaw;
    const radius = v.getState().speedKmh / 3.6 / Math.max(dyaw, 1e-3);
    console.log(`creep: tap 0.2s -> ${tapKmh.toFixed(1)} km/h, rolled ${rolled.toFixed(2)} m; reverse 0.5s -> ${revKmh.toFixed(1)} km/h; circle at ${kmh.toFixed(0)} km/h radius ${radius.toFixed(1)} m`);
    expect(tapKmh).toBeLessThan(2.5);
    expect(rolled).toBeLessThan(1.5);
    expect(revKmh).toBeLessThan(5);
    expect(radius).toBeLessThan(9);
    world.free();
  });

  it('teleport places the car upright and stopped at ground-level position + yaw', () => {
    const { world, v } = makeWorld();
    settle(world, v);
    v.setInput({ throttle: 1 });
    run(world, v, 2);
    v.setInput({ throttle: 0 });
    v.teleport({ x: 10, y: 0, z: 20 }, Math.PI / 2);
    run(world, v, 1);
    const s = v.getState();
    expect(s.position.x).toBeCloseTo(10, 0);
    expect(s.position.z).toBeCloseTo(20, 0);
    expect(s.rotationY).toBeCloseTo(Math.PI / 2, 1);
    expect(s.speedKmh).toBeLessThan(1);
    world.free();
  });

  it('held vehicle ignores input', () => {
    const { world, v } = makeWorld();
    settle(world, v);
    v.setHeld(true);
    v.setInput({ throttle: 1, steer: 1 });
    run(world, v, 2);
    expect(v.getState().speedKmh).toBeLessThan(0.5);
    v.setHeld(false);
    run(world, v, 2);
    expect(v.getState().speedKmh).toBeGreaterThan(10);
    world.free();
  });
});
