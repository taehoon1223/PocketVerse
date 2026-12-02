interface Entry<T> {
    refs: number;
    ready: Promise<T>;
    asset?: T;
}

export class AssetPool<T> {
    private readonly entries = new Map<string, Entry<T>>();

    constructor(
        private readonly load: (id: string) => Promise<T>,
        private readonly dispose: (asset: T) => void,
    ) {}

    get size(): number {
        return this.entries.size;
    }

    acquire(id: string): Promise<T> {
        let entry = this.entries.get(id);
        if (!entry) {
            const created: Entry<T> = {
                refs: 0,
                ready: Promise.resolve().then(() => this.load(id)).then((asset) => {
                    created.asset = asset;
                    return asset;
                }),
            };
            this.entries.set(id, created);
            entry = created;
        }
        entry.refs++;
        return entry.ready;
    }

    release(id: string): void {
        const entry = this.entries.get(id);
        if (!entry || --entry.refs > 0) return;
        this.entries.delete(id);
        if (entry.asset !== undefined) this.dispose(entry.asset);
        else void entry.ready.then(this.dispose, () => {});
    }
}
