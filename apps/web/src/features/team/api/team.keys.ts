/**
 * Every cache key of this feature. A worker's file is cached under the same
 * root as the workers feature uses, so an edit there refreshes it here.
 */
export const attendanceKeys = {
  all: ['attendance'] as const,
  day: (worksiteId: string, date: string) => [...attendanceKeys.all, worksiteId, date] as const,
  /** « Comme hier »: the last worked day before `date`, looked for once. */
  sourceDay: (worksiteId: string, date: string) => [...attendanceKeys.all, worksiteId, 'likeYesterday', date] as const,
  workerMonth: (worksiteId: string, workerId: string, month: string) =>
    [...attendanceKeys.all, worksiteId, 'worker', workerId, month] as const,
};

export const memberKeys = {
  all: ['workers'] as const,
  detail: (id: string) => [...memberKeys.all, 'detail', id] as const,
  rateHistory: (id: string) => [...memberKeys.all, 'detail', id, 'rate-history'] as const,
};
