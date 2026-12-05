import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateWorkerDto } from './create-worker.dto';
import { UpdateWorkerDto } from './update-worker.dto';

const errorsOn = (type: new () => object, body: object): string[] =>
  validateSync(plainToInstance(type, body)).flatMap(function walk(error): string[] {
    return error.children?.length ? error.children.flatMap(walk).map((path) => `${error.property}.${path}`) : [error.property];
  });
const RLO = '\u202E';
const ALM = '\u061C';
const LS = '\u2028';

describe('a worker’s name and qualification', () => {
  it('take Arabic or Latin letters', () => {
    expect(errorsOn(CreateWorkerDto, { name: 'كريم بن علي', qualification: 'Maçon' })).toEqual([]);
  });

  it('refuse a blank name, and what hides or turns the text around — on creation and on change', () => {
    expect(errorsOn(CreateWorkerDto, { name: ' ' })).toEqual(['name']);
    expect(errorsOn(CreateWorkerDto, { name: `Karim${RLO}` })).toEqual(['name']);
    expect(errorsOn(CreateWorkerDto, { name: 'Karim', qualification: `Maçon${ALM}` })).toEqual(['qualification']);
    expect(errorsOn(UpdateWorkerDto, { name: `Karim${LS}Benali` })).toEqual(['name']);
    expect(errorsOn(UpdateWorkerDto, { name: '' })).toEqual(['name']);
  });
});
