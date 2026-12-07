import { Box, ChevronLeft, Layers3, LoaderCircle, Mouse } from 'lucide-react';
import { AlertDialog } from 'radix-ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useBlocker } from 'react-router';
import type { GizmoMode, WorldDocument, WorldStats } from '@pocketverse/engine';
import { api } from '../api';
import { setDirtyEditor, useAuth } from '../auth';
import { EmptyState, ErrorText, Loading, ResourceError, useApiResource } from '../components/common';
import { Button } from '../components/ui/button';
import type { WorldRecord } from '../contracts';
import { hasWorldChanges, shortcutCommand } from '../editor/editing';
import { createEditorEngine, type EditorEngine, type HistoryState, type LoadFailure } from '../editor/engine';
import { ObjectInspector, WorldInspector } from '../editor/inspector';
import { EditorLibrary, objectLimit } from '../editor/library-panel';
import { ShareDialog } from '../editor/share-dialog';
import { EditorStatus, EditorToolbar } from '../editor/toolbar';
import { environmentName } from '../environments';
import { ApiError, messageForError, missingAssetIds } from '../errors';
import { ViewportInitError } from '../viewport-engine';

export function WorldEditorPage({ id }: { id: string }) {
    const load = useCallback((signal: AbortSignal) => api.getWorld(id, signal), [id]);
    const { data, error, missing, reload } = useApiResource(load);
    if (data) return <Editor record={data} />;
    return <div className="workspace">
        <Link className="back-link" to="/worlds"><ChevronLeft size={17} /> 월드 목록</Link>
        {missing ? <EmptyState title="월드를 찾을 수 없어요" action={
            <Button asChild><Link to="/worlds">목록으로</Link></Button>}>
            삭제되었거나 주소가 바뀌었을 수 있어요.
        </EmptyState> : error ? <ResourceError message={error} retry={reload} /> : <Loading>월드를 불러오는 중…</Loading>}
    </div>;
}

