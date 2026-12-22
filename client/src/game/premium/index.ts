/**
 * Premium cockpit package — public entry point.
 * Depends only on `three` (>= 0.170; developed against 0.188). No game imports.
 */
export { createCockpit, telemetryFromVehicle } from './adapter';
export type { CockpitRigLike, PremiumCockpitRig, GameCockpitOptions, VehicleStateLike, TelemetryExtras } from './adapter';
export { PremiumCockpit } from './cockpit/PremiumCockpit';
export type { PremiumCockpitOptions } from './cockpit/PremiumCockpit';
export { SteeringWheel } from './cockpit/SteeringWheel';
export { VirtualCockpitDisplay } from './display/VirtualCockpitDisplay';
export type { DisplayLayout } from './display/VirtualCockpitDisplay';
export { CockpitMaterials, TRIM_PRESETS, PAINT_PRESETS } from './materials/library';
export { SkyEnvironment, LIGHTING } from './lighting/SkyEnvironment';
export type { TimeOfDay } from './lighting/SkyEnvironment';
export { CockpitPostFX } from './post/PostFX';
export { DriverHead } from './camera/DriverHead';
export { EngineAudio } from './audio/EngineAudio';
export { preloadCockpitFonts } from './fonts';
export * from './types';
