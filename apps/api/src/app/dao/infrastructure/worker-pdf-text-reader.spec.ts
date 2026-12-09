import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFHexString, StandardFonts } from 'pdf-lib';
import { PDF_TEXT_LIMITS } from '../domain/pdf-text.port';
import { WorkerPdfTextReader } from './worker-pdf-text-reader';

/** A PDF made up here: pages of text, no real tender. */
async function aPdf(pages: string[], change?: (doc: PDFDocument) => void): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const text of pages) {
    const page = doc.addPage([595, 842]);
    if (text) {
      page.drawText(text, { x: 20, y: 800, size: 4, font, lineHeight: 5, maxWidth: 560 });
    }
  }
  change?.(doc);
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

/** RC4, for the standard security handler of revision 2: enough to make an encrypted PDF, here only. */
function rc4(key: Buffer, data: Buffer): Buffer {
  const s = Array.from({ length: 256 }, (_, index) => index);
  for (let i = 0, j = 0; i < 256; i += 1) {
    j = (j + s[i]! + key[i % key.length]!) % 256;
    [s[i], s[j]] = [s[j]!, s[i]!];
  }
  const out = Buffer.alloc(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n += 1) {
    i = (i + 1) % 256;
    j = (j + s[i]!) % 256;
    [s[i], s[j]] = [s[j]!, s[i]!];
    out[n] = data[n]! ^ s[(s[i]! + s[j]!) % 256]!;
  }
  return out;
}

/** Encrypted with an owner's password only: it opens with no password at all — still refused. */
function ownerLocked(doc: PDFDocument): void {
  const pad = Buffer.from('28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A', 'hex');
  const id = Buffer.alloc(16, 0x22);
  const owner = rc4(createHash('md5').update(Buffer.concat([Buffer.from('owner'), pad]).subarray(0, 32)).digest().subarray(0, 5), pad);
  const p = Buffer.alloc(4);
  p.writeInt32LE(-4);
  const key = createHash('md5').update(Buffer.concat([pad, owner, p, id])).digest().subarray(0, 5);
  doc.context.trailerInfo.Encrypt = doc.context.obj({
    Filter: 'Standard',
    V: 1,
    R: 2,
    O: PDFHexString.of(owner.toString('hex')),
    U: PDFHexString.of(rc4(key, pad).toString('hex')),
    P: -4,
  });
  doc.context.trailerInfo.ID = doc.context.obj([PDFHexString.of(id.toString('hex')), PDFHexString.of(id.toString('hex'))]);
}

describe('a PDF from outside, read in a thread of its own (docs/29)', () => {
  const reader = new WorkerPdfTextReader();

  it('reads each page’s text', async () => {
    const read = await reader.read(await aPdf(['Bordereau des prix', 'Délai d exécution : 180 jours']));
    expect(read).toEqual({ pages: [expect.stringContaining('Bordereau des prix'), expect.stringContaining('180 jours')] });
  });

  it('refuses more pages than a draft takes, before reading one', async () => {
    expect(await reader.read(await aPdf(Array.from({ length: PDF_TEXT_LIMITS.pages + 1 }, () => '')))).toEqual({ failure: 'tooManyPages' });
  });

  it('cuts a page’s text, and the whole, at their bounds', async () => {
    const huge = 'Déblai '.repeat(4_000);
    const read = await new WorkerPdfTextReader({ ...PDF_TEXT_LIMITS, pageChars: 1_000, totalChars: 1_500 }).read(await aPdf([huge, huge, huge]));
    expect('pages' in read && read.pages.map((page) => page.length)).toEqual([1_000, 500, 0]);
  });

  it('fails a truncated file, a file that is not a PDF, and an encrypted one — never throws', async () => {
    const whole = await aPdf(['Avis']);
    expect(await reader.read(whole.subarray(0, whole.length / 3))).toEqual({ failure: 'unreadablePdf' });
    expect(await reader.read(Buffer.from('<html>not a PDF</html>'))).toEqual({ failure: 'unreadablePdf' });
    const locked = await aPdf(['Avis'], (doc) => {
      doc.context.trailerInfo.Encrypt = doc.context.obj({
        Filter: 'Standard',
        V: 1,
        R: 2,
        O: PDFHexString.of('00'.repeat(32)),
        U: PDFHexString.of('11'.repeat(32)),
        P: -4,
      });
      doc.context.trailerInfo.ID = doc.context.obj([PDFHexString.of('22'.repeat(16)), PDFHexString.of('22'.repeat(16))]);
    });
    expect(await reader.read(locked)).toEqual({ failure: 'encryptedPdf' });
    expect(await reader.read(await aPdf(['Avis'], ownerLocked))).toEqual({ failure: 'encryptedPdf' });
  });

  it('ends the thread at once when the draft’s time runs out, rejecting with its reason', async () => {
    const reader = new WorkerPdfTextReader();
    const stop = new AbortController();
    const reading = reader.read(await aPdf(['Article 1']), stop.signal);
    stop.abort(new Error('past its time'));
    await expect(reading).rejects.toThrow('past its time');
    await expect(reader.read(await aPdf(['Article 1']), stop.signal)).rejects.toThrow('past its time');
  });

  it('stops a reading past its time: the file fails, the server goes on', async () => {
    const started = Date.now();
    expect(await new WorkerPdfTextReader({ ...PDF_TEXT_LIMITS, maxMs: 1 }).read(await aPdf(['Avis', 'CCAP']))).toEqual({ failure: 'unreadablePdf' });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(await reader.read(await aPdf(['Encore lisible']))).toEqual({ pages: [expect.stringContaining('Encore lisible')] });
  });
}, 60_000);
