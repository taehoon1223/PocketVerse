import { Armchair, ArrowUpRight, Box, LayoutGrid, Pencil, Plus, Table, Trash2 } from 'lucide-react';
import { AlertDialog, Dialog } from 'radix-ui';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../api';
import { EmptyState, ErrorText, Loading, useApiResource } from '../components/common';
import { Button } from '../components/ui/button';
import type { WorldSummary } from '../contracts';
import { environmentName, environments } from '../environments';
import { messageForError } from '../errors';

const environmentIcons = { 'env.room': Armchair, 'env.desk': Table, 'env.gallery': LayoutGrid };
const updatedFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
type WorldAction = { type: 'create' } | { type: 'rename' | 'delete'; item: WorldSummary };

function EnvironmentIcon({ id, size = 34 }: { id: string; size?: number }) {
    const Icon = environmentIcons[id as keyof typeof environmentIcons] ?? Box;
    return <Icon size={size} strokeWidth={1.45} aria-hidden />;
}

export function WorldsPage() {
    const { data, error, reload } = useApiResource(api.listWorlds);
    const navigate = useNavigate();
    const [action, setAction] = useState<WorldAction | null>(null);
    const [actionError, setActionError] = useState('');
    const [name, setName] = useState('');
    const [environmentId, setEnvironmentId] = useState(environments[0].id);
    const [pending, setPending] = useState(false);

    function open(next: WorldAction) {
        setActionError('');
        setName(next.type === 'create' ? '' : next.item.name);
        setEnvironmentId(environments[0].id);
        setAction(next);
    }

    async function submit(event?: FormEvent) {
        event?.preventDefault();
        if (!action || pending || (action.type !== 'delete' && !name.trim())) return;
        setPending(true);
        setActionError('');
        try {
            if (action.type === 'create') {
                const { world } = await api.createWorld({ name: name.trim(), environmentId });
                setAction(null);
                void navigate('/worlds/' + world.worldId);
                return;
            }
            if (action.type === 'rename') await api.renameWorld(action.item.worldId, name.trim());
            else await api.deleteWorld(action.item.worldId);
            setAction(null);
            reload();
        } catch (cause) {
            setActionError(messageForError(cause));
        } finally {
            setPending(false);
        }
    }

    const create = <Button size="lg" onClick={() => open({ type: 'create' })}><Plus /> 새 월드</Button>;
    const creating = action?.type === 'create';
    const renaming = action?.type === 'rename';
    const deleting = action?.type === 'delete';
    const close = (next: boolean) => { if (!next && !pending) setAction(null); };

    return <div className="workspace worlds-page">
        <div className="page-heading heading-with-action">
            <div><h1>내 월드</h1><p>만든 오브젝트를 배치하고, 나만의 공간을 꾸며 보세요.</p></div>
            {data && data.items.length > 0 && create}
        </div>
        {error && <section className="state-card panel"><ErrorText>{error}</ErrorText>
            <Button variant="secondary" onClick={reload}>다시 불러오기</Button>
        </section>}
        {!data && !error && <Loading>월드 목록을 불러오는 중…</Loading>}
        {data?.items.length === 0 && <EmptyState title="아직 월드가 없어요" action={create}>
            방, 책상, 전시장 중 하나를 골라 첫 월드를 만들어 보세요.
        </EmptyState>}
        {data && data.items.length > 0 && <ul className="library-grid worlds-grid">
            {data.items.map((item) => <li className="panel world-card" key={item.worldId}>
                <Link className="world-card-link" to={'/worlds/' + item.worldId} aria-label={item.name}>
                    <div className="world-card-cover" data-environment={item.environmentId}>
                        <EnvironmentIcon id={item.environmentId} />
                        <ArrowUpRight className="world-card-arrow" size={17} aria-hidden />
                    </div>
                    <div className="world-card-label">
                        <h2>{item.name}</h2>
                        <p>{environmentName(item.environmentId)} <span>·</span> 오브젝트 {item.objectCount}개</p>
                        <time dateTime={item.updatedAt}>{updatedFormat.format(new Date(item.updatedAt))} 수정</time>
                    </div>
                </Link>
                <div className="world-card-actions">
                    <Button variant="ghost" size="icon-sm" aria-label={`${item.name} 이름 변경`} title="이름 변경"
                        onClick={() => open({ type: 'rename', item })}><Pencil /></Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`${item.name} 삭제`} title="월드 삭제" className="delete-button"
                        onClick={() => open({ type: 'delete', item })}><Trash2 /></Button>
                </div>
            </li>)}
        </ul>}
        <Dialog.Root open={creating || renaming} onOpenChange={close}>
            <Dialog.Portal>
                <Dialog.Overlay className="dialog-overlay" />
                <Dialog.Content className="panel dialog-content world-dialog" onEscapeKeyDown={(event) => {
                    if (pending) event.preventDefault();
                }} onInteractOutside={(event) => { if (pending) event.preventDefault(); }}>
                    <Dialog.Title>{creating ? '새 월드 만들기' : '월드 이름 변경'}</Dialog.Title>
                    <Dialog.Description>{creating ? '월드의 이름과 시작 환경을 골라 주세요.' : '월드에 사용할 새 이름을 입력해 주세요.'}</Dialog.Description>
                    <form className="world-form" onSubmit={submit}>
                        <label>월드 이름<input className="text-input" maxLength={80} required value={name} disabled={pending}
                            onChange={(event) => setName(event.target.value)} /></label>
                        {creating && <fieldset disabled={pending}>
                            <legend>환경</legend>
                            <div className="world-environment-options">
                                {environments.map((item) => <label key={item.id} className="option world-environment-option">
                                    <input type="radio" name="environment" value={item.id} checked={environmentId === item.id}
                                        onChange={() => setEnvironmentId(item.id)} />
                                    <span className="section-icon"><EnvironmentIcon id={item.id} size={20} /></span>
                                    <span><strong>{item.name}</strong><small>{item.description}</small></span>
                                </label>)}
                            </div>
                        </fieldset>}
                        {actionError && <ErrorText>{actionError}</ErrorText>}
                        <div className="asset-actions">
                            <Dialog.Close asChild><Button type="button" variant="secondary" disabled={pending}>취소</Button></Dialog.Close>
                            <Button type="submit" disabled={pending || !name.trim() || (renaming && name.trim() === action.item.name)}>
                                {pending ? '저장 중…' : creating ? '월드 만들기' : '이름 저장'}
                            </Button>
                        </div>
                    </form>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
        <AlertDialog.Root open={deleting} onOpenChange={close}>
            <AlertDialog.Portal>
                <AlertDialog.Overlay className="dialog-overlay" />
                <AlertDialog.Content className="panel dialog-content" onEscapeKeyDown={(event) => {
                    if (pending) event.preventDefault();
                }}>
                    <AlertDialog.Title>월드를 삭제할까요?</AlertDialog.Title>
                    <AlertDialog.Description>‘{deleting && action.item.name}’과 월드의 배치가 삭제돼요.</AlertDialog.Description>
                    {actionError && <ErrorText>{actionError}</ErrorText>}
                    <div className="asset-actions">
                        <AlertDialog.Cancel asChild><Button variant="secondary" disabled={pending}>취소</Button></AlertDialog.Cancel>
                        <Button variant="destructive" disabled={pending} onClick={() => void submit()}>{pending ? '삭제 중…' : '월드 삭제'}</Button>
                    </div>
                </AlertDialog.Content>
            </AlertDialog.Portal>
        </AlertDialog.Root>
    </div>;
}
