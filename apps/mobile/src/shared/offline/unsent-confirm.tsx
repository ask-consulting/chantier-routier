import { View } from 'react-native';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space } from '@/shared/theme/tokens';
import { AppText, Button } from '@/shared/ui/kit';

/**
 * Before what would lose the writes not yet sent — signing out, moving to
 * another company: how many, and the choice to go on or not.
 */
export function UnsentConfirm({
  count,
  action,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  count: number;
  /** « vous déconnecter », « changer d'entreprise ». */
  action: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const colors = useColors();
  const many = count > 1;
  return (
    <View accessibilityRole="alert" style={{ gap: space.sm, padding: space.md, borderRadius: radius.control, backgroundColor: colors.dangerSubtle }}>
      <AppText style={{ color: colors.dangerOnSubtle }}>
        {count} enregistrement{many ? 's' : ''} (pointage, réception) {many ? 'ne sont' : "n'est"} pas encore envoyé{many ? 's' : ''} :{' '}
        {many ? 'ils seront perdus' : 'il sera perdu'} si vous {action} maintenant. Attendez le réseau pour les envoyer.
      </AppText>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button style={{ flex: 1 }} onPress={onCancel}>
          Attendre
        </Button>
        <Button variant="primary" style={{ flex: 1 }} onPress={onConfirm}>
          {confirmLabel}
        </Button>
      </View>
    </View>
  );
}
