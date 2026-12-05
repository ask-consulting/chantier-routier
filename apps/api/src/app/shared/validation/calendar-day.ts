import { applyDecorators } from '@nestjs/common';
import { IsISO8601, ValidateBy, buildMessage } from 'class-validator';

/** The days a worksite's date may fall on: what the business means, and what the database holds. */
export const CALENDAR_DAY_MIN = '2000-01-01';
export const CALENDAR_DAY_MAX = '2100-12-31';

/**
 * A date in ISO 8601 — a day, or a time whose day counts — between
 * `CALENDAR_DAY_MIN` and `CALENDAR_DAY_MAX`. A year 0 or 9999 is refused
 * (400) rather than reaching the database.
 */
export const CalendarDay = (): PropertyDecorator =>
  applyDecorators(
    IsISO8601({ strict: true }),
    ValidateBy({
      name: 'calendarDay',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' && value.slice(0, 10) >= CALENDAR_DAY_MIN && value.slice(0, 10) <= CALENDAR_DAY_MAX,
        defaultMessage: buildMessage((each) => `${each}$property must fall between ${CALENDAR_DAY_MIN} and ${CALENDAR_DAY_MAX}`),
      },
    }),
  );
