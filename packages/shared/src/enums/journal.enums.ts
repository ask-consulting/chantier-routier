/** The weather of a day on the worksite, one value a day (docs/19). */
export enum JournalWeather {
  SUNNY = 'sunny',
  CLOUDY = 'cloudy',
  RAIN = 'rain',
  STORM = 'storm',
  WIND = 'wind',
  HEAT = 'heat',
}

/** What a note of the site journal is about. */
export enum JournalEntryKind {
  WORK_DONE = 'work_done',
  INCIDENT = 'incident',
  VISIT = 'visit',
  NOTE = 'note',
}
