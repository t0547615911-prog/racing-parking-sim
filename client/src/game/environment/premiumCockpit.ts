/**
 * Cockpit selector: the premium R8-RS-inspired interior (`../premium`) is the default.
 * If it fails to build (e.g. very old WebGL driver), the sculpted cockpit in `./cockpit.ts`
 * is used instead. Both implement the same CockpitRig contract.
 */
import type { GraphicsQuality } from '../types';
import type { CockpitRig } from '../contracts';
import { createCockpit as createPremium } from '../premium/adapter';
import { preloadCockpitFonts } from '../premium/fonts';
import { createCockpit as createSculpted } from './cockpit';

void preloadCockpitFonts().catch(() => undefined);

export function createCockpit(quality: GraphicsQuality): CockpitRig {
  try {
    // Game.ts already passes a steering-WHEEL angle in radians (steerAngle·5 + steering·1.4): pass 1:1.
    return createPremium(quality, { gameSteerFactor: 1, steeringRatio: 1 });
  } catch (e) {
    console.warn('[cockpit] premium cockpit failed, using sculpted cockpit', e);
    return createSculpted(quality);
  }
}
