import { Box, ChevronRight, Eye, EyeOff, Images, Layers3, Lock, Pencil, Plus, Search, Unlock } from 'lucide-react';
import { Tabs } from 'radix-ui';
import { useState } from 'react';
import type { ObjectInstance } from '@pocketverse/engine';
import { api } from '../api';
import { AssetDelete } from '../components/asset-delete';
import { AssetImage } from '../components/asset-image';
import { ErrorText, Loading, useApiResource } from '../components/common';
import { Button } from '../components/ui/button';
import type { AssetSummary } from '../contracts';
import { TextField } from './fields';
import type { ObjectPatch } from './engine';

export const objectLimit = 64;

export function EditorLibrary({ objects, activeId, disabled, add, select, update }: {
    objects: ObjectInstance[]; activeId: string | null; disabled: boolean;
    add(asset: AssetSummary): void; select(id: string): void; update(id: string, patch: ObjectPatch): void;
}) {
    const { data, error, reload } = useApiResource(api.listAssets);
    const [query, setQuery] = useState('');
    const [editing, setEditing] = useState<string | null>(null);
    const assets = data?.items.filter((item) => item.name.toLocaleLowerCase('ko-KR').includes(query.trim().toLocaleLowerCase('ko-KR')));
    const full = objects.length >= objectLimit;

    return <aside className="editor-library" aria-label="라이브러리 및 계층">
        <Tabs.Root defaultValue="assets" className="editor-tabs">
            <Tabs.List className="editor-tab-list" aria-label="오브젝트 패널">
                <Tabs.Trigger value="assets"><Images size={16} /> 라이브러리</Tabs.Trigger>
                <Tabs.Trigger value="hierarchy"><Layers3 size={16} /> 계층 <span>{objects.length}</span></Tabs.Trigger>
            </Tabs.List>
            <Tabs.Content value="assets" className="editor-tab-pane">
                <label className="editor-search"><Search size={15} aria-hidden />
                    <input type="search" className="text-input" placeholder="오브젝트 검색" aria-label="오브젝트 검색"
                        value={query} onChange={(event) => setQuery(event.target.value)} />
                </label>
                {full && <p className="editor-notice" role="status">오브젝트가 64개에 도달했어요. 추가하려면 먼저 하나를 삭제해 주세요.</p>}
                {!data && !error && <Loading>오브젝트를 불러오는 중…</Loading>}
                {error && <div className="editor-pane-message"><ErrorText>{error}</ErrorText>
                    <Button size="sm" variant="secondary" onClick={reload}>다시 불러오기</Button></div>}
                {assets?.length === 0 && <p className="editor-pane-message">{query.trim() ? '검색 결과가 없어요.' : '라이브러리에 오브젝트가 없어요.'}</p>}
                {assets && assets.length > 0 && <ul className="editor-asset-grid">
                    {assets.map((item) => <li key={item.assetId}>
                        <button className="editor-asset-tile" type="button" disabled={disabled || full}
                            aria-label={`${item.name} 추가`} title={`${item.name} 추가`} onClick={() => add(item)}>
                            <span className="editor-tile-image"><AssetImage id={item.assetId} kind="thumbnail"
                                src={item.urls?.thumbnail ?? item.thumbnailUrl} expiresAt={item.urlsExpireAt} alt="" /><Plus size={15} /></span>
                            <span>{item.name}</span>
                        </button>
                        <div className="editor-tile-delete"><AssetDelete id={item.assetId} name={item.name} compact disabled={disabled} onDeleted={reload} /></div>
                    </li>)}
                </ul>}
            </Tabs.Content>
            <Tabs.Content value="hierarchy" className="editor-tab-pane editor-hierarchy">
                {objects.length === 0 && <p className="editor-pane-message">배치한 오브젝트가 없어요.</p>}
                <ul>{objects.map((item) => <li key={item.instanceId} data-active={item.instanceId === activeId}>
                    {editing === item.instanceId ? <TextField autoFocus aria-label={`${item.name} 이름 바꾸기`} value={item.name}
                        disabled={disabled} onFinish={() => setEditing(null)} onCommit={(name) => update(item.instanceId, { name })} /> :
                        <button type="button" className="editor-object-select" aria-pressed={item.instanceId === activeId}
                            disabled={disabled || !item.visible} onClick={() => select(item.instanceId)} title={item.name}>
                            <ChevronRight size={13} /><Box size={15} /><span>{item.name}</span>
                        </button>}
                    <Button size="icon-xs" variant="ghost" aria-label={`${item.name} 이름 변경`} title="이름 변경"
                        disabled={disabled} onClick={() => setEditing(item.instanceId)}><Pencil /></Button>
                    <Button size="icon-xs" variant="ghost" aria-label={`${item.name} ${item.visible ? '숨기기' : '표시하기'}`}
                        title={item.visible ? '숨기기' : '표시하기'} disabled={disabled}
                        onClick={() => update(item.instanceId, { visible: !item.visible })}>{item.visible ? <Eye /> : <EyeOff />}</Button>
                    <Button size="icon-xs" variant="ghost" aria-label={`${item.name} ${item.locked ? '잠금 해제' : '잠그기'}`}
                        title={item.locked ? '잠금 해제' : '잠그기'} disabled={disabled}
                        onClick={() => update(item.instanceId, { locked: !item.locked })}>{item.locked ? <Lock /> : <Unlock />}</Button>
                </li>)}</ul>
            </Tabs.Content>
        </Tabs.Root>
    </aside>;
}
