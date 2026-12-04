import { ChevronLeft, Pencil } from 'lucide-react';
import { useCallback, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../api';
import { AssetDelete } from '../components/asset-delete';
import { AssetImage } from '../components/asset-image';
import { dateFormat, EmptyState, ErrorText, Loading, numberFormat, ResourceError, useApiResource } from '../components/common';
import { Preview } from '../components/preview';
import { Button } from '../components/ui/button';
import { qualities } from '../contracts';
import { messageForError } from '../errors';

export function AssetPage({ id }: { id: string }) {
    const navigate = useNavigate();
    const load = useCallback((signal: AbortSignal) => api.getAsset(id, signal), [id]);
    const { data, error, missing, setData, reload } = useApiResource(load);
    const [editing, setEditing] = useState(false);
    const [name, setName] = useState('');
    const [renaming, setRenaming] = useState(false);
    const [renameError, setRenameError] = useState('');

    async function rename(event: FormEvent) {
        event.preventDefault();
        if (!name.trim() || renaming || !data) return;
        setRenameError('');
        setRenaming(true);
        try {
            const { asset } = await api.renameAsset(id, name.trim());
            setData({ ...data, asset: { ...data.asset, name: asset.name } });
            setEditing(false);
        } catch (error) {
            setRenameError(messageForError(error));
        } finally {
            setRenaming(false);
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
        {!data && (missing ? <EmptyState title="오브젝트를 찾을 수 없어요" action={
            <Button asChild><Link to="/assets">라이브러리로</Link></Button>}>
            삭제되었거나 주소가 바뀌었을 수 있어요.
        </EmptyState> : error ? <ResourceError message={error} retry={reload} /> :
            <Loading>오브젝트 정보를 불러오는 중…</Loading>)}
        {data && asset && <div className="asset-grid">
            <Preview detail={data} />
            <aside className="asset-aside">
                <section className="panel reference-panel">
                    <div><h2>입력 사진</h2><p>생성에 사용한 이미지</p></div>
                    <div className="reference-image"><AssetImage id={id} kind="preview" src={data.urls.preview}
                        expiresAt={data.urlsExpireAt} alt="생성에 사용한 사진" /></div>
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
                            <input className="text-input" autoFocus maxLength={80} value={name} disabled={renaming}
                                onChange={(event) => setName(event.target.value)} />
                        </label>
                        {renameError && <ErrorText>{renameError}</ErrorText>}
                        <div className="asset-actions">
                            <Button type="button" variant="ghost" disabled={renaming} onClick={() => setEditing(false)}>취소</Button>
                            <Button type="submit" disabled={renaming || !name.trim() || name.trim() === asset.name}>저장</Button>
                        </div>
                    </form> : <div className="asset-actions">
                        <Button variant="outline" onClick={() => { setName(asset.name); setRenameError(''); setEditing(true); }}>
                            <Pencil /> 이름 변경
                        </Button>
                        <AssetDelete id={id} name={asset.name} onDeleted={() => void navigate('/assets', { replace: true })} />
                    </div>}
                </section>
            </aside>
        </div>}
    </div>;
}
