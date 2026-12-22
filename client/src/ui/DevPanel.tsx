import { useState } from 'react';
import type { MouseEvent } from 'react';
import type { GameController, LevelDefinition } from '../game/types';
import { useSnapshot } from './snapshotStore';
import { DEV_TOOLS_AVAILABLE } from '../devtools/flags';
import { safe } from './util';

interface DevPanelProps {
  game: GameController | null;
  level: LevelDefinition | null;
  screen: string;
  onLoadLevel(id: number): void;
  onResetLevel(): void;
  prevId: number | null;
  nextId: number | null;
}

/** Developer panel. Rendered by App only when DEV_TOOLS_AVAILABLE && dev mode is active. */
export function DevPanel(p: DevPanelProps) {
  const [open, setOpen] = useState(true);
  const [physicsDebug, setPhysicsDebug] = useState(false);
  const snap = useSnapshot();
  if (!DEV_TOOLS_AVAILABLE) return null;

  const dev = p.game?.dev ?? null;
  const inLevel = p.screen === 'playing' || p.screen === 'result' || p.screen === 'loading';
  const isRace = p.level?.type === 'race';
  const isParking = p.level?.type === 'parking';
  const cps = p.level?.checkpoints?.length ?? 0;
  const v = snap?.vehicle;
  const d = snap?.debug;
  const pd = d?.physicsDebug ?? physicsDebug;

  // Blur after click so Space (handbrake) doesn't re-trigger the focused button.
  const act = (fn: () => void) => (e: MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur();
    safe(fn);
  };
  const f = (n: number | undefined, digits = 1) =>
    typeof n === 'number' && Number.isFinite(n) ? n.toFixed(digits) : '—';

  return (
    <div className={`dev-panel${open ? '' : ' collapsed'}`} data-testid="dev-panel">
      <button className="dev-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span>DEVELOPER MODE</span>
        <span>{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="dev-body">
          {!dev && <div className="dev-warn">engine dev controls unavailable{p.game ? '' : ' (start a level)'}</div>}

          <div className="dev-group-title">LEVEL {p.level ? `${p.level.id} · ${p.level.name}` : '—'}</div>
          <div className="dev-btns">
            <button
              className="dev-btn"
              data-testid="dev-complete-level"
              disabled={!dev || !inLevel}
              onClick={act(() => dev?.completeLevel())}
            >
              Complete level
            </button>
            {isRace && (
              <button
                className="dev-btn"
                data-testid="dev-win-race"
                disabled={!dev || !inLevel}
                onClick={act(() => dev?.winRace())}
              >
                Win race
              </button>
            )}
            {isParking && (
              <button
                className="dev-btn"
                data-testid="dev-auto-park"
                disabled={!dev || !inLevel}
                onClick={act(() => dev?.autoPark())}
              >
                Auto-park
              </button>
            )}
          </div>

          {isRace && cps > 0 && (
            <>
              <div className="dev-group-title">TELEPORT TO CHECKPOINT</div>
              <div className="dev-btns">
                {Array.from({ length: cps }, (_, i) => (
                  <button
                    key={i}
                    className="dev-btn"
                    data-testid={`dev-teleport-cp-${i}`}
                    disabled={!dev || !inLevel}
                    onClick={act(() => dev?.teleportToCheckpoint(i))}
                  >
                    {i === cps - 1 ? `${i} (finish)` : i}
                  </button>
                ))}
              </div>
            </>
          )}

          <div className="dev-group-title">VEHICLE / LEVEL</div>
          <div className="dev-btns">
            <button
              className="dev-btn"
              data-testid="dev-reset-vehicle"
              disabled={!p.game || !inLevel}
              onClick={act(() => p.game?.resetVehicle())}
            >
              Reset vehicle
            </button>
            <button
              className="dev-btn"
              data-testid="dev-reset-level"
              disabled={!p.game || !p.level}
              onClick={act(() => p.onResetLevel())}
            >
              Reset level
            </button>
            <button
              className={`dev-btn${pd ? ' active' : ''}`}
              data-testid="dev-toggle-physics-debug"
              aria-pressed={pd}
              disabled={!dev}
              onClick={act(() => {
                const next = !pd;
                dev?.setPhysicsDebug(next);
                setPhysicsDebug(next);
              })}
            >
              Physics debug {pd ? 'ON' : 'OFF'}
            </button>
          </div>
          <div className="dev-btns">
            <button
              className="dev-btn"
              data-testid="dev-prev-level"
              disabled={p.prevId == null}
              onClick={act(() => p.prevId != null && p.onLoadLevel(p.prevId))}
            >
              ‹ Prev level
            </button>
            <button
              className="dev-btn"
              data-testid="dev-next-level"
              disabled={p.nextId == null}
              onClick={act(() => p.nextId != null && p.onLoadLevel(p.nextId))}
            >
              Next level ›
            </button>
          </div>

          <div className="dev-group-title">TELEMETRY</div>
          <dl className="dev-stats">
            <dt>coords</dt>
            <dd data-testid="dev-coords">
              {v ? `${f(v.position?.x, 2)}, ${f(v.position?.y, 2)}, ${f(v.position?.z, 2)}` : '—'}
            </dd>
            <dt>speed</dt>
            <dd data-testid="dev-speed">{v ? f(v.speedKmh, 1) : '—'}</dd>
            <dt>yaw</dt>
            <dd data-testid="dev-yaw">{v ? `${f(((v.rotationY ?? 0) * 180) / Math.PI, 1)}°` : '—'}</dd>
            <dt>fps</dt>
            <dd data-testid="dev-fps">{d ? f(d.fps, 0) : '—'}</dd>
            <dt>frame ms</dt>
            <dd>{d ? f(d.frameMs, 2) : '—'}</dd>
            <dt>draw calls</dt>
            <dd>{d ? d.drawCalls : '—'}</dd>
            <dt>triangles</dt>
            <dd>{d ? d.triangles?.toLocaleString() : '—'}</dd>
            <dt>bodies/colliders</dt>
            <dd>{d ? `${d.bodies}/${d.colliders}` : '—'}</dd>
            <dt>status</dt>
            <dd>{snap?.objective?.status ?? '—'}</dd>
          </dl>
          <div className="muted small">Ctrl+Shift+D toggles this panel</div>
        </div>
      )}
    </div>
  );
}
