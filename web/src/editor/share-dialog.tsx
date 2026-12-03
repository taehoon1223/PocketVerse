import { Check, Copy, Link2 } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useState } from 'react';
import { api } from '../api';
import { ErrorText } from '../components/common';
import { Button } from '../components/ui/button';
import type { WorldShare } from '../contracts';
import { messageForError } from '../errors';

export function ShareDialog({ worldId, share, onShare, dirty, disabled }: {
    worldId: string; share: WorldShare | null; onShare(share: WorldShare | null): void; dirty: boolean; disabled: boolean;
}) {
    const [pending, setPending] = useState(false);
    const [copied, setCopied] = useState(false);
    const [error, setError] = useState('');
    const link = share ? new URL(share.url, window.location.origin).href : undefined;

    async function changeShare() {
        if (pending) return;
        setPending(true);
        setCopied(false);
        setError('');
        try {
            if (share) {
                await api.revokeShare(worldId);
                onShare(null);
            } else onShare(await api.createShare(worldId));
        } catch (error) {
            setError(messageForError(error));
        } finally {
            setPending(false);
        }
    }

    async function copy() {
        if (!link) return;
        setError('');
        try {
            await navigator.clipboard.writeText(link);
            setCopied(true);
        } catch {
            setError('자동으로 복사하지 못했어요. 링크를 선택해 직접 복사해 주세요.');
        }
    }

    return <Dialog.Root onOpenChange={() => { setCopied(false); setError(''); }}>
        <Dialog.Trigger asChild><Button variant="secondary" size="sm" disabled={disabled}><Link2 /> 공유</Button></Dialog.Trigger>
        <Dialog.Portal>
            <Dialog.Overlay className="dialog-overlay" />
            <Dialog.Content className="panel dialog-content share-dialog"
                onEscapeKeyDown={(event) => { if (pending) event.preventDefault(); }}
                onPointerDownOutside={(event) => { if (pending) event.preventDefault(); }}>
                <Dialog.Title>월드 공유</Dialog.Title>
                <Dialog.Description>링크를 가진 사람은 저장된 월드를 볼 수 있어요.</Dialog.Description>
                {dirty && <p className="share-unsaved">저장하지 않은 변경이 있어요. 변경을 공유하려면 먼저 저장해 주세요.</p>}
                {link && <label className="share-link">공유 링크
                    <input className="text-input" readOnly value={link} onFocus={(event) => event.target.select()} />
                </label>}
                {error && <ErrorText>{error}</ErrorText>}
                <div className="asset-actions">
                    <Dialog.Close asChild><Button size="sm" variant="outline" disabled={pending}>닫기</Button></Dialog.Close>
                    {link && <Button size="sm" variant="destructive" disabled={pending} onClick={() => void changeShare()}>링크 폐기</Button>}
                    {link ? <Button size="sm" disabled={pending} onClick={() => void copy()}>
                        {copied ? <Check /> : <Copy />} {copied ? '복사했어요' : '링크 복사'}
                    </Button> : <Button size="sm" disabled={pending} onClick={() => void changeShare()}>
                        <Link2 /> {pending ? '만드는 중…' : '링크 만들기'}
                    </Button>}
                </div>
                {copied && <span role="status" className="sr-only">공유 링크를 복사했어요</span>}
            </Dialog.Content>
        </Dialog.Portal>
    </Dialog.Root>;
}
