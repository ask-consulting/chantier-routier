import { CONTROL_COMMENT_MAX, CONTROL_PHOTOS_MAX, CONTROL_RESULT_LABELS, ControlResult, isControlCheckBody } from '@chantia/shared';
import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, TextInput, View } from 'react-native';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { preparePhoto, type PreparedPhoto } from '@/shared/lib/prepare-photo';
import { usePhotoPicker } from '@/shared/lib/use-photo-picker';
import { discardFile } from '@/shared/offline/photo-store';
import { radius, space, text } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button, Chip } from '@/shared/ui/kit';
import { recordControlCheck, uploadControlPhoto } from '../api';
import { controlError } from '../model/progress';

/** A placeholder id, to check a draft against the route's rules before its photos are sent. */
const DRAFT_ID = '00000000-0000-4000-8000-000000000000';
const draftIds = (count: number) => Array.from({ length: count }, (_, at) => DRAFT_ID.slice(0, -2) + String(at).padStart(2, '0'));

/**
 * A control made on the site, online: accepted or refused, with at least one
 * photo — the proof — and why, when refused. One key per check, chosen when
 * the form opens: sent again after a lost answer, the same check comes back.
 */
export function ControlForm({ worksiteId, taskId, onSettled }: { worksiteId: string; taskId: string; onSettled: (key: string, done: boolean) => void }) {
  const { t, locale } = useI18n();
  const colors = useColors();
  const { takePhoto } = usePhotoPicker();
  const [result, setResult] = useState<ControlResult | null>(null);
  const [comment, setComment] = useState('');
  const [photos, setPhotos] = useState<PreparedPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  // Drawn once, lazily: never again at each render.
  const [key, setKey] = useState(randomUUID);
  // Sent once: a retry reuses them, unless the API no longer has them.
  const sent = useRef(new Map<string, string>());
  // Fixed at the first send, with its key: a retry after a lost answer sends the very same
  // check — a body changed under the same key would be refused as another (409), then taken twice.
  const [frozen, setFrozen] = useState<{ result: ControlResult; comment: string | null; checkedAt: string } | null>(null);
  /** Nothing recorded under the key: a new one, and the check may be changed again. */
  const startOver = () => {
    setKey(randomUUID());
    setFrozen(null);
    sent.current.clear();
  };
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
    try {
      const prepared = await preparePhoto(taken);
      setPhotos((current) => [...current, prepared]);
    } finally {
      // The camera's original carries its EXIF and GPS: gone, prepared or not.
      discardFile(taken.uri);
    }
  }

  async function save() {
    if (!result) {
      return;
    }
    const check = frozen ?? { result, comment: words, checkedAt: new Date().toISOString() };
    setFrozen(check);
    setBusy(true);
    try {
      const photoFileIds: string[] = [];
      for (const photo of photos) {
        const id = sent.current.get(photo.uri) ?? (await uploadControlPhoto(worksiteId, photo));
        sent.current.set(photo.uri, id);
        photoFileIds.push(id);
      }
      await recordControlCheck(taskId, { ...check, photoFileIds, clientId: key });
      photos.forEach((photo) => discardFile(photo.uri));
      setPhotos([]);
      onSettled('controls.saved', true);
    } catch (error) {
      const refused = controlError(error);
      if (refused === 'photos') {
        // Nothing taken under the key: the photos go again on the next try, the check as it was.
        sent.current.clear();
      } else if (refused !== 'failed') {
        // Refused for good (its key, its content, its right): nothing recorded under the key.
        startOver();
      }
      onSettled(`controls.errors.${refused}`, false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: space.sm }}>
      <View style={styles.wrap}>
        {[ControlResult.ACCEPTED, ControlResult.REFUSED].map((one) => (
          <Chip key={one} on={result === one} label={CONTROL_RESULT_LABELS[one][locale]} onPress={() => !frozen && setResult(one)} />
        ))}
      </View>
      <TextInput
        accessibilityLabel={t('controls.comment')}
        placeholder={t(result === ControlResult.REFUSED ? 'controls.commentRequired' : 'controls.comment')}
        placeholderTextColor={colors.fgMuted}
        value={comment}
        onChangeText={(value) => setComment(value.slice(0, CONTROL_COMMENT_MAX))}
        // Sent once without an answer: the same check goes again, unchanged.
        editable={!frozen}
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
        <Button onPress={() => void addPhoto()} disabled={busy || frozen !== null}>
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
