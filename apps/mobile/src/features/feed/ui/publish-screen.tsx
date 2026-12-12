import { router } from 'expo-router';
import { Camera, CircleCheck, ImagePlus, X } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { ME, WORKSITES } from '@/preview';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space, text } from '@/shared/theme/tokens';
import { usePhotoPicker, type PickedPhoto } from '@/shared/lib/use-photo-picker';
import { AppText, Avatar, Button, Card, Chip, PreviewBanner, Screen } from '@/shared/ui/kit';
import { TakenPhoto } from '@/shared/ui/taken-photo';
import { DRAFT_ERRORS, PROGRESS_STEPS, validateDraft, type DraftError } from '../model/feed';

/**
 * Posting from a worksite: which one, what happened, photos, and how far the
 * task has come. The camera and the gallery are the phone's own; the photos
 * stay on the phone — with no API, « Publier » only says what would be sent.
 */
export function PublishScreen() {
  const colors = useColors();
  const { takePhoto, pickPhotos } = usePhotoPicker();
  const [worksiteId, setWorksiteId] = useState<string | null>(WORKSITES[0]?.id ?? null);
  const [body, setBody] = useState('');
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<DraftError | null>(null);
  const [published, setPublished] = useState(false);

  const add = (picked: PickedPhoto[]) => {
    setPhotos((current) => [...current, ...picked]);
    setError(null);
  };

  const submit = () => {
    const problem = validateDraft({ worksiteId, text: body, photoCount: photos.length });
    setError(problem);
    setPublished(problem === null);
  };

  if (published) {
    const name = WORKSITES.find((worksite) => worksite.id === worksiteId)?.name ?? '';
    return (
      <Screen edges={['bottom']}>
        <View style={[styles.done, { backgroundColor: colors.successSubtle }]}>
          <CircleCheck size={20} color={colors.successOnSubtle} />
          <AppText style={{ color: colors.successOnSubtle, fontWeight: '600', flex: 1 }}>
            Publié sur {name}
            {photos.length > 0 ? `, avec ${photos.length} photo${photos.length > 1 ? 's' : ''}` : ''}.
          </AppText>
        </View>
        <AppText variant="muted">C&apos;est un exemple : la publication n&apos;apparaîtra dans le fil qu&apos;une fois l&apos;API branchée.</AppText>
        <Button variant="primary" onPress={() => router.back()}>
          Retour
        </Button>
      </Screen>
    );
  }

  return (
    <Screen edges={['bottom']}>
      <PreviewBanner>Rien n&apos;est envoyé, les photos restent sur ce téléphone.</PreviewBanner>
      <Card style={{ padding: space.lg, gap: space.lg }}>
        <View style={styles.row}>
          <Avatar name={ME.name} tone={ME.tone} decorative />
          <AppText variant="title">{ME.name}</AppText>
        </View>

        <View style={{ gap: space.sm }}>
          <AppText variant="muted">Chantier</AppText>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
            {WORKSITES.map((worksite) => (
              <Chip
                key={worksite.id}
                on={worksite.id === worksiteId}
                label={worksite.name}
                onPress={() => {
                  setWorksiteId(worksite.id);
                  setError(null);
                }}
              />
            ))}
          </ScrollView>
        </View>

        <TextInput
          multiline
          value={body}
          onChangeText={(value) => {
            setBody(value);
            setError(null);
          }}
          placeholder="Qu'est-ce qui a avancé aujourd'hui ?"
          placeholderTextColor={colors.fgSubtle}
          accessibilityLabel="Texte de la publication"
          style={[styles.body, { color: colors.fg }]}
        />

        <View style={styles.grid}>
          {photos.map((photo) => (
            <View key={photo.uri} style={styles.thumb}>
              <TakenPhoto photo={photo} style={StyleSheet.absoluteFill} label={photo.name} />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Retirer ${photo.name}`}
                onPress={() => setPhotos((current) => current.filter((candidate) => candidate.uri !== photo.uri))}
                // 28 drawn, 44 pressed.
                hitSlop={8}
                style={[styles.remove, { backgroundColor: colors.surfaceRaised }]}
              >
                <X size={16} color={colors.fg} />
              </Pressable>
            </View>
          ))}
          <Pressable
            accessibilityRole="button"
            onPress={async () => add(await takePhoto())}
            style={[styles.thumb, styles.add, { borderColor: colors.borderStrong }]}
          >
            <Camera size={26} color={colors.primary} />
            <AppText variant="small" style={{ color: colors.primary, fontWeight: '700' }}>
              Prendre
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={async () => add(await pickPhotos())}
            style={[styles.thumb, styles.add, { borderColor: colors.borderStrong }]}
          >
            <ImagePlus size={26} color={colors.primary} />
            <AppText variant="small" style={{ color: colors.primary, fontWeight: '700' }}>
              Galerie
            </AppText>
          </Pressable>
        </View>

        <View style={{ gap: space.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: space.lg }}>
          <View style={styles.between}>
            <AppText style={{ fontWeight: '600' }}>Avancement de la tâche</AppText>
            <AppText variant="muted">{progress === null ? 'Non renseigné' : `${progress} %`}</AppText>
          </View>
          <View style={styles.steps}>
            {PROGRESS_STEPS.map((step) => {
              const on = progress === step;
              return (
                <Pressable
                  key={step}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  onPress={() => setProgress(on ? null : step)}
                  style={[
                    styles.step,
                    { backgroundColor: on ? colors.primary : colors.surfaceRaised, borderColor: colors.borderStrong },
                  ]}
                >
                  <AppText style={{ fontWeight: '700', fontSize: text.sm, color: on ? colors.fgOnAccent : colors.fg }}>
                    {step === 100 ? 'Fini' : `${step} %`}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        </View>

        {error && (
          <View accessibilityRole="alert" style={[styles.error, { backgroundColor: colors.dangerSubtle }]}>
            <AppText style={{ color: colors.dangerOnSubtle }}>{DRAFT_ERRORS[error]}</AppText>
          </View>
        )}
      </Card>
      <Button variant="primary" style={{ minHeight: 52 }} onPress={submit}>
        Publier
      </Button>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  between: { flexDirection: 'row', justifyContent: 'space-between' },
  body: { minHeight: 96, fontSize: text.lg, textAlignVertical: 'top' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  thumb: { width: '31.5%', aspectRatio: 1, borderRadius: radius.control, overflow: 'hidden' },
  add: { borderWidth: 2, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', gap: 4 },
  remove: { position: 'absolute', top: 6, end: 6, width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  steps: { flexDirection: 'row', gap: 6 },
  step: { flex: 1, minHeight: 44, borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  error: { padding: space.md, borderRadius: radius.control },
  done: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.control },
});
