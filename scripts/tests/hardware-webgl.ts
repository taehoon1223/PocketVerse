type WebGlPage = {
    evaluate(inspect: () => string | null): Promise<string | null>;
};

export async function requireHardwareWebGl(page: WebGlPage, browserName: string): Promise<void> {
    const renderer = await page.evaluate(() => {
        const gl = document.createElement('canvas').getContext('webgl2');
        if (!gl) return null;
        try {
            const info = gl.getExtension('WEBGL_debug_renderer_info');
            return info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : null;
        } finally {
            gl.getExtension('WEBGL_lose_context')?.loseContext();
        }
    });

    if (!renderer) throw new Error(`${browserName}: hardware WebGL2 renderer unavailable (no context or debug renderer)`);
    assertHardwareWebGlRenderer(renderer, browserName);
}

export function assertHardwareWebGlRenderer(renderer: string, browserName: string): void {
    if (/SwiftShader|WARP|Microsoft Basic Render|llvmpipe/i.test(renderer)) {
        throw new Error(`${browserName}: hardware WebGL2 required, got software renderer ${renderer}`);
    }
    const expected = browserName === 'firefox' ? /\b(?:NVIDIA|GeForce)\b/i : /\bNVIDIA\b/i;
    if (!expected.test(renderer)) {
        throw new Error(`${browserName}: NVIDIA hardware WebGL2 required, got ${renderer}`);
    }
}
