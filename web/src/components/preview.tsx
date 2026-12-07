import { LoaderCircle, Mouse, Orbit, Pause, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { PocketWorld } from '@pocketverse/engine';
import { createPlyResolver, loadOwnedPly } from '../asset-files';
import type { AssetDetail } from '../contracts';
import { createViewportEngine, ViewportInitError } from '../viewport-engine';
import { ErrorText } from './common';
import { Button } from './ui/button';

export function Preview({ detail }: { detail: AssetDetail }) {
    const { asset: { assetId: id, normalization }, urls, urlsExpireAt } = detail;
    const host = useRef<HTMLDivElement>(null);
    const controller = useRef<PocketWorld | null>(null);
    const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
    const [error, setError] = useState('');
    const [rotating, setRotating] = useState(false);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        const lifetime = new AbortController();
        const { signal } = lifetime;
        const ply = createPlyResolver(signal, async () => ({ urls, urlsExpireAt, normalization }),
            (assetId) => loadOwnedPly(assetId, signal));
        let world: PocketWorld | undefined;
        const canvas = document.createElement('canvas');
        canvas.setAttribute('aria-label', '3D 오브젝트 보기');
        host.current!.append(canvas);

        function showError(cause?: unknown) {
            if (signal.aborted) return;
            lifetime.abort();
            controller.current = null;
            world?.destroy();
            setError(cause instanceof ViewportInitError ? cause.message : '3D 오브젝트를 불러오지 못했어요.');
            setState('error');
        }
        canvas.addEventListener('webglcontextlost', showError);

        async function load() {
            try {
                ({ world } = await createViewportEngine({ canvas, preview: true, resolveAsset: ply.resolveAsset }, signal));
                if (signal.aborted) {
                    world.destroy();
                    return;
                }
                world.on('autoRotateChanged', setRotating);
                await world.addObject({ assetId: id });
                if (signal.aborted) return;
                ply.release(id);
                if (!world.frameObjects() || !world.getStats().gaussianCount) throw new Error('Empty PLY');
                controller.current = world;
                world.setAutoRotate(!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
                setState('ready');
            } catch (cause) {
                showError(cause);
            }
        }
        void load();
        return () => {
            lifetime.abort();
            controller.current = null;
            canvas.removeEventListener('webglcontextlost', showError);
            world?.destroy();
            canvas.remove();
        };
    }, [id, urls, urlsExpireAt, normalization, attempt]);

    return <section className="viewport panel" aria-label="360° 미리보기">
        <div className="viewport-canvas" ref={host} />
        <span className="viewport-label"><Orbit size={18} /> 360° 미리보기</span>
        {state === 'loading' && <div className="viewport-overlay" role="status">
            <LoaderCircle size={30} className="animate-spin" /> 3D 오브젝트를 불러오는 중…
        </div>}
        {state === 'error' && <div className="viewport-overlay">
            <ErrorText>{error}</ErrorText>
            <Button variant="secondary" onClick={() => { setState('loading'); setAttempt((value) => value + 1); }}>다시 불러오기</Button>
        </div>}
        {state === 'ready' && <div className="viewport-tools">
            <span><Mouse size={17} /> 드래그하여 돌리기</span>
            <Button variant="secondary" onClick={() => controller.current?.setAutoRotate(!rotating)}>
                {rotating ? <Pause /> : <Play />} {rotating ? '자동 회전 멈추기' : '자동 회전 시작'}
            </Button>
        </div>}
    </section>;
}
