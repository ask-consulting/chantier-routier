import { describe, expect, it } from 'vitest';
import { sniffFileType } from './file-type';

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((part) => (typeof part === 'string' ? [...part].map((c) => c.charCodeAt(0)) : part)));

describe('sniffFileType', () => {
  it('knows a file by its first bytes, whatever its name says', () => {
    expect(sniffFileType(bytes([0xff, 0xd8, 0xff, 0xe0]), 'bon.png')).toBe('image/jpeg');
    expect(sniffFileType(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(sniffFileType(bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8 '))).toBe('image/webp');
    expect(sniffFileType(bytes('%PDF-1.7'), 'bordereau.jpg')).toBe('application/pdf');
  });

  it('recognises an iPhone photo — to refuse it with a reason', () => {
    expect(sniffFileType(bytes([0, 0, 0, 24], 'ftypheic'))).toBe('image/heic');
  });

  it('takes a zip for a spreadsheet only when it is named one, and text for a CSV', () => {
    expect(sniffFileType(bytes([0x50, 0x4b, 0x03, 0x04]), 'dqe.xlsx')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(sniffFileType(bytes([0x50, 0x4b, 0x03, 0x04]), 'archive.zip')).toBeNull();
    expect(sniffFileType(bytes('article;prix\r\n1;20'), 'bpu.csv')).toBe('text/csv');
    expect(sniffFileType(bytes([0x00, 0x01]), 'fake.csv')).toBeNull();
  });

  it('refuses anything else', () => {
    expect(sniffFileType(bytes('MZ'), 'setup.exe')).toBeNull();
    expect(sniffFileType(new Uint8Array())).toBeNull();
  });
});
