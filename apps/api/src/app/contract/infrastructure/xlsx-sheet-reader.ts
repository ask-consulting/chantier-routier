import { crc32 } from 'node:zlib';
import { Inflate } from 'fflate';
import { SaxesParser, type SaxesTagPlain } from 'saxes';
import { CONTRACT_IMPORT_LIMITS } from '@chantia/shared';
import { ContractImportFileException } from '../domain/contract-import.exceptions';
import { cleanImportedText } from '../../shared/validation/clean-imported-text';
import type { SheetReader } from '../domain/sheet-reader.port';
import { zipIndex } from './zip-index';

/**
 * The sheets of an .xlsx, read as values — never evaluated, never kept.
 *
 * An .xlsx is a zip of XML parts, and a zip of a few hundred kilobytes can
 * inflate to gigabytes. So nothing here trusts what the file says about
 * itself:
 *
 *   - the zip is read by its central index alone, once the file is laid out
 *     exactly as the index says (`zipIndex`): a part it does not list is
 *     never read — not the name nor the content type;
 *   - parts are inflated a few kilobytes of input at a time, and the bytes
 *     that come out are counted — past the budget, reading stops;
 *   - only the parts needed are ever inflated: the workbook and its links, to
 *     list the sheets, then the shared strings and the sheets asked for;
 *   - the XML is read as a stream of tags, a document type is refused (no
 *     entity is ever expanded), and a sheet stops at the first row, column
 *     or cell past the limits — that sheet only: an annex too large is said
 *     so, and only refuses the file if it is the one imported;
 *   - a formula is never evaluated: its cached value is read, and a formula
 *     without one is said so on its cell;
 *   - and the whole reading has a deadline.
 */

export interface SheetCell {
  /** The value as written in the file: a number as Excel stores it (`1234.5`), text as typed. */
  text: string;
  kind: 'number' | 'text' | 'bool' | 'error';
  /** A formula whose result the file does not carry: it is never computed here. */
  formulaWithoutValue?: boolean;
}

export interface SheetRow {
  /** As the sheet numbers it, from 1. */
  row: number;
  /** By column, A = 0. */
  cells: (SheetCell | undefined)[];
}

export interface SheetLimits {
  /** Sheets the workbook may list. */
  sheets: number;
  /** Rows of one sheet. */
  rows: number;
  columns: number;
  cellChars: number;
  /** Bytes inflated, every part together. */
  inflatedBytes: number;
  /** Strings the shared table may hold. */
  sharedStrings: number;
  deadlineMs: number;
}

export const SHEET_LIMITS: SheetLimits = {
  sheets: CONTRACT_IMPORT_LIMITS.sheets,
  rows: CONTRACT_IMPORT_LIMITS.rows,
  columns: CONTRACT_IMPORT_LIMITS.columns,
  cellChars: CONTRACT_IMPORT_LIMITS.cellChars,
  inflatedBytes: 24 * 1024 * 1024,
  sharedStrings: 100_000,
  deadlineMs: 2_000,
};

/** Input fed to the inflater at a time: a deflated byte inflates to at most ~1 KB, so one push is at most ~512 KB parsed. */
const SLICE = 512;
const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04];

type Problem = ConstructorParameters<typeof ContractImportFileException>[0];

const refuse = (problem: Problem): never => {
  throw new ContractImportFileException(problem);
};

/**
 * Reading state shared by the passes: what has been inflated, until when —
 * and the first reason to stop. The zip and XML readers catch what their
 * callbacks throw and report it their own way: the first reason is kept here,
 * so that it is the one said, whichever way it comes back.
 */
class Budget {
  private spent = 0;
  private readonly until: number;
  private first: ContractImportFileException | null = null;

  /** `now` is the read's clock — the machine's, but a test's own when it gives one. */
  constructor(
    private readonly limits: SheetLimits,
    private readonly now: () => number,
  ) {
    this.until = now() + limits.deadlineMs;
  }

  refuse(problem: Problem): never {
    this.first ??= new ContractImportFileException(problem);
    throw this.first;
  }

  /** What went wrong, said once: the first reason, or the file being unreadable. */
  failure(error?: unknown): ContractImportFileException {
    this.first ??= error instanceof ContractImportFileException ? error : new ContractImportFileException('unreadable');
    return this.first;
  }

