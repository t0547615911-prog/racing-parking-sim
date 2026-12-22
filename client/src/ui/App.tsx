import { useEffect, useMemo, useRef, useState } from 'react';
import { Game } from '../game/engine/Game';
import { api } from '../api/client';
import { DEV_TOOLS_AVAILABLE, devModeRequestedByUrl } from '../devtools/flags';
import { DEFAULT_SETTINGS } from '../game/types';
import type { GraphicsQuality } from '../game/types';

/** Session-only quality override (`?quality=low`) for slow machines / automated tests. Not persisted. */
const QUALITY_OVERRIDE: GraphicsQuality | null = (() => {
  try {
    const q = new URLSearchParams(window.location.search).get('quality');
    return q === 'low' || q === 'medium' || q === 'high' ? q : null;
  } catch {
    return null;
  }
})();
import type {
  GameCallbacks,
  GameController,
  LevelResult,
  PlayerSettings,
  ProgressRecord,
} from '../game/types';
import { snapshotStore } from './snapshotStore';
import {
  applySettingsToGame,
  findLevel,
  isUnlocked,
  mergeResult,
  nextLevelId,
  normalizeSettings,
  pickPlayLevel,
  prevLevelId,
  safe,
  sleep,
  toProgressMap,
  upsertRecord,
} from './util';
import { LevelSelect, LoadingScreen, MainMenu, MenuBackground, SettingsScreen } from './screens/Menus';
import { Hud } from './Hud';
import { Countdown, PauseMenu, ResultScreen } from './screens/Overlays';
import { DevPanel } from './DevPanel';

type Screen = 'menu' | 'levelSelect' | 'settings' | 'loading' | 'playing' | 'result';

export interface ResultState {
  result: LevelResult;
  prevBest: number;
}

