import { Link2Off, Mouse } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { PocketWorld } from '@pocketverse/engine';
import { api } from '../api';
import { createSharedPlyResolver } from '../asset-files';
import { ErrorText, HomeLink, Loading } from '../components/common';
import { Button } from '../components/ui/button';
import { ApiError, messageForError } from '../errors';
import { createViewportEngine, ViewportInitError } from '../viewport-engine';

function isMissing(error: unknown) {
    return error instanceof ApiError && error.code === 'NOT_FOUND';
}

export function SharedWorldPage({ token }: { token: string }) {
    const host = useRef<HTMLDivElement>(null);
    const [name, setName] = useState('');
    const [state, setState] = useState<'loading' | 'ready' | 'empty' | 'missing' | 'error'>('loading');
    const [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        const canvas = document.createElement('canvas');
        canvas.setAttribute('aria-label', '공유 월드 3D 뷰어');
        host.current!.append(canvas);
        let engine: PocketWorld | undefined;
        function fail(cause?: unknown) {
            if (signal.aborted) return;
            controller.abort();
            engine?.destroy();
            if (isMissing(cause)) setState('missing');
            else {
                setError(cause instanceof ViewportInitError ? cause.message : cause instanceof ApiError ?
                    messageForError(cause) : '공유 월드를 불러오지 못했어요.');
                setState('error');
            }
        }
        const contextLost = () => fail();
        canvas.addEventListener('webglcontextlost', contextLost);

        async function load() {
            try {
                const shared = await api.getSharedWorld(token, signal);
                signal.throwIfAborted();
                setName(shared.world.name);
                const ply = createSharedPlyResolver(shared.assets, signal);
                const { world, WorldLoadError } = await createViewportEngine(
                    { canvas, readOnly: true, resolveAsset: ply.resolveAsset }, signal);
                engine = world;
                if (signal.aborted) {
                    engine.destroy();
                    return;
                }
                try {
                    await engine.loadWorldState(shared.world);
                } catch (error) {
                    if (error instanceof WorldLoadError) {
                        const fileError = error.failures.find(({ error }) => isMissing(error)) ??
                            error.failures.find(({ error }) => error instanceof ApiError);
                        if (fileError) throw fileError.error;
                    }
                    throw error;
                } finally {
                    ply.releaseAll();
                }
                signal.throwIfAborted();
                if (import.meta.env.DEV && import.meta.env.VITE_WORLD_EDITOR_TEST === '1') {
                    const world = engine;
                    window.__pocketverseReadWorldForTest = () => world.getWorldState();
                    signal.addEventListener('abort', () => { delete window.__pocketverseReadWorldForTest; }, { once: true });
                }
                setState(shared.world.objects.length ? 'ready' : 'empty');
            } catch (error) {
                fail(error);
            }
        }
        void load();
        return () => {
            controller.abort();
            canvas.removeEventListener('webglcontextlost', contextLost);
            engine?.destroy();
            canvas.remove();
        };
    }, [token, attempt]);

    return <div className="workspace shared-page">
        {state !== 'missing' && <div className="page-heading compact">
            {name && <h1>{name}</h1>}
            <p>PocketVerse로 만든 미니월드</p>
        </div>}
        {state === 'missing' && <section className="panel state-card shared-missing">
            <span className="state-icon"><Link2Off size={28} /></span>
            <h1>링크가 없거나 더 이상 공유되지 않아요</h1>
            <HomeLink>PocketVerse 홈으로</HomeLink>
        </section>}
        <section className="viewport panel shared-viewport" aria-label="공유 월드" hidden={state === 'missing'}>
            <div className="viewport-canvas" ref={host} />
            {state === 'loading' && <div className="viewport-overlay"><Loading>공유 월드를 불러오는 중…</Loading></div>}
            {state === 'error' && <div className="viewport-overlay">
                <ErrorText>{error}</ErrorText>
                <Button variant="secondary" onClick={() => { setState('loading'); setAttempt((value) => value + 1); }}>다시 불러오기</Button>
            </div>}
            {state === 'empty' && <div className="editor-stage-empty" role="status">
                <p>아직 배치한 오브젝트가 없어요.</p>
            </div>}
            {(state === 'ready' || state === 'empty') && <div className="viewport-tools"><span><Mouse size={17} /> 드래그하여 회전 · 휠 또는 두 손가락으로 확대</span></div>}
        </section>
    </div>;
}
