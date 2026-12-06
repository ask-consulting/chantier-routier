import type { Locale } from './locale.enums';
import { JournalEntryKind, JournalWeather } from './journal.enums';

/** The weather, as people read it. */
export const JOURNAL_WEATHER_LABELS: Record<JournalWeather, Record<Locale, string>> = {
  [JournalWeather.SUNNY]: { fr: 'Ensoleillé', ar: 'مشمس' },
  [JournalWeather.CLOUDY]: { fr: 'Nuageux', ar: 'مغيّم' },
  [JournalWeather.RAIN]: { fr: 'Pluie', ar: 'مطر' },
  [JournalWeather.STORM]: { fr: 'Orage', ar: 'عاصفة' },
  [JournalWeather.WIND]: { fr: 'Vent fort', ar: 'ريح قوية' },
  [JournalWeather.HEAT]: { fr: 'Forte chaleur', ar: 'سخانة قوية' },
};

/** The kinds of note, as people read them. */
export const JOURNAL_ENTRY_KIND_LABELS: Record<JournalEntryKind, Record<Locale, string>> = {
  [JournalEntryKind.WORK_DONE]: { fr: 'Travaux faits', ar: 'الخدمة اللي تعملت' },
  [JournalEntryKind.INCIDENT]: { fr: 'Incident', ar: 'حادث' },
  [JournalEntryKind.VISIT]: { fr: 'Visite', ar: 'زيارة' },
  [JournalEntryKind.NOTE]: { fr: 'Note', ar: 'ملاحظة' },
};
