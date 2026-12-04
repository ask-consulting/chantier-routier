import { describe, expect, it } from 'vitest';
import { Permission } from '../enums/permission.enums';
import { FILE_KINDS, isFileKind, isFreeFileKind, uploadPermissionsOf } from './file-kinds';

describe('file kinds', () => {
  it('knows the kinds, and nothing else — not even what an object inherits', () => {
    expect(Object.keys(FILE_KINDS)).toEqual(['site_photo', 'plan', 'report', 'delivery_note']);
    expect(isFileKind('plan')).toBe(true);
    expect(isFileKind('contract')).toBe(false);
    expect(isFileKind('toString')).toBe(false);
    expect(isFileKind(undefined)).toBe(false);
  });

  it('asks to manage the worksite to send its plan — not the company’s plan library — nothing more for a photo', () => {
    expect(uploadPermissionsOf('plan')).toEqual([Permission.WORKSITE_MANAGE]);
    expect(uploadPermissionsOf('site_photo')).toEqual([]);
  });

  it('asks to record deliveries to send a delivery note', () => {
    expect(uploadPermissionsOf('delivery_note')).toEqual([Permission.DELIVERY_RECORD]);
  });

  it('serves the free kinds directly — not a delivery note, read through its delivery — and nothing unknown', () => {
    expect(isFreeFileKind('site_photo')).toBe(true);
    expect(isFreeFileKind('delivery_note')).toBe(false);
    expect(isFreeFileKind('contract')).toBe(false);
  });
});
