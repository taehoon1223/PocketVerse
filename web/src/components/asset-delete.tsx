import { Trash2 } from 'lucide-react';
import { AlertDialog } from 'radix-ui';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api';
import { assetUsage, messageForError } from '../errors';
import { ErrorText } from './common';
import { Button } from './ui/button';

export function AssetDelete({ id, name, compact = false, disabled, onDeleted }: {
    id: string; name: string; compact?: boolean; disabled?: boolean; onDeleted(): void;
}) {
    const [open, setOpen] = useState(false);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState<unknown>(null);
    const worlds = assetUsage(error);

    async function remove() {
        setError(null);
        setPending(true);
        try {
            await api.deleteAsset(id);
            setOpen(false);
            onDeleted();
        } catch (cause) {
            setError(cause);
        } finally {
            setPending(false);
        }
    }

    return <AlertDialog.Root open={open} onOpenChange={(next) => {
        if (pending) return;
        if (next) setError(null);
        setOpen(next);
    }}>
        <AlertDialog.Trigger asChild>
            <Button variant="ghost" size={compact ? 'icon-sm' : 'default'} className="delete-button" disabled={disabled}
                aria-label={compact ? `${name} 오브젝트 삭제` : undefined} title={compact ? '라이브러리에서 삭제' : undefined}>
                <Trash2 /> {!compact && '삭제'}
            </Button>
        </AlertDialog.Trigger>
        <AlertDialog.Portal>
            <AlertDialog.Overlay className="dialog-overlay" />
            <AlertDialog.Content className="panel dialog-content" onEscapeKeyDown={(event) => {
                if (pending) event.preventDefault();
            }}>
                <AlertDialog.Title>오브젝트를 삭제할까요?</AlertDialog.Title>
                <AlertDialog.Description>‘{name}’이 라이브러리에서 삭제돼요. 삭제한 오브젝트는 복구할 수 없어요.</AlertDialog.Description>
                {error != null && <ErrorText>{messageForError(error)}</ErrorText>}
                {worlds.length > 0 && <ul className="usage-worlds" aria-label="오브젝트를 사용하는 월드">
                    {worlds.map((world) => <li key={world.worldId}>
                        <Link to={'/worlds/' + world.worldId} onClick={() => setOpen(false)}>{world.name}</Link>
                    </li>)}
                </ul>}
                <div className="asset-actions">
                    <AlertDialog.Cancel asChild><Button variant="secondary" disabled={pending}>취소</Button></AlertDialog.Cancel>
                    <Button variant="destructive" disabled={pending} onClick={() => void remove()}>
                        {pending ? '삭제 중…' : '오브젝트 삭제'}
                    </Button>
                </div>
            </AlertDialog.Content>
        </AlertDialog.Portal>
    </AlertDialog.Root>;
}