  spend(bytes: number): void {
    this.spent += bytes;
    if (this.spent > this.limits.inflatedBytes) {
      this.refuse('tooLarge');
    }
    this.checkTime();
  }

  checkTime(): void {
    if (this.now() > this.until) {
      this.refuse('tooSlow');
    }
  }
}

/** Something that takes a part's inflated text, a chunk at a time. */
interface Sink {
  write(text: string): void;
  close(): void;
}

/**
 * When a read lets the server's other work run: after `yieldAfterMs` on
 * `now`'s clock. A test gives its own clock, so that the turns it counts do
 * not depend on how fast the machine is.
 */
export interface ReadPace {
  now: () => number;
  yieldAfterMs: number;
  /**
   * What a sheet's read did, for a test that bounds it by a count, never by a
   * clock: one step for each cell met, one for each column a row grows by.
   */
  work?: { steps: number };
}

/** How long one read holds the process before letting the others run. */
export const READ_PACE: ReadPace = { now: Date.now, yieldAfterMs: 20 };

/**
 * The parts `pick` names, inflated into their sink: found by the zip's central
 * index alone (`zipIndex`), never by scanning the file — a part the index does
 * not list is never read. Every other part is skipped without being inflated.
 * Each comes out with the length and the CRC its index says.
 */
async function inflateParts(
  bytes: Uint8Array,
  budget: Budget,
  pick: (name: string) => Sink | null,
  pace: ReadPace,
): Promise<void> {
  try {
    const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const parts = [...zipIndex(file).values()].sort((a, b) => a.local - b.local);
    let held = pace.now();
    for (const part of parts) {
      const sink = pick(part.name);
      if (!sink) {
        continue;
      }
      if (part.method !== 0 && part.method !== 8) {
        budget.refuse('unreadable');
      }
      const decoder = new TextDecoder('utf-8');
      let out = 0;
      let crc = 0;
      const take = (data: Uint8Array, final: boolean) => {
        out += data.length;
        budget.spend(data.length);
        crc = crc32(data, crc);
        sink.write(decoder.decode(data, { stream: !final }));
      };
      const inflate = part.method === 8 ? new Inflate((data, final) => take(data, final)) : null;
      const data = file.subarray(part.data, part.data + part.compressedSize);
      for (let offset = 0; offset < data.length || offset === 0; offset += SLICE) {
        const end = Math.min(offset + SLICE, data.length);
        const slice = data.subarray(offset, end);
        if (inflate) {
          inflate.push(slice, end === data.length);
        } else {
          take(slice, end === data.length);
        }
        budget.checkTime();
        // The server's other requests run in between: a heavy file takes its
        // time, not everybody's — and the deadline is then a real one.
        if (pace.now() - held >= pace.yieldAfterMs) {
          await new Promise((resolve) => setImmediate(resolve));
          held = pace.now();
        }
        if (end === data.length) {
          break;
        }
      }
      if (out !== part.size || crc !== part.crc) {
        budget.refuse('unreadable');
      }
      sink.close();
    }
  } catch (error) {
    // A broken zip, an unknown compression, malformed XML — or a limit, said first.
    throw budget.failure(error);
  }
}

/** The local name of a tag, whatever prefix the writer gave it (`x:row` is `row`). */
const local = (name: string): string => name.slice(name.indexOf(':') + 1);

/** A streaming XML reader that refuses any document type: no entity is ever declared, so none expands. */
function xmlSink(budget: Budget, handlers: {
  open: (tag: SaxesTagPlain) => void;
  close?: (name: string) => void;
  text?: (text: string) => void;
}): Sink {
  const parser = new SaxesParser();
  parser.on('doctype', () => budget.refuse('unreadable'));
  parser.on('error', (error) => {
    throw budget.failure(error);
  });
  parser.on('opentag', (tag) => handlers.open(tag));
  if (handlers.close) {
    const close = handlers.close;
    parser.on('closetag', (tag) => close(local(tag.name)));
  }
  if (handlers.text) {
    const text = handlers.text;
    parser.on('text', text);
    parser.on('cdata', text);
  }
  return { write: (chunk) => void parser.write(chunk), close: () => void parser.close() };
}

