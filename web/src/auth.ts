import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { create } from 'zustand';
import { useDraft } from './draft';
import { ApiError } from './errors';

export const isMock = import.meta.env.VITE_API_MODE === 'mock';
const mockSessionKey = 'pocketverse:mock:session';
type User = { id: string; displayName: string };

type SignOutReason = 'expired' | 'signed-out';

export const useAuth = create<{ user: User | null; ready: boolean; signOutReason?: SignOutReason }>(() => ({
    user: null, ready: false,
}));

let client: SupabaseClient | undefined;
let initialized = false;
let epoch = 0;
let signingOut: Promise<unknown> | undefined;
let dirtyEditor: (() => boolean) | undefined;

function supabase() {
    if (!client) {
        const url = import.meta.env.VITE_SUPABASE_URL;
        const publicKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
        if (!url || !publicKey) throw new Error('Supabase 공개 설정을 확인해 주세요.');
        client = createClient(url, publicKey, { auth: { persistSession: true, autoRefreshToken: true } });
    }
    return client;
}

function setUser(user: User | null, signOutReason?: SignOutReason) {
    const previous = useAuth.getState().user;
    if (previous?.id !== user?.id) {
        epoch++;
        if (previous) useDraft.getState().reset();
    }
    useAuth.setState({ user, ready: true, signOutReason });
}

function sessionUser(session: Session): User {
    return { id: session.user.id, displayName: session.user.email?.split('@')[0] || '사용자' };
}

function mockUser(email: string): User {
    return { id: 'mock-user', displayName: email.split('@')[0] };
}

export function initializeAuth() {
    if (initialized) return;
    initialized = true;
    try {
        if (isMock) {
            const email = localStorage.getItem(mockSessionKey);
            setUser(email ? mockUser(email) : null);
        } else {
            supabase().auth.onAuthStateChange((_event, session) => {
                if (session && !signingOut) setUser(sessionUser(session));
                else if (useAuth.getState().user) {
                    warnAboutUnsavedChanges();
                    setUser(null, 'expired');
                } else useAuth.setState({ ready: true });
            });
        }
    } catch {
        setUser(null);
    }
}

export async function authenticate(email: string, password: string, signingUp: boolean) {
    await signingOut;
    if (isMock) {
        localStorage.setItem(mockSessionKey, email);
        setUser(mockUser(email));
        return true;
    }
    const credentials = { email, password };
    const { data, error } = signingUp ? await supabase().auth.signUp(credentials) :
        await supabase().auth.signInWithPassword(credentials);
    if (error) throw error;
    return Boolean(data.session);
}

export function setDirtyEditor(check: () => boolean) {
    dirtyEditor = check;
    return () => { if (dirtyEditor === check) dirtyEditor = undefined; };
}

function warnAboutUnsavedChanges() {
    if (dirtyEditor?.()) window.alert('다시 로그인해 주세요. 저장하지 않은 월드 변경은 사라져요.');
}

async function clearSession(reason: SignOutReason) {
    setUser(null, reason);
    if (isMock) localStorage.removeItem(mockSessionKey);
    else {
        signingOut ??= supabase().auth.signOut({ scope: 'local' })
            .catch(console.error).finally(() => { signingOut = undefined; });
        await signingOut;
    }
}

export async function logout() {
    if (dirtyEditor?.() && !window.confirm('로그아웃하면 저장하지 않은 월드 변경이 사라져요. 로그아웃할까요?')) return;
    await clearSession('signed-out');
}

export async function authorization() {
    const requestEpoch = epoch;
    if (!useAuth.getState().user) throw new ApiError('UNAUTHORIZED');
    if (isMock) return { token: 'mock-access-token', epoch: requestEpoch };
    const { data, error } = await supabase().auth.getSession();
    if (error && epoch === requestEpoch) throw new ApiError('NETWORK');
    if (!data.session || epoch !== requestEpoch) {
        expireSession(requestEpoch);
        throw new ApiError('UNAUTHORIZED');
    }
    return { token: data.session.access_token, epoch: requestEpoch };
}

export function expireSession(requestEpoch: number) {
    if (epoch !== requestEpoch) return;
    warnAboutUnsavedChanges();
    // The installed SDK clears local auth before attempting server-side revocation.
    void clearSession('expired').catch(console.error);
}
