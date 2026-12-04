import { Box, CircleAlert, LoaderCircle } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError, messageForError } from '../errors';
import { Button } from './ui/button';

export function Loading({ children }: { children: ReactNode }) {
    return <div className="state-card" role="status"><LoaderCircle className="animate-spin" />{children}</div>;
}

export function ErrorText({ children }: { children: ReactNode }) {
    return <p className="error-text" role="alert"><CircleAlert /> <span>{children}</span></p>;
}

export function ResourceError({ message, retry }: { message: string; retry: () => void }) {
    return <section className="state-card resource-error">
        <ErrorText>{message}</ErrorText>
        <Button variant="secondary" onClick={retry}>다시 불러오기</Button>
    </section>;
}

export function EmptyState({ title, children, action }: { title: string; children: ReactNode; action: ReactNode }) {
    return <section className="state-card">
        <div className="state-icon"><Box size={29} strokeWidth={1.4} /></div>
        <h2>{title}</h2>
        <p>{children}</p>
        {action}
    </section>;
}

export function HomeLink({ children = '생성 화면으로' }: { children?: ReactNode }) {
    return <Button size="lg" asChild><Link to="/">{children}</Link></Button>;
}

export function useApiResource<T>(load: (signal: AbortSignal) => Promise<T>) {
    const [result, setResult] = useState<{ data?: T; error?: string; missing?: boolean }>({});
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        void load(controller.signal).then(
            (data) => { if (!controller.signal.aborted) setResult({ data }); },
            (error: unknown) => { if (!controller.signal.aborted) setResult({
                error: messageForError(error), missing: error instanceof ApiError && error.code === 'NOT_FOUND',
            }); },
        );
        return () => controller.abort();
    }, [load, attempt]);
    return {
        ...result,
        setData: (data: T) => setResult({ data }),
        reload() { setResult({}); setAttempt((value) => value + 1); },
    };
}

export const numberFormat = new Intl.NumberFormat('ko-KR');
export const dateFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium' });
