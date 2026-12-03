import '@fontsource-variable/plus-jakarta-sans';
import './styles.css';
import './worlds.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Link, NavLink, Outlet, useParams } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { Globe2, Images, Orbit, Sparkles } from 'lucide-react';
import { isMock } from './api';
import { EmptyState, HomeLink } from './components/common';
import { CreatePage } from './pages/create';
import { JobPage } from './pages/job';
import { AssetPage } from './pages/asset';
import { LibraryPage } from './pages/library';
import { WorldsPage } from './pages/worlds';
import { WorldEditorPage } from './pages/world-editor';

function JobRoute() {
    const { jobId } = useParams();
    return <JobPage key={jobId} id={jobId!} />;
}

function AssetRoute() {
    const { assetId } = useParams();
    return <AssetPage key={assetId} id={assetId!} />;
}

function WorldRoute() {
    const { worldId } = useParams();
    return <WorldEditorPage key={worldId} id={worldId!} />;
}

function App() {
    return <>
        <header className="site-header">
            <div className="header-inner">
                <Link to="/" className="wordmark" aria-label="PocketVerse 홈">
                    <span className="brand-icon"><Orbit size={23} strokeWidth={1.8} /></span>
                    <span>Pocket<span className="wordmark-accent">Verse</span></span>
                </Link>
                <nav className="top-nav" aria-label="주 메뉴">
                    <NavLink to="/" end><Sparkles size={17} /> 생성</NavLink>
                    <NavLink to="/assets"><Images size={17} /> 라이브러리</NavLink>
                    <NavLink to="/worlds"><Globe2 size={17} /> 월드</NavLink>
                </nav>
                {isMock && <span className="mock-tag"><i /> MOCK 데이터</span>}
            </div>
        </header>
        <main><Outlet /></main>
    </>;
}

const router = createBrowserRouter([{
    element: <App />,
    children: [
        { path: '/', element: <CreatePage /> },
        { path: '/jobs/:jobId', element: <JobRoute /> },
        { path: '/assets', element: <LibraryPage /> },
        { path: '/assets/:assetId', element: <AssetRoute /> },
        { path: '/worlds', element: <WorldsPage /> },
        { path: '/worlds/:worldId', element: <WorldRoute /> },
        { path: '*', element: <div className="workspace"><EmptyState title="페이지를 찾을 수 없어요" action={<HomeLink />}>
            주소를 확인해 주세요.
        </EmptyState></div> },
    ],
}]);

createRoot(document.getElementById('root')!).render(<StrictMode><RouterProvider router={router} /></StrictMode>);
