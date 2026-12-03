import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetModules();
});

it('protects the outlet during session restoration and warns before expiring a dirty Mock session', async () => {
    vi.stubEnv('VITE_API_MODE', 'mock');
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
        removeItem: (key: string) => store.delete(key),
    });
    const auth = await import('../../src/auth');
    const authStore = auth.useAuth;
    // During server rendering Zustand normally reads only the initial snapshot.
    vi.spyOn(auth, 'useAuth').mockImplementation(authStore.getState as typeof auth.useAuth);
    // A server render normally reads Zustand's initial snapshot. Exercise the guard with the current state.
    vi.spyOn(auth, 'useAuth').mockImplementation(auth.useAuth.getState as typeof auth.useAuth);
    const { RequireAuth, protectedReturnTo } = await import('../../src/auth-routes');
    const router = createMemoryRouter([{
        element: createElement(RequireAuth),
        children: [{ path: '/worlds', element: createElement('h1', null, 'Protected fixture') }],
    }], { initialEntries: ['/worlds?mock=fixture#saved'] });
    const markup = () => renderToString(createElement(RouterProvider, { router }));
    expect(markup()).toContain('로그인 상태를 확인하는 중');
    auth.initializeAuth();
    expect(authStore.getState()).toMatchObject({ ready: true, user: null });
    expect(markup()).not.toContain('Protected fixture');
    await auth.authenticate('mock-editor@example.test', 'mock-password', false);
    expect(markup()).toContain('Protected fixture');
    expect(authStore.getState().user).toMatchObject({ displayName: 'mock-editor' });
    const first = await auth.authorization();
    expect(first.token).toBe('mock-access-token');
    expect(store.get('pocketverse:mock:session')).toBe('mock-editor@example.test');
    const alert = vi.fn(() => expect(authStore.getState().user).not.toBeNull());
    vi.stubGlobal('window', { alert });
    const unregister = auth.setDirtyEditor(() => true);
    auth.expireSession(first.epoch);
    expect(alert).toHaveBeenCalledOnce();
    expect(authStore.getState()).toMatchObject({ user: null, signOutReason: 'expired' });
    expect(store.has('pocketverse:mock:session')).toBe(false);
    await expect(auth.authorization()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    unregister();
    await auth.authenticate('mock-other@example.test', 'mock-password', true);
    auth.expireSession(first.epoch);
    expect(authStore.getState()).toMatchObject({ user: { displayName: 'mock-other' }, signOutReason: undefined });
    expect(protectedReturnTo({ returnTo: '/worlds?mock=fixture#saved' })).toBe('/worlds?mock=fixture#saved');
    expect(protectedReturnTo({ returnTo: '//external.example' })).toBe('/');
    expect(protectedReturnTo({ returnTo: '/\\external.example' })).toBe('/');
});