function Editor({ record }: { record: WorldRecord }) {
    const [saved, setSaved] = useState(record.world);
    const [scene, setScene] = useState(record.world);
    const [name, setName] = useState(record.world.name);
    const [source, setSource] = useState(record.world);
    const [attempt, setAttempt] = useState(0);
    const [selectedId, select] = useState<string | null>(null);
    const [mode, setMode] = useState<GizmoMode>('translate');
    const [stats, setStats] = useState<WorldStats>();
    const [ready, setReady] = useState(false);
    const [loadError, setLoadError] = useState('');
    const [loadFailures, setLoadFailures] = useState<LoadFailure[]>([]);
    const [history, setHistory] = useState<HistoryState>({ canUndo: false, canRedo: false, busy: false });
    const [actionError, setActionError] = useState('');
    const [saveError, setSaveError] = useState<unknown>(null);
    const [saving, setSaving] = useState(false);
    const [revision, setRevision] = useState(record.revision);
    const [share, setShare] = useState(record.share);
    const [reloadPrompt, setReloadPrompt] = useState(false);
    const [reloading, setReloading] = useState(false);
    const [reloadError, setReloadError] = useState('');
    const [editing, setEditing] = useState(false);
    const host = useRef<HTMLDivElement>(null);
    const engine = useRef<EditorEngine | null>(null);
    const editInFlight = useRef(false);
    const saveInFlight = useRef(false);
    const currentName = useRef(name);

    useEffect(() => {
        const controller = new AbortController();
        const canvas = document.createElement('canvas');
        canvas.setAttribute('aria-label', '월드 3D 뷰포트');
        host.current!.append(canvas);
        function showLoadError(cause?: unknown) {
            if (controller.signal.aborted) return;
            setReady(false);
            setLoadError(cause instanceof ViewportInitError ? cause.message : '3D 월드를 불러오지 못했어요.');
        }
        canvas.addEventListener('webglcontextlost', showLoadError);
        void (async () => {
            try {
                const instance = await createEditorEngine(canvas, controller.signal, {
                    changed: setScene, selected: select, stats: setStats, history: setHistory,
                });
                if (controller.signal.aborted) return;
                engine.current = instance;
                const failures = await instance.load(source);
                if (controller.signal.aborted) return;
                if (failures.length) {
                    setLoadFailures(failures);
                    return;
                }
                setReady(true);
            } catch (cause) {
                showLoadError(cause);
            }
        })();
        function dispose() {
            canvas.removeEventListener('webglcontextlost', showLoadError);
            controller.abort();
            engine.current = null;
            editInFlight.current = false;
            canvas.remove();
        }
        function onPageHide(event: PageTransitionEvent) {
            if (!event.persisted) dispose();
        }
        window.addEventListener('pagehide', onPageHide);
        return () => {
            window.removeEventListener('pagehide', onPageHide);
            dispose();
        };
    }, [source, attempt]);

    const current = { ...scene, name };
    const dirty = hasWorldChanges(saved, current);
    const blocker = useBlocker(({ currentLocation, nextLocation }) =>
        dirty && Boolean(useAuth.getState().user) && currentLocation.pathname !== nextLocation.pathname);
    useEffect(() => setDirtyEditor(() => dirty), [dirty]);
    useEffect(() => {
        if (!dirty) return;
        function beforeUnload(event: BeforeUnloadEvent) {
            event.preventDefault();
            event.returnValue = true;
        }
        window.addEventListener('beforeunload', beforeUnload);
        return () => window.removeEventListener('beforeunload', beforeUnload);
    }, [dirty]);

    function changeName(next: string) {
        currentName.current = next;
        setName(next);
    }

    const busy = editing || history.busy;
    const disabled = !ready || busy || reloading;
    const selected = scene.objects.find((object) => object.instanceId === selectedId);
    const full = scene.objects.length >= objectLimit;
    const hasConflict = saveError instanceof ApiError && saveError.code === 'WORLD_CONFLICT';
    const canSave = !disabled && Boolean(name.trim()) && !saving && !hasConflict;
    const saveStatus = saving ? '저장 중' : saveError ? '저장 실패' : dirty ? '저장하지 않은 변경' : '저장됨';
    const toolState = {
        undo: !disabled && history.canUndo, redo: !disabled && history.canRedo,
        duplicate: !disabled && !!selected && !full,
        remove: !disabled && !!selected && !selected.locked, focus: !disabled && !!selected?.visible,
    };

    function run(operation: (instance: EditorEngine) => void | Promise<unknown>) {
        const instance = engine.current;
        if (disabled || editInFlight.current || !instance) return;
        setActionError('');
        try {
            const result = operation(instance);
            if (!result) return;
            editInFlight.current = true;
            setEditing(true);
            void result.catch((error: unknown) => {
                if (engine.current === instance) setActionError(messageForError(error));
            }).finally(() => {
                if (engine.current === instance) {
                    editInFlight.current = false;
                    setEditing(false);
                }
            });
        } catch (error) {
            setActionError(messageForError(error));
        }
    }

    async function save() {
        const instance = engine.current;
        if (!instance || !canSave || editInFlight.current || saveInFlight.current) return;
        saveInFlight.current = true;
        setSaving(true);
        setSaveError(null);
        const submittedName = currentName.current;
        try {
            const snapshot: WorldDocument = { ...instance.read(), name: submittedName.trim() };
            const updated = await api.saveWorld(snapshot.worldId, snapshot, revision);
            setSaved(updated.world);
            setRevision(updated.revision);
            setShare(updated.share);
            if (currentName.current === submittedName) changeName(updated.world.name);
        } catch (error) {
            setSaveError(error);
        } finally {
            saveInFlight.current = false;
            setSaving(false);
        }
    }

    function changeMode(next: GizmoMode) {
        run((instance) => { instance.setMode(next); setMode(next); });
    }

    function tool(command: keyof typeof toolState) {
        if (!toolState[command]) return;
        if (command === 'undo' || command === 'redo') {
            run((instance) => instance[command]());
            return;
        }
        if (!selected) return;
        if (command === 'duplicate') run((instance) => instance.duplicate(selected.instanceId));
        if (command === 'remove') run((instance) => instance.remove(selected.instanceId));
        if (command === 'focus') run((instance) => instance.focus(selected.instanceId));
    }

    function reloadScene(next: WorldDocument) {
        setLoadError('');
        setLoadFailures([]);
        setReady(false);
        setEditing(false);
        setMode('translate');
        select(null);
        setSource(next);
        setAttempt((value) => value + 1);
    }

    async function reloadLatest() {
        if (reloading) return;
        setReloading(true);
        setReloadError('');
        try {
            const latest = await api.getWorld(saved.worldId);
            setSaved(latest.world);
            setScene(latest.world);
            setRevision(latest.revision);
            setShare(latest.share);
            changeName(latest.world.name);
            setActionError('');
            setSaveError(null);
            setReloadPrompt(false);
            reloadScene(latest.world);
        } catch (error) {
            setReloadError(messageForError(error));
        } finally {
            setReloading(false);
        }
    }

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            const command = shortcutCommand(event);
            if (!command || blocker.state === 'blocked' || reloadPrompt || !ready) return;
            event.preventDefault();
            switch (command) {
                case 'save': void save(); return;
                case 'deselect': run((instance) => instance.select(null)); return;
                case 'translate': case 'rotate': case 'scale': changeMode(command); return;
                default: tool(command);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    });

    const absentAssets = missingAssetIds(saveError);
    return <section className="world-editor" aria-label="월드 에디터">
        <EditorToolbar name={name} onName={changeName} mode={mode} onMode={changeMode} snap={scene.settings.snap.enabled}
            onSnap={() => run((instance) => instance.setSnap({ ...scene.settings.snap, enabled: !scene.settings.snap.enabled }))}
            toolState={toolState} run={tool} pending={disabled} save={() => void save()} saveDisabled={!canSave} saveStatus={saveStatus}
            share={<ShareDialog worldId={saved.worldId} share={share} onShare={setShare} dirty={dirty} disabled={saving || reloading} />} />
        <div className="editor-body">
            <EditorLibrary objects={scene.objects} activeId={selectedId} disabled={disabled}
                add={(asset) => { if (!full) run((instance) => instance.add(asset)); }}
                select={(id) => run((instance) => instance.select(id))}
                update={(id, patch) => run((instance) => instance.update(id, patch))} />
            <section className="editor-stage" aria-label="뷰포트" data-ready={ready} data-busy={busy}>
                <div className="editor-canvas" ref={host} />
                <span className="editor-stage-label"><Layers3 size={15} /> {environmentName(scene.environmentId)}</span>
                {ready && scene.objects.length === 0 && <div className="editor-stage-empty">
                    <span><Box size={26} strokeWidth={1.45} /></span><p>왼쪽 라이브러리에서 오브젝트를 추가해 보세요.</p>
                </div>}
                {ready && <p className="editor-stage-hints"><Mouse size={14} /> 우클릭 드래그 회전 · 가운데 드래그 이동 · 휠 확대</p>}
                {!ready && <div className="editor-stage-overlay">
                    {(loadError || loadFailures.length > 0) ? <>
                        {loadFailures.length ? <>
                            <ErrorText>월드의 일부 오브젝트를 불러오지 못했어요.</ErrorText>
                            <ul className="editor-load-missing" aria-label="불러오지 못한 오브젝트">
                                {loadFailures.map(({ instanceId, assetId }) => <li key={instanceId}>
                                    <strong>{source.objects.find((object) => object.instanceId === instanceId)?.name ?? assetId}</strong>
                                    <small>{assetId}</small>
                                </li>)}
                            </ul>
                            <Button size="sm" onClick={() => {
                                const failed = new Set(loadFailures.map(({ instanceId }) => instanceId));
                                reloadScene({ ...source, objects: source.objects.filter(({ instanceId }) => !failed.has(instanceId)) });
                            }}>빠진 오브젝트를 빼고 열기</Button>
                        </> : <>
                            <ErrorText>{loadError}</ErrorText>
                            <Button size="sm" variant="secondary" onClick={() => {
                                const camera = engine.current?.read().camera ?? scene.camera;
                                reloadScene({ ...scene, camera });
                            }}>다시 불러오기</Button>
                        </>}
                        <Button asChild size="sm" variant="ghost"><Link to="/worlds">목록으로</Link></Button>
                    </> :
                        <div className="editor-stage-loading" role="status"><LoaderCircle className="animate-spin" /> 3D 월드를 불러오는 중…</div>}
                </div>}
                {(actionError || saveError != null) && <div className="editor-error-toast panel">
                    {actionError && <ErrorText>{actionError}</ErrorText>}
                    {saveError != null && <>
                        <ErrorText>{messageForError(saveError)}</ErrorText>
                        {absentAssets.length > 0 && <div className="editor-missing-assets">
                            <p>다음 오브젝트의 원본을 찾을 수 없어요. 해당 오브젝트를 제거한 뒤 다시 저장해 주세요.</p>
                            <ul>{absentAssets.map((id) => <li key={id}>{id}</li>)}</ul>
                        </div>}
                        {hasConflict ? <Button size="sm" variant="secondary" onClick={() => {
                            setReloadError('');
                            setReloadPrompt(true);
                        }}>최신으로 다시 불러오기</Button> :
                            <Button size="sm" variant="secondary" disabled={!canSave} onClick={() => void save()}>다시 시도</Button>}
                    </>}
                </div>}
            </section>
            <aside className="editor-inspector" aria-label="Inspector">
                <h2>{selected ? '오브젝트 설정' : '월드 설정'}</h2>
                {selected ? <ObjectInspector key={selected.instanceId} selected={selected} disabled={disabled} full={full}
                    transform={(patch) => run((instance) => instance.setTransform(selected.instanceId, patch))}
                    update={(patch) => run((instance) => instance.update(selected.instanceId, patch))}
                    duplicate={() => tool('duplicate')} remove={() => tool('remove')} focus={() => tool('focus')} /> :
                    <WorldInspector document={current} disabled={disabled}
                        setSnap={(snap) => run((instance) => instance.setSnap(snap))}
                        setGrid={(grid) => run((instance) => instance.setGrid(grid))}
                        setEnvironment={(id) => run((instance) => instance.setEnvironment(id))} />}
            </aside>
        </div>
        <EditorStatus objectCount={scene.objects.length} stats={ready ? stats : undefined} selection={selected?.name} />
        <AlertDialog.Root open={reloadPrompt} onOpenChange={(open) => { if (!reloading) setReloadPrompt(open); }}>
            <AlertDialog.Portal>
                <AlertDialog.Overlay className="dialog-overlay" />
                <AlertDialog.Content className="panel dialog-content">
                    <AlertDialog.Title>최신 월드를 불러올까요?</AlertDialog.Title>
                    <AlertDialog.Description>다시 불러오면 저장하지 않은 변경이 사라져요.</AlertDialog.Description>
                    {reloadError && <ErrorText>{reloadError}</ErrorText>}
                    <div className="asset-actions">
                        <AlertDialog.Cancel asChild><Button variant="secondary" disabled={reloading}>계속 편집</Button></AlertDialog.Cancel>
                        <Button variant="destructive" disabled={reloading} onClick={() => void reloadLatest()}>
                            {reloading ? '불러오는 중…' : '변경 버리고 불러오기'}
                        </Button>
                    </div>
                </AlertDialog.Content>
            </AlertDialog.Portal>
        </AlertDialog.Root>
        <AlertDialog.Root open={blocker.state === 'blocked'} onOpenChange={(open) => { if (!open) blocker.reset?.(); }}>
            <AlertDialog.Portal>
                <AlertDialog.Overlay className="dialog-overlay" />
                <AlertDialog.Content className="panel dialog-content">
                    <AlertDialog.Title>저장하지 않은 변경이 있어요</AlertDialog.Title>
                    <AlertDialog.Description>이동하면 마지막으로 저장한 뒤의 변경이 사라져요.</AlertDialog.Description>
                    <div className="asset-actions">
                        <AlertDialog.Cancel asChild><Button variant="secondary">계속 편집</Button></AlertDialog.Cancel>
                        <Button variant="destructive" onClick={() => blocker.proceed?.()}>저장하지 않고 이동</Button>
                    </div>
                </AlertDialog.Content>
            </AlertDialog.Portal>
        </AlertDialog.Root>
    </section>;
}
