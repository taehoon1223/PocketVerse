import { Link2Off, Mouse } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { PocketWorld } from '@pocketverse/engine';
import { api } from '../api';
import { createPlyResolver } from '../asset-files';
import { ErrorText, Loading } from '../components/common';
import { Button } from '../components/ui/button';
import type { SharedWorld } from '../contracts';
import { ApiError } from '../errors';

function isMissing(error: unknown) {
    return error instanceof ApiError && error.code === 'NOT_FOUND';
}

export function SharedWorldPage({ token }: { token: string }) {
    const host = useRef<HTMLDivElement>(null);
    const [name, setName] = useState('');
    const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        const canvas = document.createElement('canvas');
        canvas.setAttribute('aria-label', '공유 월드 3D 뷰어');
        host.current!.append(canvas);
        let engine: PocketWorld | undefined;
        function fail(next: 'missing' | 'error') {
            if (signal.aborted) return;
            controller.abort();
            engine?.destroy();
            setState(next);
        }
        const contextLost = () => fail('error');
        canvas.addEventListener('webglcontextlost', contextLost);

        async function load() {
            try {
                const shared = await api.getSharedWorld(token, signal);
                signal.throwIfAborted();
                setName(shared.world.name);
                let latest = shared;
                let refresh: Promise<SharedWorld> | undefined;
                function asset(world: SharedWorld, id: string) {
                    if (!Object.hasOwn(world.assets, id)) throw new Error('공유 오브젝트를 찾지 못했어요.');
                    return world.assets[id];
                }
                const ply = createPlyResolver(signal, async (id) => asset(latest, id), async (id) => {
                    refresh ??= api.getSharedWorld(token, signal).then((shared) => latest = shared)
                        .finally(() => { refresh = undefined; });
                    return asset(await refresh, id);
                });
                const { PocketWorld, WorldLoadError } = await import('@pocketverse/engine');
                signal.throwIfAborted();
                engine = await PocketWorld.create({ canvas, readOnly: true, resolveAsset: ply.resolveAsset });
                if (signal.aborted) {
                    engine.destroy();
                    return;
                }
                try {
                    await engine.loadWorldState(shared.world);
                } catch (error) {
                    if (error instanceof WorldLoadError && error.failures.some(({ error }) => isMissing(error))) {
                        throw new ApiError('NOT_FOUND');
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
                setState('ready');
            } catch (error) {
                fail(isMissing(error) ? 'missing' : 'error');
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
        </section>}
        <section className="viewport panel shared-viewport" aria-label="공유 월드" hidden={state === 'missing'}>
            <div className="viewport-canvas" ref={host} />
            {state === 'loading' && <div className="viewport-overlay"><Loading>공유 월드를 불러오는 중…</Loading></div>}
            {state === 'error' && <div className="viewport-overlay">
                <ErrorText>공유 월드를 불러오지 못했어요.</ErrorText>
                <Button variant="secondary" onClick={() => { setState('loading'); setAttempt((value) => value + 1); }}>다시 불러오기</Button>
            </div>}
            {state === 'ready' && <div className="viewport-tools"><span><Mouse size={17} /> 드래그하여 회전 · 휠 또는 두 손가락으로 확대</span></div>}
        </section>
    </div>;
}
