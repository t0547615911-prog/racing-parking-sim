import { useEffect, useRef, useState } from 'react';
import type { LevelDefinition, ProgressRecord } from '../../game/types';
import type { ResultState } from '../App';
import { formatTime, starString } from '../util';

// ---------------------------------------------------------------------------- countdown

export function Countdown({ fast, onGo, onDone }: { fast: boolean; onGo(): void; onDone(): void }) {
  const [step, setStep] = useState(0); // 0..3 => "3","2","1","GO"
  const goRef = useRef(onGo);
  const doneRef = useRef(onDone);
  goRef.current = onGo;
  doneRef.current = onDone;
  useEffect(() => {
    const ms = fast ? 250 : 600;
    const timers = [
      setTimeout(() => setStep(1), ms),
      setTimeout(() => setStep(2), ms * 2),
      setTimeout(() => {
        setStep(3);
        goRef.current();
      }, ms * 3),
      setTimeout(() => doneRef.current(), ms * 4),
    ];
    return () => timers.forEach(clearTimeout);
  }, [fast]);
  const label = ['3', '2', '1', 'GO!'][step];
  return (
    <div className="countdown" data-testid="countdown">
      <div key={step} className={`countdown-num${step === 3 ? ' go' : ''}`}>
        {label}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------- pause

export function PauseMenu({
  level,
  onResume,
  onRestart,
  onQuit,
}: {
  level: LevelDefinition | null;
  onResume(): void;
  onRestart(): void;
  onQuit(): void;
}) {
  return (
    <div className="overlay pause-overlay" data-testid="pause-menu">
      <div className="panel glass overlay-panel">
        <div className="eyebrow">{level ? `Level ${level.id} · ${level.name}` : 'Paused'}</div>
        <h1 className="overlay-title">PAUSED</h1>
        {level && <p className="muted">{level.objective}</p>}
        <div className="overlay-buttons">
          <button className="btn btn-primary btn-block" data-testid="btn-resume" onClick={onResume} autoFocus>
            RESUME
          </button>
          <button className="btn btn-block" data-testid="btn-restart" onClick={onRestart}>
            RESTART
          </button>
          <button className="btn btn-block btn-danger" data-testid="btn-quit" onClick={onQuit}>
            QUIT TO MENU
          </button>
        </div>
        <p className="muted small">Press Esc to resume</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------- result

export function ResultScreen({
  state,
  level,
  record,
  nextLevelId,
  onNext,
  onRetry,
  onMenu,
}: {
  state: ResultState;
  level: LevelDefinition | null;
  record: ProgressRecord | null;
  nextLevelId: number | null;
  onNext(id: number): void;
  onRetry(): void;
  onMenu(): void;
}) {
  const r = state.result;
  const completed = r.completed;
  const stars = completed ? r.stars : 0;
  const best = Math.max(record?.bestScore ?? 0, state.prevBest);
  const newBest = completed && !r.devAssisted && r.score > state.prevBest;
  return (
    <div
      className={`overlay result-overlay ${completed ? 'is-complete' : 'is-failed'}`}
      data-testid="completion-screen"
      data-status={completed ? 'completed' : 'failed'}
    >
      <div className="panel glass overlay-panel result-panel">
        <div className="eyebrow">{level ? `Level ${level.id} · ${level.name}` : `Level ${r.levelId}`}</div>
        <h1 className="overlay-title result-title">{completed ? 'LEVEL COMPLETE' : 'FAILED'}</h1>
        {!completed && r.failReason && <p className="fail-reason">{r.failReason}</p>}
        <div className="result-stars" data-testid="result-stars" data-stars={stars} aria-label={`${stars} stars`}>
          {starString(stars)}
        </div>
        <div className="result-stats">
          <div className="stat">
            <span className="lbl">SCORE</span>
            <span className="val" data-testid="result-score">
              {Math.round(r.score)}
            </span>
          </div>
          <div className="stat">
            <span className="lbl">TIME</span>
            <span className="val" data-testid="result-time">
              {formatTime(r.timeSeconds)}
            </span>
          </div>
          <div className="stat">
            <span className="lbl">COLLISIONS</span>
            <span className="val" data-testid="result-collisions">
              {r.collisions}
            </span>
          </div>
          <div className="stat">
            <span className="lbl">BEST</span>
            <span className="val" data-testid="result-best">
              {best > 0 ? best : '—'}
            </span>
          </div>
        </div>
        {newBest && <div className="new-best">NEW BEST SCORE!</div>}
        {r.devAssisted && <p className="muted small">Developer-assisted run — best score not recorded.</p>}
        <div className="overlay-buttons row">
          {nextLevelId != null && (
            <button
              className={`btn ${completed ? 'btn-primary' : ''}`}
              data-testid="btn-next-level"
              onClick={() => onNext(nextLevelId)}
            >
              NEXT LEVEL ›
            </button>
          )}
          <button className={`btn ${completed ? '' : 'btn-primary'}`} data-testid="btn-retry" onClick={onRetry}>
            RETRY
          </button>
          <button className="btn btn-ghost" data-testid="btn-menu" onClick={onMenu}>
            MENU
          </button>
        </div>
      </div>
    </div>
  );
}
