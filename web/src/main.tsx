import '@fontsource-variable/plus-jakarta-sans';
import './styles.css';
import './worlds.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Link, NavLink, Outlet, useMatch, useParams } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { Globe2, Images, LogOut, Orbit, Sparkles } from 'lucide-react';
import { initializeAuth, isMock, logout, useAuth } from './auth';
import { AuthPage, RequireAuth } from './auth-routes';
import { EmptyState, HomeLink } from './components/common';
import { Button } from './components/ui/button';
import { CreatePage } from './pages/create';
import { JobPage } from './pages/job';
import { AssetPage } from './pages/asset';
import { LibraryPage } from './pages/library';
import { WorldsPage } from './pages/worlds';
import { WorldEditorPage } from './pages/world-editor';
import { SharedWorldPage } from './pages/shared-world';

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

function ShareRoute() {
    const { token } = useParams();
    return <SharedWorldPage key={token} token={token!} />;
}

function App() {
    const user = useAuth((state) => state.user);
    const shared = useMatch('/s/:token');
    return <>
        <header className="site-header">
            <div className={'header-inner' + (shared || !user ? ' header-minimal' : '')}>
                <Link to="/" className="wordmark" aria-label="PocketVerse 홈">
                    <span className="brand-icon"><Orbit size={23} strokeWidth={1.8} /></span>
                    <span>Pocket<span className="wordmark-accent">Verse</span></span>
                </Link>
                {user && !shared && <nav className="top-nav" aria-label="주 메뉴">
                    <NavLink to="/" end><Sparkles size={17} /> 생성</NavLink>
                    <NavLink to="/assets"><Images size={17} /> 라이브러리</NavLink>
                    <NavLink to="/worlds"><Globe2 size={17} /> 월드</NavLink>
                </nav>}
                <div className="header-account">
                    {isMock && <span className="mock-tag"><i /> MOCK 데이터</span>}
                    {user && !shared && <>
                        <span className="account-name" title={user.displayName}>{user.displayName}</span>
                        <Button variant="ghost" size="sm" onClick={() => void logout().catch(console.error)}><LogOut /> 로그아웃</Button>
                    </>}
                </div>
            </div>
        </header>
        <main><Outlet /></main>
    </>;
}

const router = createBrowserRouter([{
    element: <App />,
    children: [
        { path: '/login', element: <AuthPage key="login" /> },
        { path: '/signup', element: <AuthPage key="signup" signingUp /> },
        { path: '/s/:token', element: <ShareRoute /> },
        { element: <RequireAuth />, children: [
            { path: '/', element: <CreatePage /> },
            { path: '/jobs/:jobId', element: <JobRoute /> },
            { path: '/assets', element: <LibraryPage /> },
            { path: '/assets/:assetId', element: <AssetRoute /> },
            { path: '/worlds', element: <WorldsPage /> },
            { path: '/worlds/:worldId', element: <WorldRoute /> },
        ] },
        { path: '*', element: <div className="workspace"><EmptyState title="페이지를 찾을 수 없어요" action={<HomeLink />}>
            주소를 확인해 주세요.
        </EmptyState></div> },
    ],
}]);

initializeAuth();
createRoot(document.getElementById('root')!).render(<StrictMode><RouterProvider router={router} /></StrictMode>);