/** A sheet's name as shown: cleaned as any imported text, and cut — the file says how long it is, not the reader. */
export const SHEET_NAME_MAX = 100;

function sheetName(raw: string): string {
  const clean = cleanImportedText(raw.slice(0, SHEET_NAME_MAX * 4)).text;
  return [...clean].slice(0, SHEET_NAME_MAX).join('');
}

/** A sheet of the workbook, as listed: its name, and its part in the zip (null when its link is missing). */
interface ListedSheet {
  index: number;
  name: string;
  path: string | null;
}

/** A target relative to xl/, or absolute from the root of the package, as a path in the zip. */
function partPath(target: string): string {
  const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..') {
      parts.pop();
    } else if (part !== '.' && part !== '') {
      parts.push(part);
    }
  }
  return parts.join('/');
}

/** The workbook's sheets, in its order — past `limits.sheets`, the file refused. */
async function listSheets(bytes: Uint8Array, budget: Budget, limits: SheetLimits, pace: ReadPace): Promise<ListedSheet[]> {
  const listed: { name: string; id: string | null }[] = [];
  const targets = new Map<string, string>();
  await inflateParts(bytes, budget, (name) => {
    if (name === 'xl/workbook.xml') {
      return xmlSink(budget, {
        open: (tag) => {
          if (local(tag.name) === 'sheet') {
            if (listed.length >= limits.sheets) {
              budget.refuse('tooManySheets');
            }
            const id = Object.entries(tag.attributes).find(([attribute]) => /(^|:)id$/.test(attribute));
            listed.push({ name: sheetName(String(tag.attributes.name ?? '')), id: id ? String(id[1]) : null });
          }
        },
      });
    }
    if (name === 'xl/_rels/workbook.xml.rels') {
      return xmlSink(budget, {
        open: (tag) => {
          if (local(tag.name) === 'Relationship' && tag.attributes.Id && tag.attributes.Target) {
            targets.set(String(tag.attributes.Id), String(tag.attributes.Target));
          }
        },
      });
    }
    return null;
  }, pace);
  if (listed.length === 0) {
    return refuse('unreadable');
  }
  return listed.map(({ name, id }, index) => {
    const target = id === null ? undefined : targets.get(id);
    return { index, name, path: target ? partPath(target) : null };
  });
}

/** Column letters to an index: A = 0, T = 19, AA = 26. */
/**
 * A cell reference's column, from 0 — `C7` is 2 — or null when it is not one:
 * one to three letters then a row, as a spreadsheet writes them (XFD is the
 * last column there is).
 */
function columnOf(reference: string): number | null {
  const letters = /^\$?([A-Za-z]{1,3})\$?[0-9]+$/.exec(reference)?.[1];
  if (!letters) {
    return null;
  }
  let index = 0;
  for (const letter of letters.toUpperCase()) {
    index = index * 26 + (letter.charCodeAt(0) - 64);
  }
  return index - 1;
}

/** A cell that points into the shared strings. */
interface Pointer {
  cells: (SheetCell | undefined)[];
  column: number;
  index: number;
}

/** A shared string too long to be read: refused only if a cell read uses it. */
const TOO_LONG = Symbol('too long');

/** A sheet of the workbook: its rows when it was asked for, or why it could not be read. */
export interface WorkbookSheet {
  index: number;
  name: string;
  /** The rows that hold anything; null when the sheet was not asked for, or could not be read. */
  rows: SheetRow[] | null;
  /** The limit it went past, or `unreadable`: said only if it is the one imported. */
  problem: Problem | null;
}

/** A limit one sheet went past: that sheet stops being read, the others go on. */
class SheetRefused extends Error {
  constructor(readonly problem: Problem) {
    super(problem);
  }
}

/**
 * Every sheet of the workbook listed, and those `wanted` read — each within
 * the limits on its own, the inflated bytes and the deadline for all of them.
 * A sheet past a limit is said so on it, and the file is not refused for it.
 */
