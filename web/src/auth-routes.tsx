import { KeyRound, LoaderCircle, UserRoundPlus } from 'lucide-react';
import { Fragment, useState, type FormEvent } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router';
import { authenticate, useAuth } from './auth';
import { ErrorText, Loading } from './components/common';
import { Button } from './components/ui/button';
import { errorMessages } from './errors';

export function protectedReturnTo(state: unknown) {
    const path = (state as { returnTo?: unknown } | null)?.returnTo;
    if (typeof path !== 'string' || !/^\/(?!\/)/.test(path) || /[\\\s]/.test(path)) return '/';
    return path;
}

export function RequireAuth() {
    const { ready, user } = useAuth();
    const { pathname, search, hash } = useLocation();
    if (!ready) return <Loading>로그인 상태를 확인하는 중…</Loading>;
    return user ? <Fragment key={user.id}><Outlet /></Fragment> :
        <Navigate to="/login" replace state={{ returnTo: pathname + search + hash }} />;
}

export function AuthPage({ signingUp = false }: { signingUp?: boolean }) {
    const location = useLocation();
    const { ready, user, signOutReason } = useAuth();
    const [pending, setPending] = useState(false);
    const [error, setError] = useState('');
    const [confirmEmail, setConfirmEmail] = useState(false);
    const title = signingUp ? '가입' : '로그인';
    const Icon = signingUp ? UserRoundPlus : KeyRound;
    if (user) return <Navigate to={protectedReturnTo(location.state)} replace />;
    if (!ready) return <Loading>로그인 상태를 확인하는 중…</Loading>;

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (pending) return;
        const values = new FormData(event.currentTarget);
        setPending(true);
        setError('');
        setConfirmEmail(false);
        try {
            setConfirmEmail(!await authenticate(String(values.get('email')).trim(), String(values.get('password')), signingUp));
        } catch {
            setError(signingUp ? '가입하지 못했어요. 이메일과 비밀번호를 확인해 주세요.' :
                '로그인하지 못했어요. 이메일과 비밀번호를 확인해 주세요.');
        } finally {
            setPending(false);
        }
    }

    return <div className="workspace auth-page">
        <section className="panel auth-card" aria-labelledby="auth-title">
            <span className="section-icon"><Icon size={21} /></span>
            <div className="page-heading compact">
                <h1 id="auth-title">{title}</h1>
                <p>{signingUp ? '이메일로 PocketVerse 계정을 만들어 보세요.' : '내 오브젝트와 월드를 이어서 만들어 보세요.'}</p>
            </div>
            <form className="auth-form" onSubmit={submit}>
                <label>이메일<input className="text-input" type="email" name="email" autoComplete="email" required disabled={pending} /></label>
                <label>비밀번호<input className="text-input" type="password" name="password"
                    autoComplete={signingUp ? 'new-password' : 'current-password'} minLength={signingUp ? 6 : undefined} required disabled={pending} /></label>
                {(error || (signOutReason === 'expired' && !signingUp)) && <ErrorText>{error || errorMessages.UNAUTHORIZED}</ErrorText>}
                {signOutReason === 'signed-out' && !signingUp && !error && <p role="status">로그아웃했어요.</p>}
                {confirmEmail && <p role="status">가입을 마치려면 이메일의 확인 링크를 열어 주세요.</p>}
                <span role="status" className="sr-only">{pending ? `${title} 처리 중…` : ''}</span>
                <Button type="submit" size="lg" disabled={pending}>{pending && <LoaderCircle className="animate-spin" aria-hidden="true" />}
                    {pending ? '처리 중…' : error ? title + ' 다시 시도' : title}</Button>
            </form>
            <p className="auth-switch">{signingUp ? '이미 계정이 있나요?' : '처음이신가요?'}{' '}
                <Link to={signingUp ? '/login' : '/signup'} state={location.state}>{signingUp ? '로그인' : '이메일로 가입'}</Link>
            </p>
        </section>
    </div>;
}
