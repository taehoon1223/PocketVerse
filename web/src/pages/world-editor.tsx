import { Box, ChevronLeft, Layers3, LoaderCircle, Mouse } from 'lucide-react';
import { AlertDialog } from 'radix-ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useBlocker } from 'react-router';
import type { GizmoMode, WorldDocument, WorldStats } from '@pocketverse/engine';
import { api } from '../api';
import { ErrorText, Loading, useApiResource } from '../components/common';
import { Button } from '../components/ui/button';
import type { WorldRecord } from '../contracts';
import { hasWorldChanges, shortcutCommand } from '../editor/editing';
import { createEditorEngine, type EditorEngine } from '../editor/engine';
import { ObjectInspector, WorldInspector } from '../editor/inspector';
import { EditorLibrary, objectLimit } from '../editor/library-panel';
import { EditorStatus, EditorToolbar } from '../editor/toolbar';
import { environmentName } from '../environments';
import { messageForError, missingAssetIds } from '../errors';

export function WorldEditorPage({ id }: { id: string }) {
    const load = useCallback((signal: AbortSignal) => api.getWorld(id, signal), [id]);
    const { data, error, reload } = useApiResource(load);
    if (data) return <Editor record={data} />;
    return <div className="workspace">
        <Link className="back-link" to="/worlds"><ChevronLeft size={17} /> 월드 목록</Link>
        {error ? <section className="state-card panel"><ErrorText>{error}</ErrorText>
            <Button variant="secondary" onClick={reload}>다시 불러오기</Button>
        </section> : <Loading>월드를 불러오는 중…</Loading>}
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
    const [loadError, setLoadError] = useState(false);
    const [actionError, setActionError] = useState('');
    const [saveError, setSaveError] = useState<unknown>(null);
    const [saving, setSaving] = useState(false);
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
        function showLoadError() {
            if (controller.signal.aborted) return;
            setReady(false);
            setLoadError(true);
        }
        canvas.addEventListener('webglcontextlost', showLoadError);
        void (async () => {
            try {
                const instance = await createEditorEngine(canvas, controller.signal, {
                    changed: setScene, selected: select, stats: setStats,
                });
                if (controller.signal.aborted) return;
                engine.current = instance;
                await instance.load(source);
                if (!controller.signal.aborted) setReady(true);
            } catch {
                showLoadError();
            }
        })();
        return () => {
            canvas.removeEventListener('webglcontextlost', showLoadError);
            controller.abort();
            engine.current = null;
            canvas.remove();
        };
    }, [source, attempt]);

    const current = { ...scene, name };
    const dirty = hasWorldChanges(saved, current);
    const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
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

    const disabled = !ready || editing;
    const selected = scene.objects.find((object) => object.instanceId === selectedId);
    const full = scene.objects.length >= objectLimit;
    const canSave = ready && Boolean(name.trim()) && !editing && !saving;
    const saveStatus = saving ? '저장 중' : saveError ? '저장 실패' : dirty ? '저장하지 않은 변경' : '저장됨';
    const toolState = {
        undo: false, redo: false, duplicate: !disabled && !!selected && !full,
        remove: !disabled && !!selected && !selected.locked, focus: false,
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
                editInFlight.current = false;
                if (engine.current === instance) setEditing(false);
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
            const updated = await api.saveWorld(snapshot.worldId, snapshot);
            setSaved(updated.world);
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
        if (!toolState[command] || !selected) return;
        if (command === 'duplicate') run((instance) => instance.duplicate(selected.instanceId));
        if (command === 'remove') run((instance) => instance.remove(selected.instanceId));
    }

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            const command = shortcutCommand(event);
            if (!command || blocker.state === 'blocked' || !ready) return;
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
            toolState={toolState} run={tool} pending={disabled} save={() => void save()} saveDisabled={!canSave} saveStatus={saveStatus} />
        <div className="editor-body">
            <EditorLibrary objects={scene.objects} activeId={selectedId} disabled={disabled}
                add={(asset) => { if (!full) run((instance) => instance.add(asset)); }}
                select={(id) => run((instance) => instance.select(id))} />
            <section className="editor-stage" aria-label="뷰포트" data-busy={editing}>
                <div className="editor-canvas" ref={host} />
                <span className="editor-stage-label"><Layers3 size={15} /> {environmentName(scene.environmentId)}</span>
                {ready && scene.objects.length === 0 && <div className="editor-stage-empty">
                    <span><Box size={26} strokeWidth={1.45} /></span><p>왼쪽 라이브러리에서 오브젝트를 추가해 보세요.</p>
                </div>}
                {ready && <p className="editor-stage-hints"><Mouse size={14} /> 우클릭 드래그 회전 · 가운데 드래그 이동 · 휠 확대</p>}
                {!ready && <div className="editor-stage-overlay">
                    {loadError ? <><ErrorText>3D 월드를 불러오지 못했어요.</ErrorText>
                        <Button size="sm" variant="secondary" onClick={() => {
                            setLoadError(false);
                            setMode('translate');
                            setSource(scene);
                            setAttempt((value) => value + 1);
                        }}>다시 불러오기</Button>
                        <Button asChild size="sm" variant="ghost"><Link to="/worlds">월드 목록</Link></Button></> :
                        <div className="editor-stage-loading" role="status"><LoaderCircle className="animate-spin" /> 3D 월드를 불러오는 중…</div>}
                </div>}
                {(actionError || saveError != null) && <div className="editor-error-toast panel">
                    {actionError && <ErrorText>{actionError}</ErrorText>}
                    {saveError != null && <>
                        <ErrorText>{messageForError(saveError)}</ErrorText>
                        {absentAssets.length > 0 && <div className="editor-missing-assets">
                            <p>다음 Asset을 찾을 수 없어요. 해당 오브젝트를 제거한 뒤 다시 저장해 주세요.</p>
                            <ul>{absentAssets.map((id) => <li key={id}>{id}</li>)}</ul>
                        </div>}
                        <Button size="sm" variant="secondary" disabled={!canSave} onClick={() => void save()}>다시 시도</Button>
                    </>}
                </div>}
            </section>
            <aside className="editor-inspector" aria-label="Inspector">
                <h2>{selected ? '오브젝트 설정' : '월드 설정'}</h2>
                {selected ? <ObjectInspector key={selected.instanceId} selected={selected} disabled={disabled} full={full}
                    transform={(patch) => run((instance) => instance.setTransform(selected.instanceId, patch))}
                    duplicate={() => tool('duplicate')} remove={() => tool('remove')} /> :
                    <WorldInspector document={current} disabled={disabled} setSnap={(snap) => run((instance) => instance.setSnap(snap))} />}
            </aside>
        </div>
        <EditorStatus objectCount={scene.objects.length} stats={ready ? stats : undefined} selection={selected?.name} />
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
