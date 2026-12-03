import { ImageOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { needsFreshUrl } from '../asset-files';

export function AssetImage({ id, kind, src, expiresAt, alt }: {
    id: string; kind: 'thumbnail' | 'preview'; src?: string; expiresAt?: string; alt: string;
}) {
    const [url, setUrl] = useState<{ src: string; renewed: boolean }>();
    const onError = useRef<() => void>(null);
    useEffect(() => {
        const controller = new AbortController();
        let retried = false;
        async function renew(renewed: boolean) {
            try {
                const { urls } = await api.getAsset(id, controller.signal);
                if (!controller.signal.aborted) setUrl({ src: urls[kind], renewed });
            } catch {
                if (!controller.signal.aborted) setUrl(undefined);
            }
        }
        onError.current = () => {
            setUrl(undefined);
            if (retried) return;
            retried = true;
            void renew(true);
        };
        if (src && !needsFreshUrl(expiresAt)) setUrl({ src, renewed: false });
        else {
            setUrl(undefined);
            void renew(false);
        }
        return () => { controller.abort(); onError.current = null; };
    }, [id, kind, src, expiresAt]);

    return url?.src ? <img key={String(url.renewed)} src={url.src} alt={alt} onError={() => onError.current?.()} /> :
        <span className="image-fallback" role="img" aria-label="이미지를 불러올 수 없어요"><ImageOff size={24} /></span>;
}
