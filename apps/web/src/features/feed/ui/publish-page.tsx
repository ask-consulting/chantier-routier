'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, Avatar, Button, ButtonLink, Card } from '@/shared/ui';
import { CloseIcon, PhotoIcon, SuccessIcon } from '@/shared/lib/icons';
import { cn } from '@/shared/lib/cn';
import { useSession } from '@/features/auth';
import { validateDraft, type DraftError } from '../model/feed';
import { DEMO_WORKSITES, PROGRESS_STEPS } from '../model/feed.demo';

interface Photo {
  id: string;
  name: string;
  url: string;
}

const CHIP = 'h-9 shrink-0 rounded-full px-4 text-sm font-semibold transition-colors';

/**
 * Posting from a worksite: pick it, say what happened, add photos, and — if the
 * post is about a task — how far it has come.
 *
 * The photos are real: the camera or the gallery opens, and what is picked
 * shows at once. They stay in the browser (`URL.createObjectURL`): with no API
 * to receive them, « Publier » only says what would have been sent.
 */
export function PublishPage() {
  const t = useTranslations('publish');
  const { user } = useSession();
  const [worksiteId, setWorksiteId] = useState<string | null>(DEMO_WORKSITES[0]?.id ?? null);
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<DraftError | null>(null);
  const [published, setPublished] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  // A preview URL holds the file in memory until it is revoked.
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((url) => URL.revokeObjectURL(url)), []);

  const addPhotos = (files: FileList | null) => {
    const added = Array.from(files ?? []).map((file, index) => {
      const url = URL.createObjectURL(file);
      urls.current.push(url);
      return { id: `${Date.now()}-${index}`, name: file.name, url };
    });
    setPhotos((current) => [...current, ...added]);
    setError(null);
  };

  const removePhoto = (photo: Photo) => {
    URL.revokeObjectURL(photo.url);
    setPhotos((current) => current.filter((candidate) => candidate.id !== photo.id));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const problem = validateDraft({ worksiteId, text, photoCount: photos.length, progress });
    setError(problem);
    setPublished(problem === null);
  };

  if (published) {
    const name = DEMO_WORKSITES.find((worksite) => worksite.id === worksiteId)?.name ?? '';
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-3">
        <Alert tone="success">
          <span className="flex items-center gap-2">
            <SuccessIcon className="size-4 shrink-0" aria-hidden />
            {t('published', { worksite: name, photos: photos.length })}
          </span>
        </Alert>
        <p className="text-sm text-fg-muted">{t('demoAfter')}</p>
        <div className="flex gap-2">
          <ButtonLink href="/feed" variant="primary">
            {t('backToFeed')}
          </ButtonLink>
          <Button onClick={() => setPublished(false)}>{t('again')}</Button>
        </div>
      </div>
    );
  }

  const fullName = user ? `${user.firstName} ${user.lastName}` : '';

  return (
    <form onSubmit={submit} className="mx-auto flex w-full max-w-xl flex-col gap-3" noValidate>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
        <Button type="submit" variant="primary">
          {t('submit')}
        </Button>
      </div>
      <p className="text-xs text-fg-muted">{t('demoNotice')}</p>

      <Card className="flex flex-col gap-4 p-4">
        <div className="flex items-center gap-3">
          <Avatar name={fullName} decorative />
          <span className="font-semibold">{fullName}</span>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">{t('worksite')}</legend>
          <div className="flex gap-2 overflow-x-auto pb-0.5">
            {DEMO_WORKSITES.map((worksite) => (
              <button
                key={worksite.id}
                type="button"
                aria-pressed={worksite.id === worksiteId}
                onClick={() => {
                  setWorksiteId(worksite.id);
                  setError(null);
                }}
                className={cn(
                  CHIP,
                  worksite.id === worksiteId
                    ? 'bg-primary text-fg-on-accent'
                    : 'bg-surface-muted text-fg-muted hover:text-fg',
                )}
              >
                {worksite.name}
              </button>
            ))}
          </div>
        </fieldset>

        <label htmlFor="post-text" className="sr-only">
          {t('text')}
        </label>
        <textarea
          id="post-text"
          rows={4}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setError(null);
          }}
          placeholder={t('placeholder')}
          className="resize-none bg-transparent text-lg outline-none placeholder:text-fg-subtle"
        />

        <div className="grid grid-cols-3 gap-2">
          {photos.map((photo) => (
            <div key={photo.id} className="relative aspect-square overflow-hidden rounded-xl bg-surface-muted">
              {/* eslint-disable-next-line @next/next/no-img-element -- a local blob, not an asset to optimise */}
              <img src={photo.url} alt={photo.name} className="size-full object-cover" />
              <button
                type="button"
                onClick={() => removePhoto(photo)}
                aria-label={t('removePhoto', { name: photo.name })}
                className="absolute end-1.5 top-1.5 grid size-7 place-items-center rounded-full bg-surface-raised/90 text-fg"
              >
                <CloseIcon className="size-4" aria-hidden />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            className="flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-border-strong text-sm font-semibold text-primary hover:bg-surface-muted"
          >
            <PhotoIcon className="size-7" aria-hidden />
            {t('addPhoto')}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-label={t('addPhoto')}
            onChange={(event) => {
              addPhotos(event.target.files);
              event.target.value = '';
            }}
          />
        </div>

        <fieldset className="flex flex-col gap-2 border-t border-border pt-4">
          <legend className="sr-only">{t('progress')}</legend>
          <div className="flex items-center justify-between text-sm">
            <span className="font-medium">{t('progress')}</span>
            <span className="text-fg-muted">{progress === null ? t('noProgress') : `${progress} %`}</span>
          </div>
          <div className="grid grid-cols-5 gap-1.5">
            {PROGRESS_STEPS.map((step) => (
              <button
                key={step}
                type="button"
                aria-pressed={progress === step}
                onClick={() => setProgress(progress === step ? null : step)}
                className={cn(
                  'h-10 rounded-control text-sm font-semibold transition-colors',
                  progress === step
                    ? 'bg-primary text-fg-on-accent'
                    : 'border border-border-strong bg-surface-raised hover:bg-surface-muted',
                )}
              >
                {step === 100 ? t('done') : `${step} %`}
              </button>
            ))}
          </div>
        </fieldset>

        {error && <Alert tone="danger">{t(`error.${error}`)}</Alert>}
      </Card>

      <p className="text-xs text-fg-muted">{t('offline')}</p>
    </form>
  );
}
