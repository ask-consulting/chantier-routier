import { HSE_LIMITS } from '@chantia/shared';
import { useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { preparePhoto, type PreparedPhoto } from '@/shared/lib/prepare-photo';
import { usePhotoPicker } from '@/shared/lib/use-photo-picker';
import { discardFile } from '@/shared/offline/photo-store';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { radius, space } from '@/shared/theme/tokens';
import { AppText, Button } from '@/shared/ui/kit';

/**
 * A report's photos, 0 to `photosMax` (docs/36 §4): taken with the camera,
 * made ready (smaller, the camera's EXIF and GPS gone with its original), held
 * in the app's own files — never the phone's gallery — until the report is
 * queued; left behind, they go.
 */
export function ReportPhotos({ photos, onChange }: { photos: readonly PreparedPhoto[]; onChange: (photos: PreparedPhoto[]) => void }) {
  const { t } = useI18n();
  const { takePhoto } = usePhotoPicker();
  // Leaving the screen: the photos not queued go too.
  const held = useRef<readonly PreparedPhoto[]>(photos);
  useEffect(() => {
    held.current = photos;
  }, [photos]);
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      held.current.forEach((photo) => discardFile(photo.uri));
    };
  }, []);
  const [failed, setFailed] = useState(false);

  async function add() {
    const [taken] = await takePhoto();
    if (!taken) {
      return;
    }
    setFailed(false);
    try {
      const ready = await preparePhoto(taken);
      if (left.current) {
        // The screen left while it was made ready: nobody holds it any more.
        discardFile(ready.uri);
        return;
      }
      onChange([...held.current, ready].slice(0, HSE_LIMITS.photosMax));
    } catch {
      setFailed(true);
    } finally {
      discardFile(taken.uri);
    }
  }

  const remove = (uri: string) => {
    discardFile(uri);
    onChange(held.current.filter((photo) => photo.uri !== uri));
  };

  return (
    <View style={styles.block}>
      <AppText variant="muted">{t('hse.form.photos', { count: photos.length, max: HSE_LIMITS.photosMax })}</AppText>
      <View style={styles.wrap}>
        {photos.map((photo, at) => (
          <View key={photo.uri} style={styles.one}>
            <Image source={{ uri: photo.uri }} style={styles.thumb} accessibilityLabel={t('hse.form.photo', { number: at + 1 })} />
            <Button onPress={() => remove(photo.uri)}>{t('hse.form.removePhoto')}</Button>
          </View>
        ))}
      </View>
      {failed && (
        <View accessibilityRole="alert">
          <AppText>{t('journal.photoFailed')}</AppText>
        </View>
      )}
      {photos.length < HSE_LIMITS.photosMax && <Button onPress={() => void add()}>{t('hse.form.addPhoto')}</Button>}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: space.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  one: { gap: space.xs },
  thumb: { width: 72, height: 72, borderRadius: radius.control },
});
