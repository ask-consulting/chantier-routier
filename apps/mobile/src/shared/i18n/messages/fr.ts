import { SHARED_MESSAGES } from '@chantia/shared';

/**
 * The phone's own words in French, after the shared ones. Namespaced by
 * screen or feature (`signIn`, `menu`, …); placeholders as `{name}`.
 */
export const fr = {
  ...SHARED_MESSAGES.fr,
  app: {
    restartForLanguage: 'Redémarrez l’application pour appliquer la langue.',
  },
  signIn: {
    ...SHARED_MESSAGES.fr.signIn,
    intro: 'Connectez-vous avec le compte de votre entreprise.',
    demo: 'Découvrir la démonstration',
    demoOpening: 'Ouverture…',
    demoUnavailable: 'La démonstration n’est pas disponible.',
    sessionEnded: 'Votre session a pris fin. Reconnectez-vous.',
    failed: 'La connexion a échoué. Réessayez.',
  },
};
