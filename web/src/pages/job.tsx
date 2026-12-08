import { Check, ChevronLeft, CircleStop, Clock, Cpu, Layers, LoaderCircle, Orbit, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../api';
import { EmptyState, ErrorText, HomeLink, Loading, ResourceError } from '../components/common';
import { Button } from '../components/ui/button';
import { stages, type GpuStatus, type Job } from '../contracts';
import { useDraft } from '../draft';
import { ApiError, messageForCode, messageForError } from '../errors';
import { isTerminal, pollIntervalMs, pollJob } from '../polling';

const gpuLabels = {
    offline: 'GPU 작업기가 꺼져 있음',
    loading: '모델 불러오는 중(약 1~2분)',
    ready: '작업 대기 중',
    busy: '오브젝트 생성 중',
    error: 'GPU 작업기에 오류가 있어요',
} satisfies Record<GpuStatus['worker']['state'], string>;

function Elapsed({ job }: { job: Job }) {
    const [now, setNow] = useState(Date.now);
    const terminal = isTerminal(job.status);
    useEffect(() => {
        if (terminal) return;
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [terminal]);
    const finish = job.finishedAt ? Date.parse(job.finishedAt) : now;
    const elapsed = Math.max(0, Math.floor((finish - Date.parse(job.queuedAt)) / 1000));
    return <span>{Math.floor(elapsed / 60)}분 {String(elapsed % 60).padStart(2, '0')}초</span>;
}

export function JobPage({ id }: { id: string }) {
    const navigate = useNavigate();
    const retry = useDraft((state) => state.retry);
    const [job, setJob] = useState<Job>();
    const [gpu, setGpu] = useState<GpuStatus>();
    const [gpuError, setGpuError] = useState('');
    const [missing, setMissing] = useState(false);
    const [pollError, setPollError] = useState('');
    const [cancelError, setCancelError] = useState('');
    const [canceling, setCanceling] = useState(false);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let terminal = false;
        let gpuRevision = 0;
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        const stop = pollJob(
            (signal) => api.getJob(id, signal),
            (next) => {
                terminal = isTerminal(next.status);
                if (terminal) {
                    clearTimeout(timer);
                    void loadGpu();
                }
                setJob(next);
                setPollError('');
            },
            (error) => {
                if (error instanceof ApiError && error.code === 'NOT_FOUND') {
                    setMissing(true);
                    terminal = true;
                    clearTimeout(timer);
                }
                setPollError(messageForError(error));
            },
        );
        async function loadGpu() {
            const revision = ++gpuRevision;
            try {
                const next = await api.getGpu(controller.signal);
                if (controller.signal.aborted || revision !== gpuRevision) return;
                setGpu(next);
                setGpuError('');
            } catch {
                if (controller.signal.aborted || revision !== gpuRevision) return;
                setGpuError('GPU 작업기 상태를 불러오지 못했어요.');
            }
            if (!terminal) timer = setTimeout(loadGpu, pollIntervalMs);
        }
        void loadGpu();
        return () => { stop(); controller.abort(); clearTimeout(timer); };
    }, [id, attempt]);

    async function cancel() {
        if (canceling) return;
        setCanceling(true);
        setCancelError('');
        try {
            await api.cancelJob(id);
            setAttempt((value) => value + 1);
        } catch (error) {
            setCancelError(messageForError(error));
        } finally {
            setCanceling(false);
        }
    }

    const succeeded = job?.status === 'succeeded' && Boolean(job.assetId);
    const failed = job?.status === 'failed' || (job?.status === 'succeeded' && !job.assetId);
    const canceled = job?.status === 'canceled';
    const percent = Math.round(Math.min(1, Math.max(0, job?.progress ?? 0)) * 100);
    const stageIndex = stages.findIndex(({ key }) => key === (job?.status === 'queued' ? job.status : job?.stage));
    const Icon = succeeded ? Check : failed ? X : canceled ? CircleStop : Orbit;

    return <div className="workspace">
        <Link className="back-link" to="/"><ChevronLeft size={17} /> 생성 화면</Link>
        <div className="page-heading compact">
            <h1>생성 진행 상태</h1>
            {job && <p>{job.params.name}</p>}
        </div>
        {missing ? <EmptyState title="생성 작업을 찾을 수 없어요" action={<HomeLink>새로 만들기</HomeLink>}>
            작업 주소를 확인해 주세요.
        </EmptyState> : !job && (pollError ? <ResourceError message={pollError} retry={() => {
            setPollError('');
            setAttempt((value) => value + 1);
        }} /> : <Loading>작업 상태를 불러오는 중…</Loading>)}
        {job && !missing && <div className="job-grid">
            <section className="panel job-panel" aria-label="작업 진행">
                <div className="job-heading">
                    <span className={'state-icon' + (failed ? ' failed' : succeeded ? ' succeeded' : '')}><Icon size={27} /></span>
                    <div><h2 aria-live="polite">{succeeded ? '오브젝트가 완성됐어요' : failed ? '생성을 마치지 못했어요' :
                        canceled ? '작업이 취소됐어요' : job.status === 'queued' ? '순서를 기다리고 있어요' : '오브젝트를 만들고 있어요'}</h2>
                    <p>{succeeded ? '360° 미리보기로 결과를 확인해 보세요.' : job.status === 'queued' ?
                        '차례가 오면 생성을 시작해요.' : !isTerminal(job.status) ? '이 주소에서 진행 상태를 다시 확인할 수 있어요.' : ''}</p></div>
                </div>
                <div className="progress-label"><span>전체 진행률</span><strong>{percent}%</strong></div>
                <progress className={failed ? 'failed-progress' : ''} max={100} value={percent} aria-label="전체 진행률" />
                <ol className="steps" aria-label="생성 단계">
                    {stages.map(({ key, label }, index) => {
                        const complete = succeeded || index < stageIndex;
                        const active = !succeeded && !canceled && index === stageIndex;
                        return <li key={key} className={complete ? 'complete' : active ? (failed ? 'stage-failed' : 'active') : ''}
                            aria-current={active ? 'step' : undefined}>
                            <span aria-hidden="true">{complete ? <Check size={14} /> : active && failed ? <X size={14} /> : null}</span>{label}
                        </li>;
                    })}
                </ol>
                {pollError && <div>
                    <ErrorText>{pollError}</ErrorText>
                    <Button variant="secondary" onClick={() => { setPollError(''); setAttempt((value) => value + 1); }}>
                        다시 불러오기
                    </Button>
                </div>}
                {cancelError && <ErrorText>{cancelError}</ErrorText>}
                {failed && <ErrorText>{messageForCode(job.error?.code ?? 'INTERNAL')}</ErrorText>}
                <div className="job-actions">
                    {job.status === 'queued' && <Button variant="outline" onClick={() => void cancel()} disabled={canceling}>
                        {canceling ? <LoaderCircle className="animate-spin" /> : <CircleStop />} 대기 취소
                    </Button>}
                    {succeeded && <Button size="lg" asChild><Link to={'/assets/' + job.assetId}><Orbit /> 360° 미리보기</Link></Button>}
                    {failed && <Button size="lg" onClick={() => { retry(job); void navigate('/'); }}><Sparkles /> 다시 시도</Button>}
                    {canceled && <HomeLink>다시 만들기</HomeLink>}
                </div>
            </section>
            <aside className="job-aside">
                <section className="panel status-panel">
                    <div className="aside-heading"><Cpu size={20} /><h2>GPU 작업기</h2></div>
                    {gpuError ? <ErrorText>{gpuError}</ErrorText> : gpu ?
                        <p className={'worker-status worker-' + gpu.worker.state}><i />{gpuLabels[gpu.worker.state]}</p> :
                        <p role="status" className="muted">상태 확인 중…</p>}
                    {!gpuError && gpu?.worker.state === 'offline' && <p className="muted">
                        프로젝트 폴더에서 다음 명령을 실행해 주세요. <code>powershell -NoProfile -ExecutionPolicy Bypass -File 'scripts/start-pocketverse.ps1'</code>
                    </p>}
                    {!gpuError && gpu?.worker.state === 'error' && <p className="muted">
                        {messageForCode(gpu.worker.error?.code ?? 'MODEL_UNAVAILABLE')}
                    </p>}
                    {gpu && <p className="queue-line"><Layers size={17} /> 대기열 <strong>{gpu.queue.queued} / {gpu.queue.max}</strong></p>}
                </section>
                <section className="panel status-panel">
                    <div className="aside-heading"><Clock size={19} /><h2>작업 정보</h2></div>
                    <dl className="job-details">
                        {job.status === 'queued' && <div><dt>대기 순서</dt><dd>{job.position === null ? '확인 중' : (job.position + 1) + '번째'}</dd></div>}
                        <div><dt>경과 시간</dt><dd><Elapsed job={job} /></dd></div>
                    </dl>
                </section>
            </aside>
        </div>}
    </div>;
}