export default function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const gameRef = useRef<GameController | null>(null);
  const gamePromiseRef = useRef<Promise<GameController> | null>(null);
  const unmountedRef = useRef(false);
  const runRef = useRef(0);
  const resultRunRef = useRef(-1);
  const lastPauseToggleRef = useRef(0);

  const [screen, setScreenState] = useState<Screen>('menu');
  const screenRef = useRef<Screen>('menu');
  const setScreen = (s: Screen) => {
    screenRef.current = s;
    setScreenState(s);
  };

  const [levelId, setLevelIdState] = useState<number | null>(null);
  const levelIdRef = useRef<number | null>(null);
  const setLevelId = (id: number | null) => {
    levelIdRef.current = id;
    setLevelIdState(id);
  };

  const [paused, setPausedState] = useState(false);
  const pausedRef = useRef(false);
  const setPaused = (p: boolean) => {
    pausedRef.current = p;
    setPausedState(p);
  };

  const [countdownKey, setCountdownKeyState] = useState(0); // 0 = hidden
  const countdownRef = useRef(0);
  const setCountdownKey = (k: number) => {
    countdownRef.current = k;
    setCountdownKeyState(k);
  };

  const [settings, setSettingsState] = useState<PlayerSettings>(DEFAULT_SETTINGS);
  const settingsRef = useRef<PlayerSettings>(DEFAULT_SETTINGS);
  const setSettings = (s: PlayerSettings) => {
    settingsRef.current = s;
    setSettingsState(s);
  };

  const [progress, setProgressState] = useState<ProgressRecord[]>([]);
  const progressRef = useRef<ProgressRecord[]>([]);
  const updateProgress = (fn: (prev: ProgressRecord[]) => ProgressRecord[]) => {
    progressRef.current = fn(progressRef.current);
    setProgressState(progressRef.current);
  };

  const [resultState, setResultState] = useState<ResultState | null>(null);
  const [online, setOnline] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [devActive, setDevActive] = useState(() => DEV_TOOLS_AVAILABLE && devModeRequestedByUrl());
  const devActiveRef = useRef(devActive);
  devActiveRef.current = devActive;
  const [gameReady, setGameReady] = useState(false);

  const progressMap = useMemo(() => toProgressMap(progress), [progress]);
  const level = levelId != null ? findLevel(levelId) : null;

  // ---------------------------------------------------------------- boot
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await api.getPlayer();
      } catch {
        /* api never throws, but be defensive */
      }
      const [s, p] = await Promise.all([
        api.getSettings().catch(() => DEFAULT_SETTINGS),
        api.getProgress().catch(() => [] as ProgressRecord[]),
      ]);
      if (cancelled) return;
      const merged = normalizeSettings(s);
      setSettings(merged);
      progressRef.current = Array.isArray(p) ? p : [];
      setProgressState(progressRef.current);
      setOnline(api.isOnline());
      if (gameRef.current) applySettingsToGame(gameRef.current, merged);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // ---------------------------------------------------------------- dispose on unmount
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      runRef.current++;
      const g = gameRef.current;
      gameRef.current = null;
      gamePromiseRef.current = null;
      if (g) safe(() => g.dispose());
    };
  }, []);

  // ---------------------------------------------------------------- engine callbacks (stable, ref-driven)
  const handlersRef = useRef({
    onResult: (_r: LevelResult, _completed: boolean) => {},
    onPauseRequest: () => {},
  });

  const callbacksRef = useRef<GameCallbacks>({
    onSnapshot: (s) => snapshotStore.set(s),
    onLevelComplete: (r) => handlersRef.current.onResult(r, true),
    onLevelFailed: (r) => handlersRef.current.onResult(r, false),
    onPauseRequest: () => handlersRef.current.onPauseRequest(),
  });

  const ensureGame = (): Promise<GameController> => {
    if (gameRef.current) return Promise.resolve(gameRef.current);
    if (!gamePromiseRef.current) {
      const container = containerRef.current;
      if (!container) return Promise.reject(new Error('Game container missing'));
      const p = (async () => {
        const g: GameController = new Game(container, {
          quality: QUALITY_OVERRIDE ?? settingsRef.current.graphicsQuality,
          devMode: DEV_TOOLS_AVAILABLE,
          callbacks: callbacksRef.current,
        });
        try {
          await g.init();
        } catch (e) {
          safe(() => g.dispose());
          throw e;
        }
        if (unmountedRef.current) {
          safe(() => g.dispose());
          throw new Error('App unmounted');
        }
        gameRef.current = g;
        applySettingsToGame(g, settingsRef.current);
        setGameReady(true);
        return g;
      })();
      gamePromiseRef.current = p;
      p.catch(() => {
        if (gamePromiseRef.current === p) gamePromiseRef.current = null;
      });
    }
    return gamePromiseRef.current;
  };

  const beginCountdown = (run: number) => {
    setScreen('playing');
    setCountdownKey(run);
  };

  // ---------------------------------------------------------------- level flow
  const startLevel = async (id: number) => {
    const lvl = findLevel(id);
    if (!lvl) return;
    const run = ++runRef.current;
    setLevelId(id);
    setResultState(null);
    setPaused(false);
    setCountdownKey(0);
    setLoadError(null);
    snapshotStore.set(null);
    setScreen('loading');
    const t0 = performance.now();
    try {
      const game = await ensureGame();
      if (run !== runRef.current) return;
      await game.loadLevel(lvl);
      if (run !== runRef.current) return;
      const wait = 350 - (performance.now() - t0);
      if (wait > 0) await sleep(wait);
      if (run !== runRef.current) return;
      if (game.isPaused()) game.resume();
      beginCountdown(run);
    } catch (e) {
      if (run !== runRef.current) return;
      console.error('[ui] failed to start level', e);
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  };

  /** Restart = reload the same level + countdown. (engine.restartLevel() auto-starts, which would
   *  skip the countdown, so we reload via loadLevel and call start() at GO — same semantics.) */
  const restartLevel = async () => {
    const id = levelIdRef.current;
    if (id == null) return;
    await startLevel(id);
  };

  const onCountdownGo = (run: number) => {
    if (run !== runRef.current || screenRef.current !== 'playing') return;
    const g = gameRef.current;
    if (g) safe(() => g.start());
  };

  const onCountdownDone = (run: number) => {
    if (countdownRef.current === run) setCountdownKey(0);
  };

  const togglePause = () => {
    const now = performance.now();
    if (now - lastPauseToggleRef.current < 200) return;
    if (screenRef.current !== 'playing') return;
    const g = gameRef.current;
    if (!g) return;
    // Block only during the pre-GO countdown; once the level is running ("GO!" still
    // on screen) the player must be able to pause.
    if (countdownRef.current && g.getSnapshot()?.objective.status !== 'running') return;
    lastPauseToggleRef.current = now;
    if (pausedRef.current) {
      safe(() => g.resume());
      setPaused(false);
    } else {
      safe(() => g.pause());
      setPaused(true);
    }
  };

  const resume = () => {
    const g = gameRef.current;
    if (g) safe(() => g.resume());
    lastPauseToggleRef.current = performance.now();
    setPaused(false);
  };

  const quitToMenu = () => {
    runRef.current++;
    const g = gameRef.current;
    if (g && !g.isPaused()) safe(() => g.pause());
    setPaused(false);
    setCountdownKey(0);
    setResultState(null);
    setLoadError(null);
    setScreen('menu');
  };

  const handleResult = (r: LevelResult, completed: boolean) => {
    const run = runRef.current;
    if (resultRunRef.current === run) return;
    if (screenRef.current !== 'playing') return;
    resultRunRef.current = run;
    const res: LevelResult = { ...r, completed };
    const prevBest = progressRef.current.find((p) => p.levelId === res.levelId)?.bestScore ?? 0;
    setPaused(false);
    setCountdownKey(0);
    setResultState({ result: res, prevBest });
    setScreen('result');
    updateProgress((prev) => mergeResult(prev, res));
    void (async () => {
      try {
        const rec = await api.submitResult(res);
        if (rec) updateProgress((prev) => upsertRecord(prev, rec));
        const fresh = await api.getProgress();
        if (Array.isArray(fresh) && fresh.length) {
          updateProgress(() => mergeResult(fresh, { ...res, devAssisted: true }));
        }
      } catch (e) {
        console.warn('[ui] submit failed', e);
      }
      setOnline(api.isOnline());
    })();
  };

  handlersRef.current.onResult = handleResult;
  handlersRef.current.onPauseRequest = togglePause;

  // Esc while paused → resume (engine may not forward Esc while paused).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && pausedRef.current) togglePause();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ctrl+Shift+D toggles the dev panel (only when dev tools are compiled in).
  useEffect(() => {
    if (!DEV_TOOLS_AVAILABLE) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && (e.code === 'KeyD' || e.key.toLowerCase() === 'd')) {
        e.preventDefault();
        setDevActive((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Test hook: window.__RPS__ when dev mode is active.
  const startLevelRef = useRef(startLevel);
  startLevelRef.current = startLevel;
  useEffect(() => {
    if (!DEV_TOOLS_AVAILABLE || !devActive) return;
    const w = window as unknown as { __RPS__?: unknown };
    w.__RPS__ = {
      get game() {
        return gameRef.current;
      },
      getSnapshot: () => gameRef.current?.getSnapshot() ?? snapshotStore.get(),
      startLevel: (id: number) => startLevelRef.current(id),
      getScreen: () => screenRef.current,
    };
    return () => {
      delete w.__RPS__;
    };
  }, [devActive, gameReady]);

  // ---------------------------------------------------------------- settings
  const saveSettings = async (s: PlayerSettings): Promise<void> => {
    const norm = normalizeSettings(s);
    setSettings(norm);
    if (gameRef.current) applySettingsToGame(gameRef.current, norm);
    try {
      const saved = await api.saveSettings(norm);
      if (saved) {
        const n2 = normalizeSettings(saved);
        setSettings(n2);
        if (gameRef.current) applySettingsToGame(gameRef.current, n2);
      }
    } catch (e) {
      console.warn('[ui] save settings failed', e);
    }
    setOnline(api.isOnline());
  };

  // ---------------------------------------------------------------- render
  const isMenu = screen === 'menu' || screen === 'levelSelect' || screen === 'settings';
  const devVisible = DEV_TOOLS_AVAILABLE && devActive;
  const nextId = resultState ? nextLevelId(resultState.result.levelId) : null;
  const nextUnlocked = nextId != null && isUnlocked(nextId, progressMap, devActive);

  return (
    <div className={`app screen-${screen}${devVisible ? ' dev-on' : ''}`}>
      <div
        className="game-root"
        data-testid="game-root"
        data-level-id={levelId ?? ''}
        data-screen={screen}
        ref={containerRef}
      />

      {isMenu && <MenuBackground />}
      {screen === 'menu' && (
        <MainMenu
          online={online}
          progress={progressMap}
          playLevelId={pickPlayLevel(progressMap, devActive)}
          onPlay={() => void startLevel(pickPlayLevel(progressMap, devActive))}
          onLevelSelect={() => setScreen('levelSelect')}
          onSettings={() => setScreen('settings')}
        />
      )}
      {screen === 'levelSelect' && (
        <LevelSelect
          progress={progressMap}
          devActive={devActive}
          onStart={(id) => void startLevel(id)}
          onBack={() => setScreen('menu')}
        />
      )}
      {screen === 'settings' && (
        <SettingsScreen settings={settings} onSave={saveSettings} onBack={() => setScreen('menu')} />
      )}
      {screen === 'loading' && (
        <LoadingScreen level={level} error={loadError} onBack={quitToMenu} />
      )}

      {screen === 'playing' && level && (
        <Hud level={level} speedUnit={settings.controls.speedUnit} />
      )}
      {screen === 'playing' && countdownKey > 0 && (
        <Countdown
          key={countdownKey}
          fast={devVisible}
          onGo={() => onCountdownGo(countdownKey)}
          onDone={() => onCountdownDone(countdownKey)}
        />
      )}
      {screen === 'playing' && paused && (
        <PauseMenu
          level={level}
          onResume={resume}
          onRestart={() => void restartLevel()}
          onQuit={quitToMenu}
        />
      )}
      {screen === 'result' && resultState && (
        <ResultScreen
          state={resultState}
          level={findLevel(resultState.result.levelId)}
          record={progressMap.get(resultState.result.levelId) ?? null}
          nextLevelId={nextUnlocked ? nextId : null}
          onNext={(id) => void startLevel(id)}
          onRetry={() => void startLevel(resultState.result.levelId)}
          onMenu={quitToMenu}
        />
      )}

      {devVisible && (
        <DevPanel
          game={gameReady ? gameRef.current : null}
          level={level}
          screen={screen}
          onLoadLevel={(id) => void startLevel(id)}
          onResetLevel={() => void restartLevel()}
          prevId={levelId != null ? prevLevelId(levelId) : null}
          nextId={levelId != null ? nextLevelId(levelId) : 1}
        />
      )}
    </div>
  );
}