export async function readWorkbook(
  bytes: Uint8Array,
  wanted: (sheet: { index: number; name: string }) => boolean,
  limits: SheetLimits = SHEET_LIMITS,
  pace: ReadPace = READ_PACE,
): Promise<WorkbookSheet[]> {
  if (bytes.length < 4 || ZIP_SIGNATURE.some((byte, index) => bytes[index] !== byte)) {
    return refuse('notXlsx');
  }
  const budget = new Budget(limits, pace.now);
  const listed = await listSheets(bytes, budget, limits, pace);
  const sheets: WorkbookSheet[] = listed.map(({ index, name }) => ({ index, name, rows: null, problem: null }));

  const shared: (string | typeof TOO_LONG)[] = [];
  /** Per sheet read: its rows, and its cells that point into the shared strings, resolved once both parts are read. */
  const reads = new Map<string, { sheet: WorkbookSheet; rows: SheetRow[]; pointers: Pointer[] }>();
  for (const entry of listed) {
    if (!wanted(entry)) {
      continue;
    }
    if (entry.path === null) {
      sheets[entry.index]!.problem = 'unreadable';
    } else if (!reads.has(entry.path)) {
      reads.set(entry.path, { sheet: sheets[entry.index]!, rows: [], pointers: [] });
    }
  }

  await inflateParts(bytes, budget, (name) => {
    if (name === 'xl/sharedStrings.xml') {
      return sharedStringsSink(shared, limits, budget);
    }
    const read = reads.get(name);
    return read ? refusable(read.sheet, sheetSink(read.rows, read.pointers, limits, budget, (problem) => {
      throw new SheetRefused(problem);
    }, pace.work)) : null;
  }, pace);

  for (const { sheet, rows, pointers } of reads.values()) {
    if (sheet.problem) {
      continue;
    }
    if (pointers.some(({ index }) => shared[index] === TOO_LONG)) {
      sheet.problem = 'cellTooLong';
      continue;
    }
    for (const { cells, column, index } of pointers) {
      cells[column] = { text: (shared[index] as string | undefined) ?? '', kind: 'text' };
    }
    sheet.rows = rows.filter((row) => row.cells.some((cell) => cell !== undefined && (cell.text !== '' || cell.formulaWithoutValue)));
  }
  return sheets;
}

/** A sheet's sink that, past one of its limits, says so on the sheet and reads no more of it. */
function refusable(sheet: WorkbookSheet, sink: Sink): Sink {
  const guard = (work: () => void): void => {
    if (sheet.problem) {
      return;
    }
    try {
      work();
    } catch (error) {
      if (!(error instanceof SheetRefused)) {
        throw error;
      }
      sheet.problem = error.problem;
    }
  };
  return { write: (text) => guard(() => sink.write(text)), close: () => guard(() => sink.close()) };
}

/** The first sheet's rows that hold anything, within the limits — or the file refused. */
export async function readFirstSheet(
  bytes: Uint8Array,
  limits: SheetLimits = SHEET_LIMITS,
  pace: ReadPace = READ_PACE,
): Promise<SheetRow[]> {
  const [first] = await readWorkbook(bytes, ({ index }) => index === 0, limits, pace);
  if (first!.problem) {
    return refuse(first!.problem);
  }
  return first!.rows!;
}

/** `<si>` by `<si>`: the text of its `<t>`, rich runs put together, phonetic hints left out. */
function sharedStringsSink(shared: (string | typeof TOO_LONG)[], limits: SheetLimits, budget: Budget): Sink {
  let current: string | null = null;
  let inText = false;
  let inPhonetic = false;
  return xmlSink(budget, {
    open: (tag) => {
      const name = local(tag.name);
      if (name === 'si') {
        current = '';
      } else if (name === 'rPh') {
        inPhonetic = true;
      } else if (name === 't' && !inPhonetic) {
        inText = true;
      }
    },
    text: (text) => {
      if (inText && current !== null) {
        // Kept only up to the limit: the rest would be refused anyway.
        current = current.length > limits.cellChars ? current : current + text;
      }
    },
    close: (name) => {
      if (name === 't') {
        inText = false;
      } else if (name === 'rPh') {
        inPhonetic = false;
      } else if (name === 'si' && current !== null) {
        if (shared.length >= limits.sharedStrings) {
          budget.refuse('tooLarge');
        }
        shared.push(current.length > limits.cellChars ? TOO_LONG : current);
        current = null;
      }
    },
  });
}

