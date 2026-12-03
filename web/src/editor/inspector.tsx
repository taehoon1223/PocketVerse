import { Focus, Link2, Copy, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { ObjectInstance, SnapSettings, Transform, Vec3Tuple, WorldDocument } from '@pocketverse/engine';
import { Button } from '../components/ui/button';
import { environments } from '../environments';
import { eulerToQuaternion, quaternionToEuler } from './editing';
import { NumberField, TextField } from './fields';

export type ObjectPatch = Partial<Pick<ObjectInstance, 'name' | 'visible' | 'locked'>>;
export type GridSettings = WorldDocument['settings']['grid'];

export function Toggle({ checked, children, onChange, disabled }: {
    checked: boolean; children: ReactNode; onChange(value: boolean): void; disabled?: boolean;
}) {
    return <label className="editor-toggle">
        <span>{children}</span><input type="checkbox" role="switch" checked={checked} disabled={disabled}
            onChange={(event) => onChange(event.target.checked)} />
    </label>;
}

function VectorField({ label, values, onChange, disabled }: {
    label: string; values: Vec3Tuple; onChange(axis: number, value: number): void; disabled: boolean;
}) {
    return <fieldset className="editor-vector" disabled={disabled}>
        <legend>{label}</legend>
        <div>{['X', 'Y', 'Z'].map((axis, index) => <label key={axis}>
            <span>{axis}</span><NumberField aria-label={`${label} ${axis}`} value={values[index]} onCommit={(value) => onChange(index, value)} />
        </label>)}</div>
    </fieldset>;
}

export function ObjectInspector({ selected, disabled, full, transform, update, duplicate, remove, focus }: {
    selected: ObjectInstance; disabled: boolean; full: boolean;
    transform(patch: Partial<Transform>): void; update?: (patch: ObjectPatch) => void;
    duplicate(): void; remove(): void; focus?: () => void;
}) {
    const [proportional, setProportional] = useState(true);
    const { name, position, rotation, scale, visible, locked } = selected;
    const angles = quaternionToEuler(rotation);
    const transformDisabled = disabled || locked;
    const replace = (values: Vec3Tuple, axis: number, value: number) => {
        const result: Vec3Tuple = [...values];
        result[axis] = value;
        return result;
    };

    return <>
        <div className="editor-inspector-group">
            <label>오브젝트 이름<TextField aria-label="오브젝트 이름" value={name} disabled={disabled || !update}
                onCommit={(next) => update?.({ name: next })} /></label>
            {locked && <small>잠금 상태에서는 변환하거나 삭제할 수 없어요.</small>}
        </div>
        <div className="editor-inspector-group">
            <VectorField label="위치" values={position} disabled={transformDisabled}
                onChange={(axis, value) => transform({ position: replace(position, axis, value) })} />
            <VectorField label="회전 (°)" values={angles} disabled={transformDisabled}
                onChange={(axis, value) => transform({ rotation: eulerToQuaternion(replace(angles, axis, value)) })} />
            <VectorField label="크기" values={scale} disabled={transformDisabled} onChange={(axis, value) => {
                const ratio = scale[axis] === 0 ? 1 : value / scale[axis];
                const next = proportional ? replace([scale[0] * ratio, scale[1] * ratio, scale[2] * ratio], axis, value) : replace(scale, axis, value);
                if (next.every(Number.isFinite)) transform({ scale: next });
            }} />
            <Toggle checked={proportional} disabled={transformDisabled} onChange={setProportional}><Link2 size={14} /> 비율 고정</Toggle>
        </div>
        <div className="editor-inspector-group">
            <Toggle checked={visible} disabled={disabled || !update} onChange={(value) => update?.({ visible: value })}>표시</Toggle>
            <Toggle checked={locked} disabled={disabled || !update} onChange={(value) => update?.({ locked: value })}>잠금</Toggle>
            <div className="editor-inspector-actions">
                <Button size="sm" variant="secondary" disabled={disabled || full} onClick={duplicate}><Copy /> 복제</Button>
                <Button size="sm" variant="secondary" disabled={disabled || !focus || !visible} onClick={focus}><Focus /> 포커스</Button>
                <Button size="sm" variant="ghost" className="delete-button" disabled={transformDisabled} onClick={remove}><Trash2 /> 삭제</Button>
            </div>
        </div>
    </>;
}

export function WorldInspector({ document, disabled, setEnvironment, setGrid, setSnap }: {
    document: WorldDocument; disabled: boolean; setEnvironment?: (id: string) => void;
    setGrid?: (grid: GridSettings) => void; setSnap(snap: SnapSettings): void;
}) {
    const { grid, snap } = document.settings;
    return <>
        <div className="editor-inspector-group">
            <label>환경<select className="text-input" value={document.environmentId} disabled={disabled || !setEnvironment}
                onChange={(event) => setEnvironment?.(event.target.value)}>
                {environments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>
        </div>
        <div className="editor-inspector-group">
            <Toggle checked={grid.visible} disabled={disabled || !setGrid} onChange={(visible) => setGrid?.({ ...grid, visible })}>그리드 표시</Toggle>
            <label>그리드 간격 (m)<NumberField value={grid.size} positive disabled={disabled || !setGrid}
                onCommit={(size) => setGrid?.({ ...grid, size })} /></label>
        </div>
        <div className="editor-inspector-group">
            <Toggle checked={snap.enabled} disabled={disabled} onChange={(enabled) => setSnap({ ...snap, enabled })}>Snap</Toggle>
            {([
                ['translate', '이동 간격 (m)'], ['rotateDeg', '회전 간격 (°)'], ['scale', '크기 간격'],
            ] as const).map(([key, label]) => <label key={key}>{label}
                <NumberField value={snap[key]} positive disabled={disabled} onCommit={(value) => setSnap({ ...snap, [key]: value })} />
            </label>)}
        </div>
    </>;
}
