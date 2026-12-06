import { Unzip, UnzipInflate } from 'fflate';
import { SaxesParser, type SaxesTagPlain } from 'saxes';
import { CONTRACT_IMPORT_LIMITS } from '@chantia/shared';
import { ContractImportFileException } from '../domain/contract-import.exceptions';
import type { SheetReader } from '../domain/sheet-reader.port';

/**
 * The first sheet of an .xlsx, read as values — never evaluated, never kept.
 *
 * An .xlsx is a zip of XML parts, and a zip of a few hundred kilobytes can
 * inflate to gigabytes. So nothing here trusts what the file says about
 * itself:
 *
 *   - the zip's signature is checked, not the name nor the content type;
 *   - parts are inflated a few kilobytes of input at a time, and the bytes
 *     that come out are counted — past the budget, reading stops;
 *   - only three parts are ever inflated: the workbook and its links, to find
 *     the first sheet, then the shared strings and that sheet;
 *   - the XML is read as a stream of tags, a document type is refused (no
 *     entity is ever expanded), and the sheet stops at the first row, column
 *     or cell past the limits;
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

  /** Whether this many bytes, inflated, would be past the budget. */
  exceeds(bytes: number): boolean {
    return bytes > this.limits.inflatedBytes;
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
}

/** How long one read holds the process before letting the others run. */
export const READ_PACE: ReadPace = { now: Date.now, yieldAfterMs: 20 };

/**
 * One pass over the zip: the parts `pick` names are inflated into their sink,
 * every other part is skipped without being inflated.
 */
async function inflateParts(
  bytes: Uint8Array,
  budget: Budget,
  pick: (name: string) => Sink | null,
  pace: ReadPace,
): Promise<void> {
  const unzip = new Unzip((file) => {
    const sink = pick(file.name);
    if (!sink) {
      return;
    }
    // A size announced past the budget is not worth starting on.
    if (file.originalSize !== undefined && budget.exceeds(file.originalSize)) {
      budget.refuse('tooLarge');
    }
    const decoder = new TextDecoder('utf-8');
    file.ondata = (error, data, final) => {
      if (error) {
        throw budget.failure(error);
      }
      budget.spend(data.length);
      sink.write(decoder.decode(data, { stream: !final }));
      if (final) {
        sink.close();
      }
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  try {
    let held = pace.now();
    for (let offset = 0; offset < bytes.length; offset += SLICE) {
      const end = Math.min(offset + SLICE, bytes.length);
      unzip.push(bytes.subarray(offset, end), end === bytes.length);
      budget.checkTime();
      // The server's other requests run in between: a heavy file takes its
      // time, not everybody's — and the deadline is then a real one.
      if (pace.now() - held >= pace.yieldAfterMs) {
        await new Promise((resolve) => setImmediate(resolve));
        held = pace.now();
      }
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

/** The workbook's first sheet, as a path in the zip. */
async function firstSheetPath(bytes: Uint8Array, budget: Budget, pace: ReadPace): Promise<string> {
  let firstId: string | null = null;
  const targets = new Map<string, string>();
  await inflateParts(bytes, budget, (name) => {
    if (name === 'xl/workbook.xml') {
      return xmlSink(budget, {
        open: (tag) => {
          if (firstId === null && local(tag.name) === 'sheet') {
            const id = Object.entries(tag.attributes).find(([attribute]) => /(^|:)id$/.test(attribute));
            firstId = id ? String(id[1]) : null;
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
  const target = firstId === null ? undefined : targets.get(firstId);
  if (!target) {
    return refuse('unreadable');
  }
  // Relative to xl/, or absolute from the root of the package.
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

/** A shared string too long to be read: refused only if a cell read uses it. */
const TOO_LONG = Symbol('too long');

/** The first sheet's rows that hold anything, within the limits — or the file refused. */
export async function readFirstSheet(
  bytes: Uint8Array,
  limits: SheetLimits = SHEET_LIMITS,
  pace: ReadPace = READ_PACE,
): Promise<SheetRow[]> {
  if (bytes.length < 4 || ZIP_SIGNATURE.some((byte, index) => bytes[index] !== byte)) {
    return refuse('notXlsx');
  }
  const budget = new Budget(limits, pace.now);
  const sheetPath = await firstSheetPath(bytes, budget, pace);

  const shared: (string | typeof TOO_LONG)[] = [];
  const rows: SheetRow[] = [];
  /** Cells that point into the shared strings, resolved once both parts are read. */
  const pointers: { cells: (SheetCell | undefined)[]; column: number; index: number }[] = [];

  await inflateParts(bytes, budget, (name) => {
    if (name === 'xl/sharedStrings.xml') {
      return sharedStringsSink(shared, limits, budget);
    }
    if (name === sheetPath) {
      return sheetSink(rows, pointers, limits, budget);
    }
    return null;
  }, pace);

  for (const { cells, column, index } of pointers) {
    const text = shared[index];
    if (text === TOO_LONG) {
      return refuse('cellTooLong');
    }
    cells[column] = { text: text ?? '', kind: 'text' };
  }
  return rows.filter((row) => row.cells.some((cell) => cell !== undefined && (cell.text !== '' || cell.formulaWithoutValue)));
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
  pointers: { cells: (SheetCell | undefined)[]; column: number; index: number }[],
  limits: SheetLimits,
  budget: Budget,
): Sink {
  let row: SheetRow | null = null;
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
        budget.refuse('tooManyColumns');
      }
      return;
    }
    if (empty) {
      if (formula) {
        row.cells[column] = { text: '', kind: 'text', formulaWithoutValue: true };
      }
      return;
    }
    if (written.length > limits.cellChars) {
      budget.refuse('cellTooLong');
    }
    if (type === 's') {
      pointers.push({ cells: row.cells, column, index: Number(written) });
      row.cells[column] = { text: '', kind: 'text' };
      return;
    }
    const kind = type === 'b' ? 'bool' : type === 'e' ? 'error' : type === 'str' || type === 'inlineStr' ? 'text' : 'number';
    row.cells[column] = { text: written, kind };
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
        const reference = tag.attributes.r ? String(tag.attributes.r) : '';
        const column = reference ? columnOf(reference) : nextColumn;
        if (column === null) {
          budget.refuse('unreadable');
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
            budget.refuse('tooManyRows');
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
  read(bytes: Uint8Array): Promise<SheetRow[]> {
    return readFirstSheet(bytes);
  }
}