/** The sheet, cell by cell; it stops at the first row, column or cell past the limits. */
function sheetSink(
  rows: SheetRow[],
  pointers: Pointer[],
  limits: SheetLimits,
  budget: Budget,
  stop: (problem: Problem) => never,
  work: { steps: number } = { steps: 0 },
): Sink {
  let row: SheetRow | null = null;
  /** A cell kept in its row: the row's width, as counted. */
  const put = (cells: SheetRow['cells'], column: number, value: SheetCell): void => {
    work.steps += Math.max(0, column + 1 - cells.length);
    cells[column] = value;
  };
  let nextRow = 1;
  let nextColumn = 0;
  let cell: {
    column: number;
    /** Past the columns read: refused if it holds anything, ignored if empty. */
    outside: boolean;
    type: string;
    value: string | null;
    inline: string | null;
    formula: boolean;
  } | null = null;
  let reading: 'v' | 't' | null = null;
  let counted = 0;

  const finishCell = (): void => {
    if (!row || !cell) {
      return;
    }
    const { column, outside, type, value, inline, formula } = cell;
    const written = type === 'inlineStr' ? inline : value;
    const empty = written === null || written === '';
    // Nothing is written past the columns read: `cells` stays short and dense.
    if (outside) {
      if (!empty || formula) {
        stop('tooManyColumns');
      }
      return;
    }
    if (empty) {
      if (formula) {
        put(row.cells, column, { text: '', kind: 'text', formulaWithoutValue: true });
      }
      return;
    }
    if (written.length > limits.cellChars) {
      stop('cellTooLong');
    }
    if (type === 's') {
      pointers.push({ cells: row.cells, column, index: Number(written) });
      put(row.cells, column, { text: '', kind: 'text' });
      return;
    }
    const kind = type === 'b' ? 'bool' : type === 'e' ? 'error' : type === 'str' || type === 'inlineStr' ? 'text' : 'number';
    put(row.cells, column, { text: written, kind });
  };

  return xmlSink(budget, {
    open: (tag) => {
      const name = local(tag.name);
      if (name === 'row') {
        const number = Number(tag.attributes.r);
        row = { row: Number.isInteger(number) && number > 0 ? number : nextRow, cells: [] };
        nextRow = row.row + 1;
        nextColumn = 0;
      } else if (name === 'c' && row) {
        work.steps += 1;
        const reference = tag.attributes.r ? String(tag.attributes.r) : '';
        const column = reference ? columnOf(reference) : nextColumn;
        if (column === null) {
          stop('unreadable');
        }
        nextColumn = column! + 1;
        cell = {
          column: column!,
          outside: column! >= limits.columns,
          type: String(tag.attributes.t ?? 'n'),
          value: null,
          inline: null,
          formula: false,
        };
      } else if (cell && name === 'v') {
        reading = 'v';
        cell.value = '';
      } else if (cell && name === 't') {
        reading = 't';
        cell.inline ??= '';
      } else if (cell && name === 'f') {
        cell.formula = true;
      }
    },
    text: (text) => {
      if (!cell || !reading) {
        return;
      }
      // Kept only past the limit by one character: enough to refuse it.
      if (reading === 'v' && (cell.value ?? '').length <= limits.cellChars) {
        cell.value = (cell.value ?? '') + text;
      } else if (reading === 't' && (cell.inline ?? '').length <= limits.cellChars) {
        cell.inline = (cell.inline ?? '') + text;
      }
    },
    close: (name) => {
      if (name === 'v' || name === 't') {
        reading = null;
      } else if (name === 'c') {
        finishCell();
        cell = null;
      } else if (name === 'row' && row) {
        if (row.cells.some((value) => value !== undefined)) {
          counted += 1;
          if (counted > limits.rows) {
            stop('tooManyRows');
          }
          rows.push(row);
        }
        row = null;
      }
    },
  });
}

/** The reader the import is given: nothing kept, nothing logged — the bytes are dropped once read. */
export class XlsxSheetReader implements SheetReader {
  read(bytes: Uint8Array, wanted: (sheet: { index: number; name: string }) => boolean): Promise<WorkbookSheet[]> {
    return readWorkbook(bytes, wanted);
  }
}
