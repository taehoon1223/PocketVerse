import { ChevronLeft, Pencil, Trash2 } from 'lucide-react';
import { AlertDialog } from 'radix-ui';
import { useCallback, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../api';
import { AssetImage } from '../components/asset-image';
import { dateFormat, ErrorText, Loading, numberFormat, useApiResource } from '../components/common';
import { Preview } from '../components/preview';
import { Button } from '../components/ui/button';
import { qualities } from '../contracts';
import { messageForError } from '../errors';

export function AssetPage({ id }: { id: string }) {
    const navigate = useNavigate();
    const load = useCallback((signal: AbortSignal) => api.getAsset(id, signal), [id]);
    const { data, error, setData, reload } = useApiResource(load);
    const [editing, setEditing] = useState(false);
    const [name, setName] = useState('');
    const [action, setAction] = useState<'rename' | 'delete' | null>(null);
    const [renameError, setRenameError] = useState('');
    const [deleteError, setDeleteError] = useState('');
    const [confirming, setConfirming] = useState(false);

    async function rename(event: FormEvent) {
        event.preventDefault();
        if (!name.trim() || action || !data) return;
        setRenameError('');
        setAction('rename');
        try {
            const { asset } = await api.renameAsset(id, name.trim());
            setData({ ...data, asset: { ...data.asset, name: asset.name } });
            setEditing(false);
        } catch (error) {
            setRenameError(messageForError(error));
        } finally {
            setAction(null);
        }
    }

    async function remove() {
        if (action) return;
        setDeleteError('');
        setAction('delete');
        try {
            await api.deleteAsset(id);
            void navigate('/assets', { replace: true });
        } catch (error) {
            setDeleteError(messageForError(error));
            setAction(null);
        }
    }

    const asset = data?.asset;
    const seconds = asset?.metrics?.totalSeconds;
    return <div className="workspace">
        <Link className="back-link" to="/assets"><ChevronLeft size={17} /> 라이브러리</Link>
        <div className="page-heading compact">
            <h1>{asset?.name ?? '오브젝트 미리보기'}</h1>
            {asset && <p>{dateFormat.format(new Date(asset.createdAt))} 생성</p>}
        </div>
        {!data && (error ? <section className="state-card panel"><ErrorText>{error}</ErrorText>
            <Button variant="secondary" onClick={reload}>다시 불러오기</Button>
        </section> : <Loading>오브젝트 정보를 불러오는 중…</Loading>)}
        {data && asset && <div className="asset-grid">
            <Preview id={asset.assetId} normalization={asset.normalization} url={data.urls.ply} />
            <aside className="asset-aside">
                <section className="panel reference-panel">
                    <div><h2>입력 사진</h2><p>생성에 사용한 이미지</p></div>
                    <div className="reference-image"><AssetImage src={data.urls.preview} alt="생성에 사용한 사진" /></div>
                </section>
                <section className="panel metadata-panel">
                    <h2>오브젝트 정보</h2>
                    <dl className="metadata">
                        <div><dt>Gaussian 수</dt><dd>{numberFormat.format(asset.ply.gaussianCount)}</dd></div>
                        <div><dt>파일 크기</dt><dd>{(asset.ply.fileSizeBytes / 1_000_000).toFixed(1)} MB</dd></div>
                        <div><dt>품질</dt><dd>{qualities[asset.source.quality].label}</dd></div>
                        <div><dt>시드</dt><dd>{asset.source.seed}</dd></div>
                        <div><dt>생성 시간</dt><dd>{seconds === undefined ? '기록 없음' : seconds.toFixed(1) + '초'}</dd></div>
                    </dl>
                    {editing ? <form onSubmit={rename} className="rename-form">
                        <label>오브젝트 이름
                            <input className="text-input" autoFocus maxLength={80} value={name} disabled={action === 'rename'}
                                onChange={(event) => setName(event.target.value)} />
                        </label>
                        {renameError && <ErrorText>{renameError}</ErrorText>}
                        <div className="asset-actions">
                            <Button type="button" variant="ghost" disabled={action === 'rename'} onClick={() => setEditing(false)}>취소</Button>
                            <Button type="submit" disabled={Boolean(action) || !name.trim() || name.trim() === asset.name}>저장</Button>
                        </div>
                    </form> : <div className="asset-actions">
                        <Button variant="outline" onClick={() => { setName(asset.name); setRenameError(''); setEditing(true); }}>
                            <Pencil /> 이름 변경
                        </Button>
                        <AlertDialog.Root open={confirming} onOpenChange={(open) => {
                            if (action === 'delete') return;
                            if (open) setDeleteError('');
                            setConfirming(open);
                        }}>
                            <AlertDialog.Trigger asChild><Button variant="ghost" className="delete-button"><Trash2 /> 삭제</Button></AlertDialog.Trigger>
                            <AlertDialog.Portal>
                                <AlertDialog.Overlay className="dialog-overlay" />
                                <AlertDialog.Content className="panel dialog-content" onEscapeKeyDown={(event) => {
                                    if (action === 'delete') event.preventDefault();
                                }}>
                                    <AlertDialog.Title>오브젝트를 삭제할까요?</AlertDialog.Title>
                                    <AlertDialog.Description>‘{asset.name}’이 라이브러리에서 삭제돼요. 삭제한 오브젝트는 복구할 수 없어요.</AlertDialog.Description>
                                    {deleteError && <ErrorText>{deleteError}</ErrorText>}
                                    <div className="asset-actions">
                                        <AlertDialog.Cancel asChild><Button variant="secondary" disabled={action === 'delete'}>취소</Button></AlertDialog.Cancel>
                                        <Button variant="destructive" disabled={Boolean(action)} onClick={() => void remove()}>
                                            {action === 'delete' ? '삭제 중…' : '오브젝트 삭제'}
                                        </Button>
                                    </div>
                                </AlertDialog.Content>
                            </AlertDialog.Portal>
                        </AlertDialog.Root>
                    </div>}
                </section>
            </aside>
        </div>}
    </div>;
}
