import { useEffect, useState } from 'react';
import type { LevelDefinition, PlayerSettings } from '../../game/types';
import type { ProgressMap } from '../util';
import { allLevels, findLevel, formatTime, isUnlocked, starString } from '../util';

export function MenuBackground() {
  return (
    <div className="menu-bg" aria-hidden="true">
      <div className="menu-bg-glow" />
      <div className="menu-bg-grid" />
      <div className="menu-bg-lines" />
      <div className="menu-bg-vignette" />
    </div>
  );
}

const CONTROLS: [string, string][] = [
  ['W / ↑', 'Accelerate'],
  ['S / ↓', 'Brake · hold to reverse'],
  ['A D / ← →', 'Steer'],
  ['Space', 'Handbrake'],
  ['R', 'Reset vehicle'],
  ['Esc', 'Pause'],
];

export function ControlsSheet({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`controls-sheet${compact ? ' compact' : ''}`}>
      {CONTROLS.map(([k, v]) => (
        <div className="ctl" key={k}>
          <kbd>{k}</kbd>
          <span>{v}</span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------- main menu

interface MainMenuProps {
  online: boolean;
  progress: ProgressMap;
  playLevelId: number;
  onPlay(): void;
  onLevelSelect(): void;
  onSettings(): void;
}

export function MainMenu(p: MainMenuProps) {
  const levels = allLevels();
  const done = levels.filter((l) => p.progress.get(l.id)?.completed).length;
  const stars = levels.reduce((a, l) => a + (p.progress.get(l.id)?.stars ?? 0), 0);
  const next = findLevel(p.playLevelId);
  return (
    <div className="screen main-menu" data-testid="main-menu">
      <div className="menu-left">
        <div className="eyebrow">Cockpit driving · 10 challenges</div>
        <h1 className="game-title">
          RACING <span className="amp">&amp;</span> PARKING <span className="title-line2">SIMULATOR</span>
        </h1>
        <div className="menu-buttons">
          <button className="btn btn-primary btn-xl" data-testid="btn-play" onClick={p.onPlay}>
            <span className="btn-label">PLAY</span>
            {next && (
              <span className="btn-sub">
                Level {next.id} · {next.name}
              </span>
            )}
          </button>
          <button className="btn btn-xl" data-testid="btn-level-select" onClick={p.onLevelSelect}>
            <span className="btn-label">LEVEL SELECT</span>
          </button>
          <button className="btn btn-xl" data-testid="btn-settings" onClick={p.onSettings}>
            <span className="btn-label">SETTINGS</span>
          </button>
        </div>
        <div className="menu-stats">
          <div>
            <b>{done}</b>/{levels.length || 10} completed
          </div>
          <div>
            <b className="star">★ {stars}</b> stars
          </div>
          <div className={`online-indicator ${p.online ? 'online' : 'offline'}`} data-online={String(p.online)}>
            <span className="dot" />
            {p.online ? 'SERVER ONLINE' : 'OFFLINE · saving locally'}
          </div>
        </div>
      </div>
      <div className="panel glass menu-controls">
        <h3 className="panel-title">CONTROLS</h3>
        <ControlsSheet />
        <p className="muted small">Cockpit view only — read the dashboard, mirrors and the HUD.</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------- level select

interface LevelSelectProps {
  progress: ProgressMap;
  devActive: boolean;
  onStart(id: number): void;
  onBack(): void;
}

export function LevelSelect(p: LevelSelectProps) {
  const levels = allLevels();
  const section = (type: 'race' | 'parking', title: string) => (
    <section className={`level-section section-${type}`}>
      <h2 className="section-title">
        <span className="section-bar" />
        {title}
      </h2>
      <div className="level-grid">
        {levels
          .filter((l) => l.type === type)
          .map((l) => (
            <LevelCard
              key={l.id}
              level={l}
              progress={p.progress}
              unlocked={isUnlocked(l.id, p.progress, p.devActive)}
              onStart={p.onStart}
            />
          ))}
      </div>
    </section>
  );
  return (
    <div className="screen level-select" data-testid="level-select">
      <header className="screen-header">
        <button className="btn btn-ghost" data-testid="btn-back" onClick={p.onBack}>
          ‹ BACK
        </button>
        <h1 className="screen-title">SELECT LEVEL</h1>
        {p.devActive && <span className="chip chip-dev">DEV · ALL UNLOCKED</span>}
      </header>
      <div className="level-scroll">
        {section('race', 'RACING')}
        {section('parking', 'PARKING')}
      </div>
    </div>
  );
}

function LevelCard({
  level,
  progress,
  unlocked,
  onStart,
}: {
  level: LevelDefinition;
  progress: ProgressMap;
  unlocked: boolean;
  onStart(id: number): void;
}) {
  const rec = progress.get(level.id);
  const completed = !!rec?.completed;
  return (
    <div
      className={`level-card type-${level.type} diff-${level.difficulty}${unlocked ? '' : ' locked'}${
        completed ? ' completed' : ''
      }`}
      data-testid={`level-card-${level.id}`}
      data-completed={String(completed)}
      data-type={level.type}
      data-locked={String(!unlocked)}
    >
      <div className="card-top">
        <span className="lvl-num">{String(level.id).padStart(2, '0')}</span>
        <span className="type-chip">{level.type === 'race' ? 'RACE' : 'PARKING'}</span>
        <span className={`diff-badge diff-${level.difficulty}`}>{level.difficulty.toUpperCase()}</span>
      </div>
      <h3 className="card-name">{level.name}</h3>
      <p className="card-desc">{level.description}</p>
      <p className="card-objective">▸ {level.objective}</p>
      <div className="card-stats">
        <div>
          <span className="lbl">BEST</span>
          <span className="val">{rec && rec.bestScore > 0 ? rec.bestScore : '—'}</span>
        </div>
        <div>
          <span className="lbl">TIME</span>
          <span className="val">{rec?.bestTime != null ? formatTime(rec.bestTime) : '—'}</span>
        </div>
        <div>
          <span className="lbl">STARS</span>
          <span className="val stars">{starString(rec?.stars ?? 0)}</span>
        </div>
      </div>
      <button
        className={`btn ${unlocked ? 'btn-primary' : 'btn-locked'} btn-block`}
        data-testid={`btn-start-level-${level.id}`}
        disabled={!unlocked}
        onClick={() => unlocked && onStart(level.id)}
      >
        {!unlocked ? 'LOCKED' : completed ? 'REPLAY' : 'START'}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------- settings

interface SettingsProps {
  settings: PlayerSettings;
  onSave(s: PlayerSettings): Promise<void>;
  onBack(): void;
}

export function SettingsScreen(p: SettingsProps) {
  const [draft, setDraft] = useState<PlayerSettings>(p.settings);
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved'>('idle');
  useEffect(() => setDraft(p.settings), [p.settings]);
  const setCtl = (patch: Partial<PlayerSettings['controls']>) =>
    setDraft((d) => ({ ...d, controls: { ...d.controls, ...patch } }));
  const save = async () => {
    setSaved('saving');
    await p.onSave(draft);
    setSaved('saved');
  };
  return (
    <div className="screen settings-screen" data-testid="settings-screen">
      <header className="screen-header">
        <button className="btn btn-ghost" data-testid="btn-back" onClick={p.onBack}>
          ‹ BACK
        </button>
        <h1 className="screen-title">SETTINGS</h1>
      </header>
      <div className="panel glass settings-panel">
        <h3 className="panel-title">GRAPHICS</h3>
        <label className="field">
          <span>Quality</span>
          <select
            data-testid="select-quality"
            value={draft.graphicsQuality}
            onChange={(e) =>
              setDraft({ ...draft, graphicsQuality: e.target.value as PlayerSettings['graphicsQuality'] })
            }
          >
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </select>
        </label>

        <h3 className="panel-title">SOUND</h3>
        <label className="field">
          <span>Engine sound</span>
          <input
            type="checkbox"
            className="switch"
            data-testid="toggle-sound"
            checked={draft.soundEnabled}
            onChange={(e) => setDraft({ ...draft, soundEnabled: e.target.checked })}
          />
        </label>
        <label className="field">
          <span>Volume</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            disabled={!draft.soundEnabled}
            value={draft.soundVolume}
            onChange={(e) => setDraft({ ...draft, soundVolume: Number(e.target.value) })}
          />
          <span className="field-val">{Math.round(draft.soundVolume * 100)}%</span>
        </label>

        <h3 className="panel-title">CONTROLS</h3>
        <label className="field">
          <span>Steering sensitivity</span>
          <input
            type="range"
            min={0.5}
            max={1.5}
            step={0.05}
            value={draft.controls.steeringSensitivity}
            onChange={(e) => setCtl({ steeringSensitivity: Number(e.target.value) })}
          />
          <span className="field-val">{draft.controls.steeringSensitivity.toFixed(2)}×</span>
        </label>
        <label className="field">
          <span>Invert steering</span>
          <input
            type="checkbox"
            className="switch"
            checked={draft.controls.invertSteering}
            onChange={(e) => setCtl({ invertSteering: e.target.checked })}
          />
        </label>
        <div className="field">
          <span>Speed unit</span>
          <div className="segmented">
            {(['kmh', 'mph'] as const).map((u) => (
              <button
                key={u}
                className={draft.controls.speedUnit === u ? 'active' : ''}
                onClick={() => setCtl({ speedUnit: u })}
              >
                {u === 'kmh' ? 'km/h' : 'mph'}
              </button>
            ))}
          </div>
        </div>

        <div className="settings-actions">
          <button className="btn btn-primary" data-testid="btn-save-settings" onClick={() => void save()}>
            {saved === 'saving' ? 'SAVING…' : 'SAVE SETTINGS'}
          </button>
          {saved === 'saved' && <span className="saved-note">Saved ✓</span>}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------- loading

export function LoadingScreen({
  level,
  error,
  onBack,
}: {
  level: LevelDefinition | null;
  error: string | null;
  onBack(): void;
}) {
  return (
    <div className="screen loading-screen" data-testid="loading-screen">
      <MenuBackground />
      <div className="loading-inner">
        {level && (
          <>
            <div className="eyebrow">
              Level {level.id} · {level.type === 'race' ? 'Race' : 'Parking'} ·{' '}
              <span className={`diff-text diff-${level.difficulty}`}>{level.difficulty.toUpperCase()}</span>
            </div>
            <h1 className="loading-title">{level.name}</h1>
            <p className="loading-objective">{level.objective}</p>
          </>
        )}
        {error ? (
          <div className="loading-error">
            <p>Could not load the level: {error}</p>
            <button className="btn btn-primary" onClick={onBack}>
              BACK TO MENU
            </button>
          </div>
        ) : (
          <>
            <div className="loading-bar">
              <div className="loading-bar-fill" />
            </div>
            <div className="loading-label">LOADING TRACK…</div>
          </>
        )}
        <ControlsSheet compact />
      </div>
    </div>
  );
}
