import type { AssetSummary } from './contracts';

export function searchAssets(items: AssetSummary[], query: string) {
    const term = query.trim().toLocaleLowerCase('ko-KR');
    return items.filter(({ name }) => name.toLocaleLowerCase('ko-KR').includes(term));
}
