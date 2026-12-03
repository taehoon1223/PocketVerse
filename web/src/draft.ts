import { create } from 'zustand';
import type { InputMode, Job, Quality } from './contracts';

interface Draft {
    photo: { file: File; width: number; height: number } | null;
    mode: InputMode;
    quality: Quality;
    name: string;
    seed: string;
}

const defaults: Draft = { photo: null, mode: 'real', quality: 'medium', name: '', seed: '' };

export const useDraft = create<{
    draft: Draft;
    lastSubmission: { id: string; draft: Draft } | null;
    edit: (fields: Partial<Draft>) => void;
    submitted: (id: string, draft: Draft) => void;
    retry: (job: Job) => void;
    reset: () => void;
}>((set) => ({
    draft: defaults,
    lastSubmission: null,
    reset: () => set({ draft: defaults, lastSubmission: null }),
    edit: (fields) => set(({ draft }) => ({ draft: { ...draft, ...fields } })),
    submitted: (id, draft) => set({ lastSubmission: { id, draft }, draft: defaults }),
    retry: (job) => set(({ lastSubmission }) => ({
        draft: lastSubmission?.id === job.jobId ? lastSubmission.draft : {
            ...defaults, ...job.params, seed: String(job.params.seed),
        },
    })),
}));
