import { SHARED_MESSAGES } from '@chantia/shared';

/**
 * The phone's own words in French, after the shared ones. Namespaced by
 * screen or feature (`signIn`, `menu`, …); placeholders as `{name}`.
 */
export const fr = {
  ...SHARED_MESSAGES.fr,
  tabs: {
    home: 'Accueil',
    worksites: 'Chantiers',
    add: 'Ajouter',
    team: 'Équipe',
    menu: 'Menu',
    notifications: { one: 'Notifications, {count} nouvelle', other: 'Notifications, {count} nouvelles' },
  },
  screens: {
    publish: 'Nouvelle publication',
    expense: 'Nouvelle dépense',
    delivery: 'Réception',
    comments: 'Commentaires',
    notifications: 'Notifications',
    member: 'Fiche ouvrier',
    invitation: 'Invitation',
    back: 'Retour',
    team: 'Équipe',
    add: 'Ajouter',
  },
  menu: {
    notifications: 'Notifications',
    clients: 'Clients',
    equipment: 'Parc matériel',
    materials: 'Matières',
    costs: 'Coûts et paie',
    invitations: 'Invitations',
    soon: 'Bientôt',
    soonLabel: '{label}, bientôt',
    settings: 'Réglages',
    language: 'Langue',
    languageName: 'Français',
    theme: 'Thème',
    themeDark: 'Sombre, comme le téléphone',
    themeLight: 'Clair, comme le téléphone',
    signOut: 'Se déconnecter',
  },
  companies: {
    title: 'Mes entreprises',
    current: '{name}, entreprise actuelle',
    switchTo: 'Passer à {name}',
    switching: 'Passage…',
    failed: 'Le changement d’entreprise a échoué. Réessayez.',
  },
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
