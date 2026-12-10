import { Injectable } from '@nestjs/common';
import { OFFICE_ARCHIVE_LIMITS, type DocxText, type OfficeArchiveReader } from '../domain/office-archive.port';
import { cleanedTexts } from '../domain/read-text';
import { runBounded } from './bounded-child';

/**
 * Runs in a bounded process of its own (`runBounded`): an Office archive from
 * outside, read from stdin, opened by `node:zlib` alone. Its index is read,
 * then for each part opened its local header again: the same name, method and
 * sizes, no encryption, no zip64, no name twice. Only `[Content_Types].xml`
 * and `word/document.xml` are inflated, each bounded in size and ratio, its
 * length and CRC checked. No DOCTYPE, no entity but the five and numeric ones.
 * Plain CommonJS, run by `node -e`.
 */
const OPENING = `
const zlib = require('node:zlib');
const [mode, limitsJson] = process.argv.slice(1);
const L = JSON.parse(limitsJson);
const done = (answer) => process.stdout.write(JSON.stringify(answer), () => process.exit(0));
class Refused { constructor(why) { this.why = why; } }
const no = (why = 'unreadable') => { throw new Refused(why); };
const chunks = [];
process.stdin.on('data', (chunk) => chunks.push(chunk));
process.stdin.on('end', () => {
  try {
    done(open(Buffer.concat(chunks)));
  } catch (error) {
    done({ failure: error instanceof Refused ? error.why : 'unreadable' });
  }
});

function index(b) {
  if (b.length < 22) no();
  let end = -1;
  for (let at = b.length - 22, from = Math.max(0, b.length - 22 - 0xffff); at >= from; at -= 1) {
    if (b.readUInt32LE(at) === 0x06054b50) { end = at; break; }
  }
  // The end record ends the file, its comment included: nothing after it.
  if (end < 0 || end + 22 + b.readUInt16LE(end + 20) !== b.length) no();
  const count = b.readUInt16LE(end + 10), size = b.readUInt32LE(end + 12), offset = b.readUInt32LE(end + 16);
  if (b.readUInt16LE(end + 4) !== 0 || b.readUInt16LE(end + 6) !== 0 || b.readUInt16LE(end + 8) !== count) no();
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff || count > L.entries || offset + size !== end) no();
  const entries = new Map();
  const all = [];
  let at = offset;
  for (let n = 0; n < count; n += 1) {
    if (at + 46 > end || b.readUInt32LE(at) !== 0x02014b50) no();
    const e = {
      flags: b.readUInt16LE(at + 8), method: b.readUInt16LE(at + 10), crc: b.readUInt32LE(at + 16),
      csize: b.readUInt32LE(at + 20), usize: b.readUInt32LE(at + 24), local: b.readUInt32LE(at + 42),
    };
    const nameLength = b.readUInt16LE(at + 28);
    if (at + 46 + nameLength > end) no();
    e.name = b.toString('latin1', at + 46, at + 46 + nameLength);
    if (e.csize === 0xffffffff || e.usize === 0xffffffff || e.local === 0xffffffff) no();
    if (e.name.length === 0 || e.name.includes('\\\\') || e.name.includes('\\0')) no();
    all.push(e);
    at += 46 + nameLength + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
    // An empty folder, as zip -r writes one: no part, but its place in the file counts.
    if (e.name.endsWith('/')) {
      if (e.method !== 0 || e.csize !== 0 || e.usize !== 0) no();
      continue;
    }
    const key = e.name.toLowerCase();
    if (entries.has(key)) no();
    entries.set(key, e);
  }
  // The entries fill the size the end record gives the index, which runs to that record.
  if (at !== offset + size) no();
  laidOut(b, all, offset);
  return entries;
}

/**
 * Every entry the index lists, by its place: header, name, extra, data and
 * the descriptor that may follow, one after the other from the file's first
 * byte to the index — nothing between, nothing over another, nothing unlisted.
 * Each local header says what the index says: its flags, its method, its
 * name, its CRC and sizes — or nothing of these when a descriptor follows.
 */
function laidOut(b, all, offset) {
  let cursor = 0;
  for (const e of [...all].sort((x, y) => x.local - y.local)) {
    const h = cursor;
    if (e.local !== h || h + 30 > offset || b.readUInt32LE(h) !== 0x04034b50) no();
    const flags = b.readUInt16LE(h + 6), nameLength = b.readUInt16LE(h + 26);
    if (flags !== e.flags || b.readUInt16LE(h + 8) !== e.method || b.toString('latin1', h + 30, h + 30 + nameLength) !== e.name) no();
    const agrees = (local, central) => local === central || (flags & 8 && local === 0);
    if (!agrees(b.readUInt32LE(h + 14), e.crc) || !agrees(b.readUInt32LE(h + 18), e.csize) || !agrees(b.readUInt32LE(h + 22), e.usize)) no();
    e.data = h + 30 + nameLength + b.readUInt16LE(h + 28);
    cursor = e.data + e.csize;
    if (e.flags & 8) {
      const signed = cursor + 4 <= offset && b.readUInt32LE(cursor) === 0x08074b50 ? 4 : 0;
      const at = cursor + signed;
      if (at + 12 > offset || b.readUInt32LE(at) !== e.crc || b.readUInt32LE(at + 4) !== e.csize || b.readUInt32LE(at + 8) !== e.usize) no();
      cursor = at + 12;
    }
  }
  if (cursor !== offset) no();
}

function inflate(b, e, max) {
  if (e.flags & 0x41 || (e.method !== 0 && e.method !== 8) || e.usize > max) no();
  if (e.method === 0 ? e.usize !== e.csize : e.usize > L.ratio * Math.max(e.csize, 1)) no();
  // Where its data lies, by its local header, checked against the index by laidOut.
  const data = b.subarray(e.data, e.data + e.csize);
  const out = e.method === 0 ? data : zlib.inflateRawSync(data, { maxOutputLength: Math.max(e.usize, 1) });
  if (out.length !== e.usize || zlib.crc32(out) !== e.crc) no();
  return out;
}

function part(b, entries, name, max) {
  const e = entries.get(name.toLowerCase());
  if (!e || e.name !== name) no();
  const xml = inflate(b, e, max).toString('utf8');
  if (/<!doctype|<!entity/i.test(xml)) no();
  return xml;
}

function open(b) {
  const entries = index(b);
  for (const key of entries.keys()) {
    if (/(^|\\/)vbaproject\\.bin$|(^|\\/)vbadata\\.xml$/.test(key)) no('macros');
  }
  if (/macroenabled|vnd\\.ms-office\\.vbaproject/i.test(part(b, entries, '[Content_Types].xml', L.typesBytes))) no('macros');
  const workbook = entries.has('xl/workbook.xml'), document = entries.has('word/document.xml');
  if (workbook === document || (mode === 'xlsx') !== workbook) no();
  return mode === 'xlsx' ? { checked: true } : { parts: text(part(b, entries, 'word/document.xml', L.documentBytes)) };
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decode(raw) {
  // An ampersand opens one of the five entities or a numeric reference, or the text is refused.
  if (/&(?!(?:amp|lt|gt|quot|apos|#[0-9]{1,7}|#x[0-9a-fA-F]{1,6});)/.test(raw)) no();
  return raw.replace(/&(?:(amp|lt|gt|quot|apos)|#([0-9]{1,7})|#x([0-9a-fA-F]{1,6}));/g, (all, named, decimal, hex) => {
    if (named) return NAMED[named];
    const point = decimal ? parseInt(decimal, 10) : parseInt(hex, 16);
    if (point === 0 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) no();
    return String.fromCodePoint(point);
  });
}

function text(xml) {
  const parts = [];
  let current = '', paragraph = '', total = 0;
  const keep = (piece) => {
    const room = L.totalChars - total;
    if (room <= 0) return;
    paragraph += piece.slice(0, room);
    total += Math.min(piece.length, room);
  };
  const close = () => {
    let rest = paragraph;
    paragraph = '';
    if (current.length > 0 && current.length + 1 + rest.length > L.partChars) {
      parts.push(current);
      current = '';
    }
    while (rest.length > L.partChars) {
      parts.push(rest.slice(0, L.partChars));
      rest = rest.slice(L.partChars);
    }
    current = current.length > 0 ? current + '\\n' + rest : rest;
    if (parts.length > L.parts) no('tooManyPages');
  };
  // No class runs past a tag's end or into the next one: the scan stays linear, whatever the document.
  for (const m of xml.matchAll(/<w:t(?:\\s[^<>]*)?>([^<]*)<\\/w:t>|<w:(tab|br|cr)\\b[^<>]*\\/>|<\\/w:p>/g)) {
    if (m[1] !== undefined) keep(decode(m[1]));
    else if (m[2] !== undefined) keep(m[2] === 'tab' ? '\\t' : ' ');
    else close();
  }
  if (paragraph.length > 0) close();
  if (current.trim().length > 0) parts.push(current);
  if (parts.length > L.parts) no('tooManyPages');
  return parts.filter((one) => one.trim().length > 0);
}
`;

