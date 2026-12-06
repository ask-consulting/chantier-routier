import { SHARED_MESSAGES } from '@chantia/shared';

/** The phone's own words in Arabic: the same keys as `fr`, a test holds them together. */
export const ar = {
  ...SHARED_MESSAGES.ar,
  app: {
    restartForLanguage: 'أعد تشغيل التطبيق لتطبيق اللغة.',
  },
  signIn: {
    ...SHARED_MESSAGES.ar.signIn,
    intro: 'سجّل الدخول بحساب شركتك.',
    demo: 'اكتشف النسخة التجريبية',
    demoOpening: 'جارٍ الفتح…',
    demoUnavailable: 'النسخة التجريبية غير متاحة.',
    sessionEnded: 'انتهت جلستك. سجّل الدخول من جديد.',
    failed: 'فشل تسجيل الدخول. أعد المحاولة.',
  },
};
