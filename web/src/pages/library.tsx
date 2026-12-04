import { Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api';
import { searchAssets } from '../asset-search';
import { AssetDelete } from '../components/asset-delete';
import { AssetImage } from '../components/asset-image';
import { dateFormat, EmptyState, HomeLink, Loading, ResourceError, useApiResource } from '../components/common';
import { Button } from '../components/ui/button';
import { qualities } from '../contracts';

export function LibraryPage() {
    const { data, error, reload } = useApiResource(api.listAssets);
    const [query, setQuery] = useState('');
    const matches = data && searchAssets(data.items, query);
    return <div className="workspace library-page">
        <div className="page-heading heading-with-action">
            <div><h1>라이브러리</h1><p>내가 만든 3D 오브젝트를 모아 보세요.</p></div>
            {data && data.items.length > 0 && <Button size="lg" asChild><Link to="/"><Plus /> 새로 만들기</Link></Button>}
        </div>
        {error && <ResourceError message={error} retry={reload} />}
        {!data && !error && <Loading>라이브러리를 불러오는 중…</Loading>}
        {data?.items.length === 0 && <EmptyState title="아직 오브젝트가 없어요" action={<HomeLink>첫 오브젝트 만들기</HomeLink>}>
            사진 한 장으로 첫 3D 오브젝트를 만들어 보세요.
        </EmptyState>}
        {data && data.items.length > 0 && <>
            <label className="library-search"><Search size={18} aria-hidden="true" />
                <input type="search" className="text-input" placeholder="오브젝트 검색" aria-label="오브젝트 검색"
                    value={query} onChange={(event) => setQuery(event.target.value)} />
            </label>
            {matches?.length === 0 && <EmptyState title="검색 결과가 없어요" action={
                <Button variant="secondary" onClick={() => setQuery('')}>검색 지우기</Button>}>
                다른 이름으로 찾아보세요.
            </EmptyState>}
        </>}
        {matches && matches.length > 0 && <ul className="library-grid">
            {matches.map((item) => <li key={item.assetId} className="asset-card-item">
                <Link className="panel asset-card" to={'/assets/' + item.assetId}>
                    <div className="asset-thumb">
                        <AssetImage id={item.assetId} kind="thumbnail" src={item.thumbnailUrl}
                            expiresAt={item.urlsExpireAt} alt="" />
                        <span>{qualities[item.quality].label}</span>
                    </div>
                    <div className="asset-card-label">
                        <h2>{item.name}</h2>
                        <p>{dateFormat.format(new Date(item.createdAt))} <span>·</span> {(item.fileSizeBytes / 1_000_000).toFixed(1)} MB</p>
                    </div>
                </Link>
                <div className="asset-card-delete"><AssetDelete id={item.assetId} name={item.name} compact onDeleted={reload} /></div>
            </li>)}
        </ul>}
    </div>;
}
