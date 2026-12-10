import { Injectable } from '@nestjs/common';
import { join } from 'node:path';
import { OFFICE_ARCHIVE_LIMITS, type DocText, type DocxText, type OfficeArchiveReader } from '../domain/office-archive.port';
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
const [mode, limitsJson, cfbPath, zipPath, relationsPath] = process.argv.slice(1);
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

/** The parts by their name in lower case, laid out as the index says: zip-layout.cjs, the API's own reader of a workbook. */
function index(b) {
  let parts;
  try {
    parts = require(zipPath).zipIndex(b, { entries: L.entries });
  } catch {
    no();
  }
  return new Map([...parts.values()].map((e) => [e.name.toLowerCase(), e]));
}

function inflate(b, e, max) {
  if (e.flags & 0x41 || (e.method !== 0 && e.method !== 8) || e.size > max) no();
  if (e.method === 0 ? e.size !== e.compressedSize : e.size > L.ratio * Math.max(e.compressedSize, 1)) no();
  // Where its data lies, by its local header, checked against the index by zip-layout.cjs.
  const data = b.subarray(e.data, e.data + e.compressedSize);
  const out = e.method === 0 ? data : zlib.inflateRawSync(data, { maxOutputLength: Math.max(e.size, 1) });
  if (out.length !== e.size || zlib.crc32(out) !== e.crc) no();
  return out;
}

const UTF8 = new TextDecoder('utf-8', { fatal: true });
/**
 * A part's XML, as Office writes it: UTF-8 and nothing else — bytes that are
 * no UTF-8 refused, a NUL refused (another encoding read as this one), a
 * declaration of another encoding refused — so what is read is what Office
 * reads.
 */
function part(b, entries, name, max) {
  const e = entries.get(name.toLowerCase());
  if (!e || e.name !== name) no();
  let xml;
  try {
    xml = UTF8.decode(inflate(b, e, max));
  } catch (error) {
    if (error instanceof Refused) throw error;
    no();
  }
  if (xml.includes('\\u0000')) no();
  const declared = /^\\s*<\\?xml[^>]*?\\bencoding\\s*=\\s*["']([^"']*)["']/i.exec(xml);
  if (declared && declared[1].toLowerCase() !== 'utf-8') no();
  // XML begins with a tag: text that does not was written in some other way.
  if (!xml.trimStart().startsWith('<')) no();
  if (/<!doctype|<!entity/i.test(xml)) no();
  return xml;
}

