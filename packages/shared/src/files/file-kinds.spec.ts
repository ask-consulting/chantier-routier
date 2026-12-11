import { describe, expect, it } from 'vitest';
import { Permission } from '../enums/permission.enums';
import { FILE_KINDS, fileKindAccepts, isFileKind, isFreeFileKind, isUploadableFileKind, uploadPermissionsOf } from './file-kinds';

describe('file kinds', () => {
  it('knows the kinds, and nothing else — not even what an object inherits', () => {
    expect(Object.keys(FILE_KINDS)).toEqual(['site_photo', 'plan', 'report', 'delivery_note', 'expense_receipt', 'journal_photo', 'control_photo', 'hse_photo', 'dao_document']);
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

  it('asks to record expenses to send a receipt, read only through its expense', () => {
    expect(uploadPermissionsOf('expense_receipt')).toEqual([Permission.EXPENSE_RECORD]);
    expect(isFreeFileKind('expense_receipt')).toBe(false);
  });

  it('serves the free kinds directly — not a delivery note, read through its delivery — and nothing unknown', () => {
    expect(isFreeFileKind('site_photo')).toBe(true);
    expect(isFreeFileKind('delivery_note')).toBe(false);
    expect(isFreeFileKind('contract')).toBe(false);
  });

  it('keeps a journal photo a photo, and lets the other kinds take what they took', () => {
    expect(fileKindAccepts('journal_photo', 'image/jpeg')).toBe(true);
    expect(fileKindAccepts('journal_photo', 'application/pdf')).toBe(false);
    expect(fileKindAccepts('expense_receipt', 'application/pdf')).toBe(true);
    expect(isFreeFileKind('journal_photo')).toBe(false);
    expect(uploadPermissionsOf('journal_photo')).toEqual([Permission.JOURNAL_WRITE]);
    // A control's photo: a photo only, read through its check, sent by whoever records progress.
    expect(fileKindAccepts('control_photo', 'image/png')).toBe(true);
    expect(fileKindAccepts('control_photo', 'application/pdf')).toBe(false);
    expect(isFreeFileKind('control_photo')).toBe(false);
    expect(uploadPermissionsOf('control_photo')).toEqual([Permission.PROGRESS_RECORD]);
  });

  it('keeps a tender file’s document for its validation alone: never sent through /files, never served by it', () => {
    expect(isFreeFileKind('dao_document')).toBe(false);
    expect(isUploadableFileKind('dao_document')).toBe(false);
    expect(isUploadableFileKind('site_photo')).toBe(true);
    expect(isUploadableFileKind('expense_receipt')).toBe(true);
  });
});
