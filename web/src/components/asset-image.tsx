import { ImageOff } from 'lucide-react';
import { useState } from 'react';

export function AssetImage({ src, alt }: { src?: string; alt: string }) {
    const [failed, setFailed] = useState(false);
    return src && !failed ? <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} /> :
        <span className="image-fallback" role="img" aria-label="이미지를 불러올 수 없어요"><ImageOff size={24} /></span>;
}
