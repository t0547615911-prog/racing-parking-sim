/**
 * @harness — verifies the test environment itself (no app / dev server needed).
 * Run: E2E_NO_SERVER=1 npx playwright test tests/e2e/webgl-sanity.spec.ts
 */
import { test, expect } from '@playwright/test';

test('@harness WebGL2 is available in headless Chromium with SwiftShader flags', async ({ page }, testInfo) => {
  await page.setContent('<!doctype html><html><body style="margin:0"><canvas id="c" width="256" height="256"></canvas></body></html>');
  const info = await page.evaluate(() => {
    const c = document.getElementById('c') as HTMLCanvasElement;
    const gl = c.getContext('webgl2');
    if (!gl) return { webgl2: false } as Record<string, unknown>;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    // tiny draw to prove the context actually renders
    gl.clearColor(0.2, 0.6, 0.9, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const px = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return {
      webgl2: true,
      version: gl.getParameter(gl.VERSION),
      shadingLanguage: gl.getParameter(gl.SHADING_LANGUAGE_VERSION),
      vendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
      renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
      pixel: Array.from(px),
      userAgent: navigator.userAgent,
      hardwareConcurrency: navigator.hardwareConcurrency,
    };
  });
  console.log('[webgl-sanity]', JSON.stringify(info, null, 2));
  testInfo.annotations.push({ type: 'webgl-renderer', description: String(info.renderer) });
  expect(info.webgl2, 'WebGL2 context must be creatable').toBe(true);
  expect(info.pixel).toEqual([51, 153, 230, 255]);
});
