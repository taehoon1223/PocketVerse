import { useState, type ComponentProps } from 'react';
import { displayNumber, editedNumber } from './number-field';

type InputProps = Pick<ComponentProps<'input'>, 'aria-label' | 'autoFocus' | 'disabled'>;

export function TextField({ value, onCommit, onFinish, ...props }: InputProps & {
    value: string; onCommit(value: string): void; onFinish?(): void;
}) {
    const [draft, setDraft] = useState<string>();
    return <input {...props} type="text" className="text-input" maxLength={80} value={draft ?? value}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
            setDraft(undefined);
            const next = draft?.trim();
            if (next && next !== value) onCommit(next);
            onFinish?.();
        }}
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur(); }} />;
}

export function NumberField({ value, onCommit, positive = false, rounded = false, ...props }: InputProps & {
    value: number; onCommit(value: number): void; positive?: boolean; rounded?: boolean;
}) {
    const [draft, setDraft] = useState<string>();
    const displayed = displayNumber(value, rounded);
    return <input {...props} type="number" className="text-input" step="any"
        value={draft ?? displayed}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
            setDraft(undefined);
            const next = editedNumber(draft, value, displayed, positive);
            if (next !== undefined) onCommit(next);
        }}
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur(); }} />;
}
