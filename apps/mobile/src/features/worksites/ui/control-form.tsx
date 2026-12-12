import { CONTROL_COMMENT_MAX, CONTROL_PHOTOS_MAX, CONTROL_RESULT_LABELS, ControlResult, isControlCheckBody } from '@chantia/shared';
import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, TextInput, View } from 'react-native';
import { useI18n } from '@/shared/i18n/i18n-provider';
import type { PreparedPhoto } from '@/shared/lib/prepare-photo';
import { usePreparePhoto } from '@/shared/lib/use-prepare-photo';
import { usePhotoPicker } from '@/shared/lib/use-photo-picker';
import { discardFile } from '@/shared/offline/photo-store';
import { radius, space, text } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button, Chip } from '@/shared/ui/kit';
import { InvalidCheck, useControlQueue } from '../offline/control-queue-provider';

/** A placeholder id, to check a draft against the route's rules before its photos are sent. */
const DRAFT_ID = '00000000-0000-4000-8000-000000000000';
const draftIds = (count: number) => Array.from({ length: count }, (_, at) => DRAFT_ID.slice(0, -2) + String(at).padStart(2, '0'));

/**
 * A control made on the site — online or not: accepted or refused, with at
 * least one photo — the proof — and why, when refused. It goes into the
 * phone's queue at once, and leaves when it can.
 */
export function ControlForm({ worksiteId, taskId, taskLabel, onSettled }: { worksiteId: string; taskId: string; taskLabel: string; onSettled: (key: string, done: boolean) => void }) {
  const { t, locale } = useI18n();
  const colors = useColors();
  const { takePhoto } = usePhotoPicker();
  const prepare = usePreparePhoto();
  const [result, setResult] = useState<ControlResult | null>(null);
  const [comment, setComment] = useState('');
  const [photos, setPhotos] = useState<PreparedPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const queue = useControlQueue();
  // Leaving the form: its prepared photos go too.
  const kept = useRef<PreparedPhoto[]>([]);
  useEffect(() => {
    kept.current = photos;
  }, [photos]);
  useEffect(() => () => kept.current.forEach((photo) => discardFile(photo.uri)), []);

  const words = comment.trim() === '' ? null : comment.trim();
  const draft = result && { result, comment: words, photoFileIds: draftIds(photos.length), checkedAt: new Date().toISOString(), clientId: DRAFT_ID };
  const ready = !busy && draft !== null && isControlCheckBody(draft);

  async function addPhoto() {
    const [taken] = await takePhoto();
    if (!taken) {
      return;
    }
    const prepared = await prepare(taken);
    if (prepared) {
      setPhotos((current) => [...current, prepared]);
    }
  }

  async function save() {
    if (!result) {
      return;
    }
    setBusy(true);
    // Moved to the queue from here on: no longer this form's to discard, even left meanwhile.
    kept.current = [];
    try {
      // One key per check, drawn when it is kept: sent again, the same check comes back.
      await queue.record({ key: randomUUID(), worksiteId, taskId, taskLabel, result, comment: words, checkedAt: new Date().toISOString() }, photos.map((photo) => photo.uri));
      setPhotos([]);
      onSettled('controls.kept', true);
    } catch (error) {
      kept.current = photos;
      onSettled(error instanceof InvalidCheck ? 'controls.errors.invalid' : 'controls.notKept', false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: space.sm }}>
      <View style={styles.wrap}>
        {[ControlResult.ACCEPTED, ControlResult.REFUSED].map((one) => (
          <Chip key={one} on={result === one} label={CONTROL_RESULT_LABELS[one][locale]} onPress={() => setResult(one)} />
        ))}
      </View>
      <TextInput
        accessibilityLabel={t('controls.comment')}
        placeholder={t(result === ControlResult.REFUSED ? 'controls.commentRequired' : 'controls.comment')}
        placeholderTextColor={colors.fgMuted}
        value={comment}
        onChangeText={(value) => setComment(value.slice(0, CONTROL_COMMENT_MAX))}
        multiline
        style={[styles.field, { color: colors.fg, borderColor: colors.border, backgroundColor: colors.surfaceRaised }]}
      />
      <View style={styles.wrap}>
        {photos.map((photo, at) => (
          <Image key={photo.uri} source={{ uri: photo.uri }} style={styles.thumb} accessibilityLabel={t('controls.photo', { number: at + 1 })} />
        ))}
      </View>
      {photos.length === 0 && <AppText variant="small">{t('controls.photoRequired')}</AppText>}
      {photos.length < CONTROL_PHOTOS_MAX && (
        <Button onPress={() => void addPhoto()} disabled={busy}>
          {t('controls.addPhoto')}
        </Button>
      )}
      <Button variant="primary" onPress={() => void save()} disabled={!ready}>
        {t('controls.save')}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  field: { borderWidth: 1, borderRadius: radius.control, padding: space.md, fontSize: text.md, minHeight: 64, textAlignVertical: 'top' },
  thumb: { width: 72, height: 72, borderRadius: radius.control },
});
