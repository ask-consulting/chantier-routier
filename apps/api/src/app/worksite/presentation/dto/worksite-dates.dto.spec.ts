import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateWorksiteDto } from './create-worksite.dto';
import { UpdateWorksiteDto } from './update-worksite.dto';

const errorsOn = (dto: object) => validateSync(dto).map((error) => error.property);

describe('a worksite’s dates', () => {
  it('fall between 2000 and 2100, on creation and on change — a year 0 is a 400, not a failure', () => {
    const create = (body: object) => errorsOn(plainToInstance(CreateWorksiteDto, { code: 'RN7', name: 'RN7', ...body }));
    expect(create({ plannedStartDate: '2026-09-01', plannedEndDate: '2026-12-15' })).toEqual([]);
    expect(create({ plannedStartDate: null, plannedEndDate: null })).toEqual([]);
    expect(create({ plannedStartDate: '0000-01-01' })).toEqual(['plannedStartDate']);
    expect(create({ plannedEndDate: '2101-01-01' })).toEqual(['plannedEndDate']);

    const update = (body: object) => errorsOn(plainToInstance(UpdateWorksiteDto, body));
    expect(update({ plannedStartDate: '2000-01-01', plannedEndDate: '2100-12-31' })).toEqual([]);
    expect(update({ plannedStartDate: '1999-12-31' })).toEqual(['plannedStartDate']);
    expect(update({ plannedEndDate: '9999-12-31' })).toEqual(['plannedEndDate']);
  });
});
