import { describe, expect, it } from 'vitest';
import { daoSourceUnit, daoSourceUnitOf, DOC_CONTENT_TYPE, DOCX_CONTENT_TYPE } from './dao-import.interface';

describe('what a source counts, by its file', () => {
  it('counts a PDF’s pages and a Word document’s parts, .docx or .doc — and nothing in an Excel', () => {
    expect(daoSourceUnit('pdf')).toBe('page');
    expect(daoSourceUnit('docx')).toBe('part');
    expect(daoSourceUnit('doc')).toBe('part');
    expect(daoSourceUnit('xlsx')).toBe('none');
  });

  it('says the same of a kept file by its type, and no unit where a page means nothing', () => {
    expect(daoSourceUnitOf('application/pdf')).toBe('page');
    expect(daoSourceUnitOf(DOCX_CONTENT_TYPE)).toBe('part');
    expect(daoSourceUnitOf(DOC_CONTENT_TYPE)).toBe('part');
    expect(daoSourceUnitOf('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toBeNull();
    expect(daoSourceUnitOf('image/jpeg')).toBeNull();
    expect(daoSourceUnitOf('toString')).toBeNull();
  });
});
