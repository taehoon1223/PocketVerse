import { ArrowLeft, Copy, Focus, Keyboard, Magnet, Move, Redo2, RotateCw, Save, Scaling, Trash2, Undo2 } from 'lucide-react';
import { Link } from 'react-router';
import type { ReactNode } from 'react';
import type { GizmoMode, WorldStats } from '@pocketverse/engine';
import { numberFormat } from '../components/common';
import { Button } from '../components/ui/button';
import { objectLimit } from './library-panel';

const modes = [
    ['translate', '이동', 'W', Move], ['rotate', '회전', 'E', RotateCw], ['scale', '크기', 'R', Scaling],
] as const;

type Tool = 'undo' | 'redo' | 'duplicate' | 'remove' | 'focus';

export function EditorToolbar({ name, onName, mode, onMode, snap, onSnap, toolState, run, pending, save, saveDisabled, saveStatus, share }: {
    name: string; onName(value: string): void; mode: GizmoMode; onMode(mode: GizmoMode): void;
    snap: boolean; onSnap(): void; toolState: Record<Tool, boolean>; run(tool: Tool): void;
    pending: boolean; save(): void; saveDisabled: boolean; saveStatus: string; share: ReactNode;
}) {
    return <div className="editor-toolbar">
        <div className="editor-title">
            <Button asChild variant="ghost" size="icon-sm"><Link to="/worlds" aria-label="목록으로" title="목록으로"><ArrowLeft /></Link></Button>
            <input className="editor-world-name text-input" aria-label="월드 이름" value={name} maxLength={80} disabled={pending}
                onChange={(event) => onName(event.target.value)} />
        </div>
        <div className="editor-tools" role="toolbar" aria-label="월드 편집 도구">
            <div className="editor-tool-group">
                {modes.map(([value, label, key, Icon]) => <Button key={value} variant="ghost" size="sm" title={`${label} (${key})`}
                    aria-pressed={mode === value} disabled={pending} onClick={() => onMode(value)}><Icon /> <span>{label}</span></Button>)}
                <Button variant="ghost" size="sm" title="Snap 켜기 또는 끄기" aria-pressed={snap} disabled={pending} onClick={onSnap}>
                    <Magnet /> <span>Snap</span>
                </Button>
            </div>
            <div className="editor-tool-group">
                {([
                    ['undo', '실행 취소', 'Ctrl+Z', Undo2], ['redo', '다시 실행', 'Ctrl+Shift+Z', Redo2],
                    ['duplicate', '복제', 'Ctrl+D', Copy], ['remove', '삭제', 'Delete', Trash2], ['focus', '포커스', 'F', Focus],
                ] as const).map(([id, title, key, Icon]) => <Button key={id} variant="ghost" size="icon-sm"
                    aria-label={title} title={`${title} (${key})`} disabled={!toolState[id]} onClick={() => run(id)}><Icon /></Button>)}
            </div>
        </div>
        <div className="editor-save">
            <span role="status" data-state={saveStatus}>{saveStatus}</span>
            {share}
            <Button size="sm" title="저장 (Ctrl+S)" disabled={saveDisabled} onClick={save}><Save /> 저장</Button>
        </div>
    </div>;
}

export function EditorStatus({ objectCount, stats, selection }: { objectCount: number; stats?: WorldStats; selection?: string }) {
    return <footer className="editor-status">
        <span>오브젝트 <b>{objectCount}/{objectLimit}</b></span>
        <span>Gaussian <b>{stats ? numberFormat.format(stats.gaussianCount) : '—'}</b></span>
        <span>FPS <b>{stats && stats.fps > 0 ? Math.round(stats.fps) : '—'}</b></span>
        <span className="editor-status-selection">선택 <b>{selection ?? '없음'}</b></span>
        <details className="editor-help">
            <summary><Keyboard size={16} /> 단축키</summary>
            <dl>{([
                ['이동 · 회전 · 크기', 'W / E / R'], ['실행 취소', 'Ctrl+Z'], ['다시 실행', 'Ctrl+Shift+Z / Ctrl+Y'],
                ['복제', 'Ctrl+D'], ['삭제', 'Delete'], ['포커스', 'F'], ['저장', 'Ctrl+S'], ['선택 해제', 'Esc'],
            ]).map(([label, key]) => <div key={label}><dt>{label}</dt><dd><kbd>{key}</kbd></dd></div>)}</dl>
        </details>
    </footer>;
}
