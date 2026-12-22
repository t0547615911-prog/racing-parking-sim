import type { LevelDefinition } from '../game/types';
import { useSnapshot } from './snapshotStore';
import { ControlsSheet } from './screens/Menus';
import { KMH_TO_MPH, clamp, formatTime, num } from './util';

const R = 84;
const CIRC = 2 * Math.PI * R;
const ARC = CIRC * 0.75; // 270° sweep

export function Hud({ level, speedUnit }: { level: LevelDefinition; speedUnit: 'kmh' | 'mph' }) {
  const snap = useSnapshot();
  const v = snap?.vehicle;
  const o = snap?.objective;

  const kmh = Math.abs(num(v?.speedKmh, 0));
  const speed = speedUnit === 'mph' ? kmh * KMH_TO_MPH : kmh;
  const speedInt = Math.max(0, Math.round(speed));
  const maxSpeed = speedUnit === 'mph' ? 150 : 240;
  const frac = clamp(speed / maxSpeed, 0, 1);
  const rpmFrac = clamp(num(v?.rpm, 0) / 7000, 0, 1);

  const elapsed = num(o?.elapsed, 0);
  const timeLeft = o?.timeLeft ?? (level.timeLimit > 0 ? level.timeLimit : null);
  const critical = timeLeft != null && timeLeft < 10;
  const isRace = level.type === 'race';
  const cpCount = num(o?.checkpointCount, level.checkpoints?.length ?? 0);
  const cpIndex = clamp(num(o?.checkpointIndex, 0), 0, cpCount);
  const laps = Math.max(1, num(o?.laps, level.laps ?? 1));
  const lap = clamp(num(o?.lap, 1), 1, laps);
  const collisions = num(o?.collisions, 0);
  const maxCol = level.maxCollisions;
  const parking = o?.parking;

  return (
    <div className="hud" data-testid="hud">
      {/* top-left: timing */}
      <div className="hud-box hud-tl">
        <div className="hud-row">
          <span className="hud-lbl">TIME</span>
          <span className="hud-val mono" data-testid="hud-timer">
            {formatTime(elapsed)}
          </span>
        </div>
        {timeLeft != null && (
          <div className={`hud-row hud-time-left${critical ? ' critical' : ''}`}>
            <span className="hud-lbl">LEFT</span>
            <span className="hud-val mono">{formatTime(timeLeft)}</span>
          </div>
        )}
        {isRace && (
          <>
            <div className="hud-row">
              <span className="hud-lbl">CP</span>
              <span className="hud-val mono" data-testid="hud-checkpoints">
                {cpIndex}/{cpCount}
              </span>
            </div>
            <div className="hud-row">
              <span className="hud-lbl">LAP</span>
              <span className="hud-val mono hud-lap">
                Lap {lap}/{laps}
              </span>
            </div>
          </>
        )}
      </div>

      {/* top-center: objective */}
      <div className="hud-objective" data-testid="hud-objective">
        {o?.message || level.objective}
      </div>

      {/* top-right: score + collisions */}
      <div className="hud-box hud-tr">
        <div className="hud-row">
          <span className="hud-lbl">SCORE</span>
          <span className="hud-val mono hud-score" data-testid="hud-score">
            {Math.round(num(o?.score, 0))}
          </span>
        </div>
        <div className={`hud-row${maxCol != null && collisions >= maxCol ? ' danger' : ''}`}>
          <span className="hud-lbl">HITS</span>
          <span className="hud-val mono" data-testid="hud-collisions">
            {maxCol != null ? `${collisions}/${maxCol}` : collisions}
          </span>
        </div>
      </div>

      {/* bottom-left: parking assist + hint */}
      <div className="hud-bl">
        {!isRace && (
          <div className="hud-box hud-parking" data-testid="hud-parking">
            <div className="hud-parking-title">PARKING ASSIST</div>
            <div className="hud-parking-nums">
              <div>
                <span className="hud-lbl">DIST</span>
                <span className="hud-val mono">{num(parking?.distance, 0).toFixed(2)} m</span>
              </div>
              <div>
                <span className="hud-lbl">ANGLE</span>
                <span className="hud-val mono">
                  {((num(parking?.angleError, 0) * 180) / Math.PI).toFixed(1)}°
                </span>
              </div>
            </div>
            <div className="chips">
              <span className={`chip${parking?.inSpot ? ' on' : ''}`}>In bay</span>
              <span className={`chip${parking?.aligned ? ' on' : ''}`}>Aligned</span>
              <span className={`chip${parking?.stopped ? ' on' : ''}`}>Stopped</span>
            </div>
            <div className="hold-bar">
              <div
                className="hold-bar-fill"
                style={{ width: `${clamp(num(parking?.holdProgress, 0), 0, 1) * 100}%` }}
              />
            </div>
          </div>
        )}
        <div className="hud-hint">
          <ControlsSheet compact />
        </div>
      </div>

      {/* bottom-right: speedo */}
      <div className="hud-speedo">
        <svg viewBox="0 0 200 200" className="gauge">
          <defs>
            <linearGradient id="gaugeGrad" x1="0" y1="1" x2="1" y2="0">
              <stop offset="0%" stopColor="#19e3ff" />
              <stop offset="70%" stopColor="#19e3ff" />
              <stop offset="100%" stopColor="#ff3355" />
            </linearGradient>
          </defs>
          <circle
            cx="100"
            cy="100"
            r={R}
            className="gauge-track"
            strokeDasharray={`${ARC} ${CIRC}`}
            transform="rotate(135 100 100)"
          />
          <circle
            cx="100"
            cy="100"
            r={R}
            className="gauge-value"
            stroke="url(#gaugeGrad)"
            strokeDasharray={`${ARC * frac} ${CIRC}`}
            transform="rotate(135 100 100)"
          />
          <circle
            cx="100"
            cy="100"
            r={R - 14}
            className="gauge-rpm"
            strokeDasharray={`${ARC * 0.92 * rpmFrac} ${CIRC}`}
            transform="rotate(135 100 100)"
          />
        </svg>
        <div className="speedo-center">
          <span className="speed-num" data-testid="hud-speed">
            {speedInt}
          </span>
          <span className="speed-unit">{speedUnit === 'mph' ? 'MPH' : 'KM/H'}</span>
          <span className="gear" data-testid="hud-gear">
            {v?.gear ?? 'N'}
          </span>
        </div>
      </div>
    </div>
  );
}
