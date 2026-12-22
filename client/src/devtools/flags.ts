/**
 * Developer-mode gate (PM-owned).
 * Dev tools are compiled in only for `vite` dev server or builds with VITE_DEV_TOOLS=true.
 * In a normal production build DEV_TOOLS_AVAILABLE is the literal `false`, so all dev UI
 * guarded by it is dead-code-eliminated and never shipped to players.
 * Even when available, dev mode must be explicitly activated: URL `?dev=1` or Ctrl+Shift+D.
 */
export const DEV_TOOLS_AVAILABLE: boolean =
  import.meta.env.DEV || import.meta.env.VITE_DEV_TOOLS === 'true';

export function devModeRequestedByUrl(): boolean {
  if (!DEV_TOOLS_AVAILABLE) return false;
  try {
    return new URLSearchParams(window.location.search).get('dev') === '1';
  } catch {
    return false;
  }
}
