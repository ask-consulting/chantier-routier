import { HSE_LIMITS } from '@chantia/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { PreparedPhoto } from '@/shared/lib/prepare-photo';
import { usePhotoPicker } from '@/shared/lib/use-photo-picker';
import { usePreparePhoto } from '@/shared/lib/use-prepare-photo';
import { discardFile } from '@/shared/offline/photo-store';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { radius, space } from '@/shared/theme/tokens';
import { AppText, Button } from '@/shared/ui/kit';
import { TakenPhoto } from '@/shared/ui/taken-photo';

export interface HeldPhotos {
  photos: readonly PreparedPhoto[];
  /** One being taken or made ready: neither another, nor the report, until it is done. */
  busy: boolean;
  failed: boolean;
  add(): Promise<void>;
  remove(uri: string): void;
  /** Hands them over to the queue: from then on, leaving the screen deletes none of them. */
  release(): string[];
}

/**
 * A report's photos, 0 to `photosMax` (docs/36 §4): taken with the camera,
 * made ready (smaller, the camera's EXIF and GPS gone with its original), held
 * in the app's own files — never the phone's gallery — until the report is
 * queued; left behind, they go.
 */
export function useReportPhotos(): HeldPhotos {
  const { takePhoto } = usePhotoPicker();
  const prepare = usePreparePhoto();
  const [photos, setPhotos] = useState<readonly PreparedPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // Read at once, before any render: what is held, whether one is under way.
  const held = useRef<readonly PreparedPhoto[]>([]);
  const taking = useRef(false);
  useEffect(() => () => held.current.forEach((photo) => discardFile(photo.uri)), []);

  const hold = useCallback((next: readonly PreparedPhoto[]) => {
    held.current = next;
    setPhotos(next);
  }, []);

  async function add() {
    if (taking.current) {
      return;
    }
    taking.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const [taken] = await takePhoto();
      if (taken) {
        const ready = await prepare(taken);
        if (ready) {
          hold([...held.current, ready]);
        }
      }
    } catch {
      setFailed(true);
    } finally {
      taking.current = false;
      setBusy(false);
    }
  }

  const remove = (uri: string) => {
    discardFile(uri);
    hold(held.current.filter((photo) => photo.uri !== uri));
  };

  const release = () => {
    const uris = held.current.map((photo) => photo.uri);
    hold([]);
    return uris;
  };

  return { photos, busy, failed, add, remove, release };
}

export function ReportPhotos({ held }: { held: HeldPhotos }) {
  const { t } = useI18n();
  const { photos, busy, failed, add, remove } = held;
  return (
    <View style={styles.block}>
      <AppText variant="muted">{t('hse.form.photos', { count: photos.length, max: HSE_LIMITS.photosMax })}</AppText>
      <View style={styles.wrap}>
        {photos.map((photo, at) => (
          <View key={photo.uri} style={styles.one}>
            <TakenPhoto photo={photo} style={styles.thumb} label={t('hse.form.photo', { number: at + 1 })} />
            <Button onPress={() => remove(photo.uri)}>{t('hse.form.removePhoto')}</Button>
          </View>
        ))}
      </View>
      {failed && (
        <View accessibilityRole="alert">
          <AppText>{t('journal.photoFailed')}</AppText>
        </View>
      )}
      {photos.length < HSE_LIMITS.photosMax && (
        <Button onPress={() => void add()} disabled={busy}>
          {t('hse.form.addPhoto')}
        </Button>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: space.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  one: { gap: space.xs },
  thumb: { width: 72, height: 72, borderRadius: radius.control },
});
