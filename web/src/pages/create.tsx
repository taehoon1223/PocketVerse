import { Camera, Clock, ImagePlus, Images, LoaderCircle, Settings2, Sparkles, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../api';
import { ErrorText } from '../components/common';
import { Button } from '../components/ui/button';
import { qualities, type InputMode, type Quality } from '../contracts';
import { useDraft } from '../draft';
import { messageForCode, messageForError } from '../errors';
import { parseSeed, validateImage } from '../validation';

const modes = [
    { value: 'real', label: '사진', description: '카메라로 찍은 실제 장면', icon: Camera },
    { value: 'synthetic', label: '렌더·일러스트', description: '그림이나 AI로 만든 이미지', icon: Images },
] as const;

export function CreatePage() {
    const { draft, edit, submitted } = useDraft();
    const { photo, mode, quality, name, seed } = draft;
    const navigate = useNavigate();
    const fileInput = useRef<HTMLInputElement>(null);
    const fileRevision = useRef(0);
    const upload = useRef<AbortController | null>(null);
    const [preview, setPreview] = useState('');
    const [dragging, setDragging] = useState(false);
    const [validating, setValidating] = useState(false);
    const [busy, setBusy] = useState(false);
    const [photoError, setPhotoError] = useState('');
    const [formError, setFormError] = useState('');
    const [hasRights, setHasRights] = useState(false);
    const seedError = Number.isNaN(parseSeed(seed));

    useEffect(() => {
        if (!photo) return;
        const url = URL.createObjectURL(photo.file);
        setPreview(url);
        return () => URL.revokeObjectURL(url);
    }, [photo]);

    useEffect(() => () => {
        fileRevision.current++;
        upload.current?.abort();
    }, []);

    async function selectPhoto(file: File) {
        const revision = ++fileRevision.current;
        setPhotoError('');
        setFormError('');
        setValidating(true);
        setHasRights(false);
        edit({ photo: null });
        try {
            const result = await validateImage(file);
            if (revision !== fileRevision.current) return;
            if ('code' in result) setPhotoError(messageForCode(result.code));
            else {
                const image = file.type === result.type ? file : new File([file], file.name, { type: result.type });
                edit({ photo: { file: image, width: result.width, height: result.height } });
            }
        } catch {
            if (revision === fileRevision.current) setPhotoError(messageForCode('IMAGE_INVALID_FORMAT'));
        } finally {
            if (revision === fileRevision.current) setValidating(false);
        }
    }

    async function submit(event: FormEvent) {
        event.preventDefault();
        if (!photo || !hasRights || seedError || upload.current) return;
        const controller = new AbortController();
        upload.current = controller;
        setBusy(true);
        setFormError('');
        try {
            const { jobId } = await api.generate({
                image: photo.file, mode, quality, seed: parseSeed(seed), name: name.trim() || undefined,
            }, controller.signal);
            if (controller.signal.aborted) return;
            submitted(jobId, draft);
            void navigate('/jobs/' + jobId);
        } catch (error) {
            if (!controller.signal.aborted) setFormError(messageForError(error));
        } finally {
            upload.current = null;
            if (!controller.signal.aborted) setBusy(false);
        }
    }

    return <div className="workspace create-page">
        <div className="page-heading">
            <h1>사진 한 장, <em>나만의 3D.</em></h1>
            <p>소중한 순간과 좋아하는 물건을 360° 오브젝트로 만들어 보세요.</p>
        </div>
        <form className="create-grid" onSubmit={submit}>
            <section className="panel upload-panel" aria-labelledby="upload-heading">
                <div className="panel-heading">
                    <span className="section-icon"><ImagePlus size={19} /></span>
                    <div><h2 id="upload-heading">이미지 업로드</h2><p>오브젝트로 만들 사진을 골라 주세요.</p></div>
                </div>
                <input id="photo" ref={fileInput} type="file" className="sr-only" tabIndex={-1}
                    aria-label="사진 파일" accept="image/jpeg,image/png,.jpg,.jpeg,.png" disabled={busy}
                    onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (file) void selectPhoto(file);
                    }} />
                <div className={'dropzone' + (dragging ? ' is-dragging' : '') + (photo ? ' has-photo' : '')}
                    onDragOver={(event) => { event.preventDefault(); if (!busy) setDragging(true); }}
                    onDragLeave={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
                    }}
                    onDrop={(event) => {
                        event.preventDefault();
                        setDragging(false);
                        const file = event.dataTransfer.files[0];
                        if (file && !busy) void selectPhoto(file);
                    }}>
                    {photo && preview ? <img className="uploaded-photo" src={preview} alt="업로드할 사진 미리보기" /> :
                        <div className="drop-center">
                            <div className="upload-graphic" aria-hidden="true">
                                <div className="orbit-ring" /><div className="orbit-ring orbit-ring-alt" />
                                <span className="orbit-star" /><span className="orbit-star orbit-star-alt" />
                                <span className="upload-symbol">
                                    {validating ? <LoaderCircle size={32} className="animate-spin" /> : <ImagePlus size={32} strokeWidth={1.5} />}
                                </span>
                            </div>
                            <h3 role={validating ? 'status' : undefined}>{validating ? '사진을 확인하는 중이에요' : '여기에 사진을 놓아 주세요'}</h3>
                            <Button variant="secondary" size="lg" type="button" disabled={busy || validating}
                                onClick={() => fileInput.current?.click()}>파일 선택</Button>
                        </div>}
                </div>
                {photo ? <div className="file-details">
                    <div><strong title={photo.file.name}>{photo.file.name}</strong><p>{photo.width} × {photo.height} px</p></div>
                    <Button type="button" variant="outline" disabled={busy} onClick={() => fileInput.current?.click()}>사진 변경</Button>
                    <Button type="button" aria-label="사진 제거" size="icon" variant="ghost" disabled={busy}
                        onClick={() => { edit({ photo: null }); setHasRights(false); setPreview(''); setFormError(''); }}><X /></Button>
                </div> : <p className="file-hint">JPG 또는 PNG <span>·</span> 20 MB 이하 <span>·</span> 256–8,192 px</p>}
                {photoError && <ErrorText>{photoError}</ErrorText>}
            </section>

            <section className="panel settings-panel" aria-labelledby="settings-heading">
                <div className="panel-heading">
                    <span className="section-icon peach"><Settings2 size={19} /></span>
                    <div><h2 id="settings-heading">생성 설정</h2><p>사진에 맞는 옵션을 선택해 주세요.</p></div>
                </div>
                <fieldset disabled={busy}>
                    <legend>입력 종류</legend>
                    <div className="mode-grid">{modes.map(({ value, label, description, icon: Icon }) => <label className="option mode-option" key={value}>
                        <input type="radio" name="mode" value={value} checked={mode === value} onChange={(event) => edit({ mode: event.target.value as InputMode })} />
                        <Icon size={18} /><strong>{label}</strong><small>{description}</small>
                    </label>)}</div>
                </fieldset>
                <fieldset disabled={busy}>
                    <legend>품질</legend>
                    <div className="quality-grid">{(Object.keys(qualities) as Quality[]).map((value) => <label className="option quality-option" key={value}>
                        <input type="radio" name="quality" value={value} checked={quality === value} onChange={(event) => edit({ quality: event.target.value as Quality })} />
                        <strong>{qualities[value].label}</strong><small>{qualities[value].mb} MB</small>
                    </label>)}</div>
                    <p className="time-hint"><Clock size={15} /> 생성 시간은 품질과 거의 관계없이 약 1분이에요.</p>
                </fieldset>
                <div className="optional-fields">
                    <label>이름 <span>선택</span>
                        <input className="text-input" placeholder="예: 책상 위 작은 곰" value={name} maxLength={80} disabled={busy}
                            onChange={(event) => edit({ name: event.target.value })} />
                    </label>
                    <label>시드 <span>선택</span>
                        <input className="text-input" placeholder="자동" inputMode="numeric" value={seed} disabled={busy}
                            aria-invalid={seedError} aria-describedby={seedError ? 'seed-error' : undefined}
                            onChange={(event) => edit({ seed: event.target.value })} />
                    </label>
                </div>
                {seedError && <p id="seed-error" className="field-error">시드는 0~2,147,483,647 사이의 정수여야 해요.</p>}
                {formError && <ErrorText>{formError}</ErrorText>}
                <label className="upload-rights">
                    <input type="checkbox" checked={hasRights} disabled={!photo || busy}
                        aria-describedby="original-retention" onChange={(event) => setHasRights(event.target.checked)} />
                    이 사진을 사용할 권리가 있어요
                </label>
                <p id="original-retention" className="upload-retention">원본 사진은 생성이 끝나면 서버에서 삭제돼요</p>
                <span role="status" className="sr-only">{busy ? '사진 업로드 중…' : ''}</span>
                <Button className="generate-button" size="lg" type="submit" disabled={!photo || !hasRights || busy || validating || seedError}>
                    {busy ? <LoaderCircle className="animate-spin" /> : <Sparkles />} {busy ? '사진 업로드 중…' : '3D 오브젝트 만들기'}
                </Button>
            </section>
        </form>
    </div>;
}
