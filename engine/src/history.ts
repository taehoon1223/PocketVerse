export interface HistoryState {
    canUndo: boolean;
    canRedo: boolean;
    busy: boolean;
}

interface Command {
    undo(): void | Promise<void>;
    redo(): void | Promise<void>;
}

export class History {
    private readonly past: Command[] = [];
    private readonly future: Command[] = [];
    private busy = false;

    constructor(private readonly changed: (state: HistoryState) => void) {}

    assertIdle(): void {
        if (this.busy) throw new Error('Undo or redo is in progress');
    }

    private notify(): void {
        this.changed({ canUndo: this.past.length > 0, canRedo: this.future.length > 0, busy: this.busy });
    }

    record(command: Command): void {
        this.assertIdle();
        this.past.push(command);
        if (this.past.length > 100) this.past.shift();
        this.future.length = 0;
        this.notify();
    }

    clear(): void {
        this.assertIdle();
        this.past.length = this.future.length = 0;
        this.notify();
    }

    async replay(direction: 'undo' | 'redo', applied: () => void): Promise<boolean> {
        this.assertIdle();
        const [from, to] = direction === 'undo' ? [this.past, this.future] : [this.future, this.past];
        const command = from.at(-1);
        if (!command) return false;
        this.busy = true;
        try {
            this.notify();
            await command[direction]();
            to.push(from.pop()!);
            applied();
            return true;
        } finally {
            this.busy = false;
            this.notify();
        }
    }
}
