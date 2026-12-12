import { ApiError, type IHsePhotoLink } from '@chantia/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { MY_ACCESS_KEY } from '@/features/session/use-permission';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { radius } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button } from '@/shared/ui/kit';
import { RemotePhoto } from '@/shared/ui/remote-photo';
import { fetchHsePhotoLink, fetchTalkSheetLink } from '../api';

/** One of a report's photos (docs/36, HSE-3). */
export function EventPhoto({ worksiteId, eventId, fileId, number }: { worksiteId: string; eventId: string; fileId: string; number: number }) {
  const { t } = useI18n();
  return (
    <LinkedPhoto
      read={() => fetchHsePhotoLink(worksiteId, eventId, fileId)}
      words={{ label: t('hse.form.photo', { number }), open: t('hse.read.openPhoto', { number }), failed: t('hse.read.photoFailed', { number }), gone: t('hse.read.photoGone', { number }) }}
    />
  );
}

/** The photo of a talk's signed sheet (docs/36 §3). */
export function TalkSheet({ worksiteId, talkId }: { worksiteId: string; talkId: string }) {
  const { t } = useI18n();
  return (
    <LinkedPhoto
      read={() => fetchTalkSheetLink(worksiteId, talkId)}
      words={{ label: t('hse.talks.sheet'), open: t('hse.talks.openSheet'), failed: t('hse.talks.sheetFailed'), gone: t('hse.talks.sheetGone') }}
    />
  );
}

/**
 * A safety photo read through a link the API signs for
 * a few minutes: asked for on the press, held by this component alone — never
 * in the query cache, never on the phone, nor the image in the image cache.
 * Past `expiresAt` it goes, and the button asks for a new one. Refused, the
 * rights are read again — the screen follows them — and nothing is offered.
 */
function LinkedPhoto({ read, words }: { read: () => Promise<IHsePhotoLink>; words: { label: string; open: string; failed: string; gone: string } }) {
  const { t } = useI18n();
  const colors = useColors();
  const queries = useQueryClient();
  const [link, setLink] = useState<IHsePhotoLink | null>(null);
  const [failed, setFailed] = useState<'gone' | 'refused' | 'retry' | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!link) {
      return undefined;
    }
    const timer = setTimeout(() => setLink(null), Date.parse(link.expiresAt) - Date.now());
    return () => clearTimeout(timer);
  }, [link]);

  async function show() {
    setPending(true);
    setFailed(null);
    try {
      const fresh = await read();
      // Expired as it arrives (a phone's clock ahead): said, rather than a photo that only flashes by.
      if (Date.parse(fresh.expiresAt) > Date.now()) {
        setLink(fresh);
      } else {
        setFailed('retry');
      }
    } catch (error) {
      const status = error instanceof ApiError ? error.status : null;
      // The API's one 404, whatever the reason: never which.
      setFailed(status === 404 ? 'gone' : status === 403 ? 'refused' : 'retry');
      if (status === 403) {
        void queries.invalidateQueries({ queryKey: MY_ACCESS_KEY });
      }
    } finally {
      setPending(false);
    }
  }

  if (failed === 'gone') {
    return <AppText variant="muted">{words.gone}</AppText>;
  }
  if (failed === 'refused') {
    return <AppText variant="muted">{t('hse.read.photoRefused', { photo: words.label })}</AppText>;
  }
  if (link) {
    return (
      <RemotePhoto
        url={link.url}
        contentFit="contain"
        label={words.label}
        onError={() => {
          setLink(null);
          setFailed('retry');
        }}
        style={[styles.photo, { backgroundColor: colors.surfaceMuted }]}
      />
    );
  }
  return (
    <Button onPress={() => void show()} disabled={pending}>
      {failed === 'retry' ? words.failed : words.open}
    </Button>
  );
}

const styles = StyleSheet.create({
  photo: { width: '100%', aspectRatio: 3 / 4, borderRadius: radius.control },
});
