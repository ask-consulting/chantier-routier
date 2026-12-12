import { ApiError, type IHsePhotoLink } from '@chantia/shared';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { radius } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button } from '@/shared/ui/kit';
import { fetchHsePhotoLink } from '../api';

/**
 * One of a report's photos (docs/36, HSE-3), through a link the API signs for
 * a few minutes: asked for on the press, held by this component alone — never
 * in the query cache, never on the phone, nor the image in the image cache.
 * Past `expiresAt` it goes, and the button asks for a new one.
 */
export function EventPhoto({ worksiteId, eventId, fileId, number }: { worksiteId: string; eventId: string; fileId: string; number: number }) {
  const { t } = useI18n();
  const colors = useColors();
  const [link, setLink] = useState<IHsePhotoLink | null>(null);
  const [failed, setFailed] = useState<'gone' | 'retry' | null>(null);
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
      const fresh = await fetchHsePhotoLink(worksiteId, eventId, fileId);
      // Expired as it arrives (a phone's clock ahead): said, rather than a photo that only flashes by.
      if (Date.parse(fresh.expiresAt) > Date.now()) {
        setLink(fresh);
      } else {
        setFailed('retry');
      }
    } catch (error) {
      // The API's one 404, whatever the reason: never which.
      setFailed(error instanceof ApiError && error.status === 404 ? 'gone' : 'retry');
    } finally {
      setPending(false);
    }
  }

  if (failed === 'gone') {
    return <AppText variant="muted">{t('hse.read.photoGone', { number })}</AppText>;
  }
  if (link) {
    return (
      <Image
        source={{ uri: link.url }}
        cachePolicy="none"
        contentFit="contain"
        accessibilityLabel={t('hse.form.photo', { number })}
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
      {t(failed === 'retry' ? 'hse.read.photoFailed' : 'hse.read.openPhoto', { number })}
    </Button>
  );
}

const styles = StyleSheet.create({
  photo: { width: '100%', aspectRatio: 3 / 4, borderRadius: radius.control },
});
