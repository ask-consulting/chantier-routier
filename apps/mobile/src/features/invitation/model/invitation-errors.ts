import { ApiError } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';

/**
 * What went wrong, in fixed words — never the API's own message, never what
 * was typed. The same reading as the web's invitation page.
 */
export function invitationError(error: unknown, way: 'new' | 'existing'): string {
  if (error instanceof NetworkError) {
    return 'Pas de connexion. Vérifiez le réseau.';
  }
  if (!(error instanceof ApiError)) {
    return 'L’opération a échoué. Réessayez.';
  }
  const codes = (error.fields ?? []).map((field) => field.code);
  if (codes.includes('invitation.errors.tooManyCodeTries')) {
    return 'Trop d’essais pour cette adresse. Demandez à votre administrateur de vous renvoyer l’invitation.';
  }
  if (codes.includes('invitation.errors.code')) {
    return 'Ce code est incorrect ou n’est plus valable : demandez-en un nouveau.';
  }
  if (error.status === 429) {
    return 'Trop de demandes. Réessayez dans un quart d’heure.';
  }
  if (way === 'new' && error.status === 400 && codes.length > 0) {
    return 'Ce mot de passe ne suit pas les règles : 10 caractères au moins, sans votre nom ni votre adresse.';
  }
  if (way === 'existing' && error.status === 403) {
    return 'Ce compte est désactivé. Adressez-vous à votre administrateur.';
  }
  if (way === 'existing') {
    return 'Mot de passe incorrect, ou invitation qui n’est plus valable.';
  }
  return 'Cette invitation n’est plus valable. Demandez-en une nouvelle.';
}
