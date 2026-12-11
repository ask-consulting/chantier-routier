const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An id as the API gives it: anything else — a link typed by hand, say — reads nothing and keeps nothing. */
export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
