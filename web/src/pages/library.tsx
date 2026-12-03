import { Plus } from 'lucide-react';
import { Link } from 'react-router';
import { api } from '../api';
import { AssetDelete } from '../components/asset-delete';
import { AssetImage } from '../components/asset-image';
import { dateFormat, EmptyState, ErrorText, HomeLink, Loading, useApiResource } from '../components/common';
import { Button } from '../components/ui/button';
import { qualities } from '../contracts';

export function LibraryPage() {
    const { data, error, reload } = useApiResource(api.listAssets);
    return <div className="workspace library-page">
        <div className="page-heading heading-with-action">
            <div><h1>라이브러리</h1><p>내가 만든 3D 오브젝트를 모아 보세요.</p></div>
            {data && data.items.length > 0 && <Button size="lg" asChild><Link to="/"><Plus /> 새로 만들기</Link></Button>}
        </div>
        {error && <section className="state-card panel"><ErrorText>{error}</ErrorText>
            <Button variant="secondary" onClick={reload}>다시 불러오기</Button>
        </section>}
        {!data && !error && <Loading>라이브러리를 불러오는 중…</Loading>}
        {data?.items.length === 0 && <EmptyState title="아직 오브젝트가 없어요" action={<HomeLink>첫 오브젝트 만들기</HomeLink>}>
            사진 한 장으로 첫 3D 오브젝트를 만들어 보세요.
        </EmptyState>}
        {data && data.items.length > 0 && <ul className="library-grid">
            {data.items.map((item) => <li key={item.assetId} className="asset-card-item">
                <Link className="panel asset-card" to={'/assets/' + item.assetId}>
                    <div className="asset-thumb">
                        <AssetImage id={item.assetId} kind="thumbnail" src={item.urls?.thumbnail ?? item.thumbnailUrl}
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