function open(b) {
  if (mode === 'doc') return docText(b);
  const entries = index(b);
  for (const key of entries.keys()) {
    if (/(^|\\/)vbaproject\\.bin$|(^|\\/)vbadata\\.xml$/.test(key)) no('macros');
  }
  const types = part(b, entries, '[Content_Types].xml', L.typesBytes);
  // Its types as Office writes them: plain text, nothing spelled otherwise.
  if (types.includes('&#')) no();
  if (/macroenabled|vnd\\.ms-office\\.vbaproject/i.test(types)) no('macros');
  // Its relations, every one of them, read as Word reads them: a few, each bounded.
  const relations = [...entries.values()].filter((one) => one.name.toLowerCase().endsWith('.rels'));
  if (relations.length > L.relations) no();
  for (const e of relations) {
    const raw = part(b, entries, e.name, L.typesBytes);
    if (/vbaproject/i.test(decode(raw))) no('macros');
    // Nothing fetched from elsewhere when it is opened: a target outside the file is a link, or nothing. Each tag
    // read as XML writes it, every character once; its values decoded, then compared whole.
    for (const attributes of require(relationsPath).relationTags(raw)) {
      // No attribute of another namespace: what Office would read in place of the one seen here.
      if ([...attributes.keys()].some((name) => name.includes(':') && !name.startsWith('xmlns:'))) no();
      // Inside is Internal exactly, or no mode at all: anything else is outside.
      const inside = !attributes.has('targetmode') || decode(attributes.get('targetmode')) === 'Internal';
      const target = decode(attributes.get('target') ?? '');
      if (inside) {
        // A part of the file: never an address, a scheme or a share.
        if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//') || target.startsWith('\\\\')) no();
      } else if (!HYPERLINK.has(decode(attributes.get('type') ?? '')) || !LINKED.test(e.name)) {
        // Outside, a link only, and only from a part that holds text: never from the settings, which name a template.
        no();
      }
    }
  }
  const workbook = entries.has('xl/workbook.xml'), document = entries.has('word/document.xml');
  if (workbook === document || (mode === 'xlsx') !== workbook) no();
  return mode === 'xlsx' ? { checked: true } : text(part(b, entries, 'word/document.xml', L.documentBytes));
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
/** A hyperlink's relation, as Office writes it (Transitional, then Strict): the one kind of target outside the file taken. */
const HYPERLINK = new Set([
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink',
  'http://purl.oclc.org/ooxml/officeDocument/relationships/hyperlink',
]);

/** The parts whose relations may hold a link outside the file: those with text in them — the body, a header, a footer, notes, a sheet. */
const LINKED = /^(?:word\\/_rels\\/(?:document|header[0-9]+|footer[0-9]+|footnotes|endnotes|comments)\\.xml\\.rels|xl\\/worksheets\\/_rels\\/sheet[0-9]+\\.xml\\.rels|xl\\/drawings\\/_rels\\/drawing[0-9]+\\.xml\\.rels)$/;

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

/**
 * Paragraphs cut into parts of about L.partChars, between paragraphs; a
 * paragraph too long is cut itself. A text past its bounds — L.totalChars, or
 * L.parts parts — is cut there, never refused.
 */
function splitter() {
  const parts = [];
  let current = '', paragraph = '', total = 0;
  // Whether some text was left out at a bound: the screen says lines may be missing.
  let cut = false;
  const keep = (raw) => {
    // Control characters but tab and line feed, taken out before they count: never an answer of escapes. A NUL stays,
    // for the API to refuse.
    const piece = raw.replace(/[\\u0001-\\u0008\\u000b-\\u001f\\u007f]/g, '');
    const room = L.totalChars - total;
    if (piece.length > room) cut = true;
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
  };
  const done = () => {
    if (paragraph.length > 0) close();
    if (current.trim().length > 0) parts.push(current);
    // The line feeds between paragraphs count: the text, all of it, within the bound the API checks again.
    let left = L.totalChars;
    const kept = parts.filter((one) => one.trim().length > 0).map((one) => {
      const head = one.slice(0, Math.max(left, 0));
      left -= head.length;
      if (head.length < one.length) cut = true;
      return head;
    }).filter((one) => one.length > 0);
    if (kept.length > L.parts) cut = true;
    return { parts: kept.slice(0, L.parts), cut };
  };
  return { keep, close, done, full: () => total >= L.totalChars || parts.length >= L.parts };
}

function text(xml) {
  const { keep, close, done } = splitter();
  // No class runs past a tag's end or into the next one: the scan stays linear, whatever the document.
  for (const m of xml.matchAll(/<w:t(?:\\s[^<>]*)?>([^<]*)<\\/w:t>|<w:(tab|br|cr)\\b[^<>]*\\/>|<\\/w:p>/g)) {
    if (m[1] !== undefined) keep(decode(m[1]));
    else if (m[2] !== undefined) keep(m[2] === 'tab' ? '\\t' : ' ');
    else close();
  }
  return done();
}

/** Windows-1252 from 0x80 to 0x9F: what a compressed piece of a .doc holds there. */
const CP1252 = [0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f,
  0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178];

/**
 * A Word 97-2003 document's main text (MS-DOC): its Compound File opened by
 * cfb.cjs, the same reader the API checks it with; its FIB says where the
 * piece table lies in the table stream; each piece, in order from the first
 * character, is read in the document stream — Windows-1252 or UTF-16 — every
 * offset checked against its stream. A field's code is left out, its result
 * kept.
 */
function docText(b) {
  let streams;
  try {
    streams = require(cfbPath).wordDocumentOf(b);
  } catch {
    no();
  }
  // Every read below is in range or throws, and a throw answers unreadable: what is checked is what a read cannot say.
  const { word, table } = streams;
  const lw = 0x22 + 2 * word.readUInt16LE(0x20);
  const cslw = word.readUInt16LE(lw);
  const fcLcb = lw + 2 + 4 * cslw;
  // The main text's length is the fourth long, the piece table's place the 34th pair.
  if (cslw < 4 || word.readUInt16LE(fcLcb) < 34) no();
  const ccpText = word.readUInt32LE(lw + 2 + 12);
  const fcClx = word.readUInt32LE(fcLcb + 2 + 8 * 33), lcbClx = word.readUInt32LE(fcLcb + 2 + 8 * 33 + 4);
  const clx = table.subarray(fcClx, fcClx + lcbClx);
  let at = 0;
  while (clx[at] === 0x01) at += 3 + clx.readUInt16LE(at + 1);
  if (clx[at] !== 0x02) no();
  const lcb = clx.readUInt32LE(at + 1);
  // The piece table ends the CLX, and the CLX is what the FIB says, all of it in the table stream.
  if (at + 5 + lcb !== lcbClx) no();
  const plc = clx.subarray(at + 5);
  const n = (lcb - 4) / 12;
  if (n > L.pieces) no();

  const { keep, close, done, full } = splitter();
  // Each open field, in its code or its result: the text is what no field's code holds.
  const fields = [];
  let codes = 0;
  let run = '';
  const flush = () => {
    if (run.length > 0) keep(run);
    run = '';
  };
  let cp = 0;
  // The pieces' bytes, all of them, no more than the stream holds: no two pieces read the same bytes over and over.
  let spent = 0;
  let cut = false;
  pieces: for (let i = 0; i < n && cp < ccpText; i += 1) {
    // The text bound reached: the rest is not read.
    flush();
    if (full()) {
      cut = true;
      break;
    }
    const end = plc.readUInt32LE(4 * (i + 1));
    if (plc.readUInt32LE(4 * i) !== cp || end <= cp) no();
    const count = Math.min(end, ccpText) - cp;
    cp = end;
    const fc = plc.readUInt32LE(4 * (n + 1) + 8 * i + 2);
    const compressed = (fc & 0x40000000) !== 0;
    const from = compressed ? (fc & 0x3fffffff) / 2 : fc & 0x3fffffff;
    const length = compressed ? count : 2 * count;
    // In range, not clamped: a piece past its stream is refused, never read short.
    if (!Number.isInteger(from) || from + length > word.length) no();
    spent += length;
    if (spent > word.length) no();
    const bytes = word.subarray(from, from + length);
    for (let k = 0; k < count; k += 1) {
      let code = compressed ? bytes[k] : bytes.readUInt16LE(2 * k);
      if (compressed && code >= 0x80 && code <= 0x9f) code = CP1252[code - 0x80];
      if (code === 0x13) {
        if (fields.length >= 64) no();
        fields.push('code');
        codes += 1;
      } else if (code === 0x14) {
        if (fields[fields.length - 1] === 'code') {
          fields[fields.length - 1] = 'result';
          codes -= 1;
        }
      } else if (code === 0x15) {
        if (fields.pop() === 'code') codes -= 1;
      } else if (codes > 0) {
        // A field's code: not the document's text.
      } else if (code === 0x0d || code === 0x0c) {
        flush();
        close();
        // The text bound reached at a paragraph's end: what follows, even paragraphs with nothing in them, is not read.
        if (full()) {
          cut = true;
          break pieces;
        }
      } else {
        run += code === 0x07 ? '\\t' : code === 0x0b ? ' ' : String.fromCharCode(code);
        // A paragraph that never ends is kept a part at a time, and read no further than the text bound.
        if (run.length >= L.partChars) {
          flush();
          if (full()) {
            cut = true;
            break pieces;
          }
        }
      }
    }
  }
  if (!cut && cp < ccpText) no();
  flush();
  const text = done();
  return { parts: text.parts, cut: text.cut || cut };
}
`;

/** The Compound File reader the child loads by its path: the same file the API checks a .doc with, copied to dist by the build. */
const CFB = join(__dirname, '../domain/cfb.cjs');
/** The zip reader it loads the same way: the API's own, so both read the same parts. */
const ZIP = join(__dirname, '../../contract/infrastructure/zip-layout.cjs');
const RELATIONS = join(__dirname, 'office-relations.cjs');

/** Its answer, at most: the text bound and the JSON around it. */
const ANSWER_MAX_BYTES = 4 * OFFICE_ARCHIVE_LIMITS.totalChars + 1024 * 1024;

/** Each Word document or workbook opened in a bounded process of its own: the API never inflates one itself. */
@Injectable()
export class ProcessOfficeArchiveReader implements OfficeArchiveReader {
  constructor(private readonly limits: { [K in keyof typeof OFFICE_ARCHIVE_LIMITS]: number } = OFFICE_ARCHIVE_LIMITS) {}

  documentText(bytes: Buffer, stop?: AbortSignal): Promise<DocxText> {
    return this.textOf('docx', 'unreadableDocx', bytes, stop);
  }

  legacyDocumentText(bytes: Buffer, stop?: AbortSignal): Promise<DocText> {
    return this.textOf('doc', 'unreadableDoc', bytes, stop);
  }

  /** The child's parts, checked against the same bounds, then cleaned: its own shape, or `unreadable`. */
  private async textOf<F extends 'unreadableDocx' | 'unreadableDoc'>(mode: 'docx' | 'doc', unreadable: F, bytes: Buffer, stop?: AbortSignal): Promise<{ parts: string[]; truncated: boolean } | { failure: F }> {
    const answer = await this.run(mode, bytes, stop);
    if (answer && 'parts' in answer && Array.isArray(answer.parts) && answer.parts.every((one) => typeof one === 'string')) {
      const parts = answer.parts as string[];
      const within = parts.length <= this.limits.parts && parts.every((one) => one.length <= this.limits.partChars) && parts.reduce((sum, one) => sum + one.length, 0) <= this.limits.totalChars;
      const cleaned = within ? cleanedTexts(parts) : null;
      return cleaned ? { parts: cleaned, truncated: 'cut' in answer && answer.cut === true } : { failure: unreadable };
    }
    return { failure: unreadable };
  }

  async workbookChecked(bytes: Buffer, stop?: AbortSignal): Promise<boolean> {
    const answer = await this.run('xlsx', bytes, stop);
    return answer !== null && 'checked' in answer && answer.checked === true;
  }

  private async run(mode: 'docx' | 'doc' | 'xlsx', bytes: Buffer, stop?: AbortSignal): Promise<Record<string, unknown> | null> {
    const { maxMs, heapMb, memoryMb, ...limits } = this.limits;
    const out = await runBounded(OPENING, [mode, JSON.stringify(limits), CFB, ZIP, RELATIONS], bytes, { maxMs, heapMb, memoryMb, answerMaxBytes: ANSWER_MAX_BYTES }, stop);
    try {
      const answer = out === null ? null : (JSON.parse(out.toString('utf8')) as unknown);
      return typeof answer === 'object' && answer !== null ? (answer as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
}
