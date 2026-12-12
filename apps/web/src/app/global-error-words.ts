/**
 * The words of the last screen, when the application itself could not be drawn:
 * no bundle to read them from, and no way to know the language. Both are said.
 * The same as `pageError` in `messages/` — a test holds them together.
 */
export const GLOBAL_ERROR_WORDS = {
  fr: {
    title: 'Cette page ne s’affiche pas',
    description:
      'Un problème est survenu. Rechargez la page. Si vous étiez en train d’écrire, vérifiez ce qui est enregistré avant de recommencer : la saisie est peut-être perdue.',
    reload: 'Recharger la page',
    home: 'Revenir à l’accueil',
  },
  ar: {
    title: 'الصفحة هاذي ما حبّتش تتحلّ',
    description:
      'صار مشكل. عاود حلّ الصفحة. كان كنت قاعد تكتب، ثبّت شنوّة تسجّل قبل ما تعاود: اللي كتبتو ينجّم يكون ضاع.',
    reload: 'عاود حلّ الصفحة',
    home: 'ارجع للرئيسية',
  },
} as const;