/** Its answer, at most: the text bound and the JSON around it. */
const ANSWER_MAX_BYTES = 4 * OFFICE_ARCHIVE_LIMITS.totalChars + 1024 * 1024;

/** Each Word document or workbook opened in a bounded process of its own: the API never inflates one itself. */
@Injectable()
export class ProcessOfficeArchiveReader implements OfficeArchiveReader {
  constructor(private readonly limits: { [K in keyof typeof OFFICE_ARCHIVE_LIMITS]: number } = OFFICE_ARCHIVE_LIMITS) {}

  async documentText(bytes: Buffer, stop?: AbortSignal): Promise<DocxText> {
    const answer = await this.run('docx', bytes, stop);
    if (answer && 'parts' in answer && Array.isArray(answer.parts) && answer.parts.every((one) => typeof one === 'string')) {
      const parts = answer.parts as string[];
      const within = parts.length <= this.limits.parts && parts.every((one) => one.length <= this.limits.partChars) && parts.reduce((sum, one) => sum + one.length, 0) <= this.limits.totalChars;
      const cleaned = within ? cleanedTexts(parts) : null;
      return cleaned ? { parts: cleaned } : { failure: 'unreadableDocx' };
    }
    return { failure: answer && 'failure' in answer && answer.failure === 'tooManyPages' ? 'tooManyPages' : 'unreadableDocx' };
  }

  async workbookChecked(bytes: Buffer, stop?: AbortSignal): Promise<boolean> {
    const answer = await this.run('xlsx', bytes, stop);
    return answer !== null && 'checked' in answer && answer.checked === true;
  }

  private async run(mode: 'docx' | 'xlsx', bytes: Buffer, stop?: AbortSignal): Promise<Record<string, unknown> | null> {
    const { maxMs, heapMb, memoryMb, ...limits } = this.limits;
    const out = await runBounded(OPENING, [mode, JSON.stringify(limits)], bytes, { maxMs, heapMb, memoryMb, answerMaxBytes: ANSWER_MAX_BYTES }, stop);
    try {
      const answer = out === null ? null : (JSON.parse(out.toString('utf8')) as unknown);
      return typeof answer === 'object' && answer !== null ? (answer as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
}
