/**
 * Bundled OFL fonts (Barlow / Barlow Condensed) for printed labels and backlit icons.
 * Call `preloadCockpitFonts()` once at boot (optional): labels drawn before the fonts are ready
 * fall back to a system sans-serif.
 */
const FILES: Array<[family: string, weight: string, file: string]> = [
  ['Barlow Condensed', '500', 'barlow-condensed-latin-500-normal.woff2'],
  ['Barlow Condensed', '600', 'barlow-condensed-latin-600-normal.woff2'],
  ['Barlow Condensed', '700', 'barlow-condensed-latin-700-normal.woff2'],
  ['Barlow', '400', 'barlow-latin-400-normal.woff2'],
  ['Barlow', '500', 'barlow-latin-500-normal.woff2'],
  ['Barlow', '600', 'barlow-latin-600-normal.woff2'],
];

const URLS: Record<string, string> = {
  'barlow-condensed-latin-500-normal.woff2': new URL('./assets/fonts/barlow-condensed-latin-500-normal.woff2', import.meta.url).href,
  'barlow-condensed-latin-600-normal.woff2': new URL('./assets/fonts/barlow-condensed-latin-600-normal.woff2', import.meta.url).href,
  'barlow-condensed-latin-700-normal.woff2': new URL('./assets/fonts/barlow-condensed-latin-700-normal.woff2', import.meta.url).href,
  'barlow-latin-400-normal.woff2': new URL('./assets/fonts/barlow-latin-400-normal.woff2', import.meta.url).href,
  'barlow-latin-500-normal.woff2': new URL('./assets/fonts/barlow-latin-500-normal.woff2', import.meta.url).href,
  'barlow-latin-600-normal.woff2': new URL('./assets/fonts/barlow-latin-600-normal.woff2', import.meta.url).href,
};

let loading: Promise<void> | null = null;

export function preloadCockpitFonts(): Promise<void> {
  if (loading) return loading;
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') return (loading = Promise.resolve());
  loading = Promise.all(
    FILES.map(async ([family, weight, file]) => {
      try {
        const face = new FontFace(family, `url(${URLS[file]})`, { weight });
        await face.load();
        document.fonts.add(face);
      } catch (e) {
        console.warn('[premium-cockpit] font failed', file, e);
      }
    }),
  ).then(() => undefined);
  return loading;
}
