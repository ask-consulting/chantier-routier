import multipart from '@fastify/multipart';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { Reflector } from '@nestjs/core';
import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { baseGrant, MAX_FILE_BYTES, Permission, UserRole, type IAccessGrant } from '@chantia/shared';
import { PERMISSIONS_KEY } from '@shared/auth/require-permissions.decorator';
import {
  ImportContractItemsCommand,
  ImportContractItemsHandler,
  PreviewContractImportHandler,
  PreviewContractImportQuery,
} from '../application/contract-import.handlers';
import { ContractImportFileException, ContractImportRejectedException } from '../domain/contract-import.exceptions';
import type { WorksiteContractPort } from '../domain/worksite-contract.port';
import type { ContractPort } from '../domain/contract.port';
import type { ImportRow } from '../domain/contract-import';
import type { SheetReader } from '../domain/sheet-reader.port';
import { ContractImportController, receiveXlsx } from './contract-import.controller';
import { ContractImportGate, IMPORT_RATE } from '../application/contract-import.gate';

/**
 * The sheet as bytes, for a reader double: the real reader is the
 * infrastructure's, tested on its own files.
 */
const xlsx = (values: (string | number)[][]): Uint8Array =>
  new TextEncoder().encode(
    JSON.stringify(
      values.map((cells, index): ImportRow => ({
        row: index + 1,
        cells: cells.map((value) => ({ text: String(value), kind: typeof value === 'number' ? 'number' : 'text' })),
      })),
    ),
  );
const reader: SheetReader = {
  read: async (bytes) => [{ index: 0, name: 'Bordereau', rows: JSON.parse(new TextDecoder().decode(bytes)) as ImportRow[], problem: null }],
};

/** A multipart body by hand: the parts given, in order. */
function multipartBody(parts: ({ field: string; value: string } | { file: string; bytes: Uint8Array })[]) {
  const boundary = '----chantia-test';
  const chunks: Buffer[] = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`));
    if ('field' in part) {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${part.field}"\r\n\r\n${part.value}\r\n`));
    } else {
      chunks.push(
        Buffer.from(
          `Content-Disposition: form-data; name="file"; filename="${part.file}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
        ),
        Buffer.from(part.bytes),
        Buffer.from('\r\n'),
      );
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

/**
 * The receiving end on a real Fastify, registered as `main.ts` registers it —
 * the files module's wider limits included — so that the import's own limits
 * are seen to hold over them.
 */
describe('receiveXlsx, on a real multipart request', () => {
  const app = Fastify();

  beforeAll(async () => {
    await app.register(multipart, {
      limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 1, fieldSize: 1024, parts: 2 },
    });
    app.post('/import', async (request, reply) => {
      try {
        const bytes = await receiveXlsx(request as never);
        return reply.send({ bytes: bytes.length });
      } catch (error) {
        if (error instanceof ContractImportFileException) {
          return reply.status(400).send({ problem: error.problem });
        }
        throw error;
      }
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  const send = (parts: Parameters<typeof multipartBody>[0]) =>
    app.inject({ method: 'POST', url: '/import', ...multipartBody(parts) }).then((response) => response.json());

  it('takes one .xlsx, whole', async () => {
    const bytes = xlsx([['N°']]);
    expect(await send([{ file: 'bordereau.XLSX', bytes }])).toEqual({ bytes: bytes.length });
  });

  it('refuses past 2 MB, though the files module would take 10', async () => {
    expect(await send([{ file: 'gros.xlsx', bytes: new Uint8Array(2 * 1024 * 1024 + 1) }])).toEqual({
      problem: 'fileTooLarge',
    });
  });

  it('refuses another name, whatever its content', async () => {
    expect(await send([{ file: 'bordereau.csv', bytes: xlsx([['N°']]) }])).toEqual({ problem: 'notXlsx' });
    expect(await send([{ file: 'bordereau.xlsx.exe', bytes: xlsx([['N°']]) }])).toEqual({ problem: 'notXlsx' });
  });

  it('refuses a field sent along, and a request without a file', async () => {
    expect(await send([{ field: 'kind', value: 'x' }, { file: 'b.xlsx', bytes: xlsx([['N°']]) }])).toEqual({
      problem: 'noFile',
    });
    expect(await send([])).toEqual({ problem: 'noFile' });
  });
});

const HEADER = ['N°', 'Désignation', 'Unité', 'Quantité', 'P.U.'];

describe('ContractImportController', () => {
  /** The market sheet: 19 % VAT, its amount typed 1 000 000 millimes. */
  const market = {
    facts: vi.fn(async (..._args: unknown[]) => ({ vatPermille: 190 })),
    amounts: vi.fn(async (..._args: unknown[]) => ({ amountExclTax: 1_000_000 })),
  };
  const port = {
    itemNumbers: vi.fn(async (..._args: unknown[]) => new Set(['9'])),
    sectionLabels: vi.fn(async (..._args: unknown[]) => new Map<string, string>()),
    createItems: vi.fn(async (_org: string, _ws: string, lines: readonly unknown[]) => ({ created: lines.length, sections: 0 })),
  };
  const handlers = new Map<unknown, { execute: (message: never) => Promise<unknown> }>([
    [PreviewContractImportQuery, new PreviewContractImportHandler(port as unknown as ContractPort, reader, new ContractImportGate(), market as unknown as WorksiteContractPort)],
    [ImportContractItemsCommand, new ImportContractItemsHandler(port as unknown as ContractPort, reader, new ContractImportGate())],
  ]);
  const bus = { execute: (message: object) => handlers.get(message.constructor)!.execute(message as never) };
  const controller = new ContractImportController(
    bus as unknown as CommandBus,
    bus as unknown as QueryBus,
    new ContractImportGate(),
  );
  const request = (bytes: Uint8Array) => ({
    file: async () => ({ filename: 'b.xlsx', toBuffer: async () => Buffer.from(bytes) }),
  });
  const manager: IAccessGrant = baseGrant(UserRole.SITE_MANAGER, 'all');
  const blind: IAccessGrant = {
    accesses: [{ permissions: [Permission.CONTRACT_READ, Permission.CONTRACT_MANAGE], allWorksites: true, worksiteIds: [] }],
  };

  it('previews the lines, prices included for whoever sees them', async () => {
    const preview = await controller.preview('u-1', 'org-1', manager, 'ws-1', {}, request(xlsx([HEADER, ['1', 'Grave', 'm3', 10, 42]])) as never);
    expect(preview.lines).toEqual([{ row: 2, number: '1', label: 'Grave', unit: 'm3', contractQuantity: 10, unitPrice: 42000, sectionKey: null }]);
  });

  it('skips the lines at 0 in the preview and the import alike, unless both are asked to keep them', async () => {
    const file = () => request(xlsx([HEADER, ['1', 'Grave', 'm3', 10, 42], ['2', 'Autre lot', 'm3', 0, 42]])) as never;
    expect(await controller.preview('u-zero', 'org-1', manager, 'ws-1', {}, file())).toMatchObject({ zeroQuantityRows: 1, lines: [{ number: '1' }] });
    port.createItems.mockClear();
    await controller.import('u-zero', 'org-1', manager, 'ws-1', {}, file());
    expect((port.createItems.mock.calls[0]![2] as { number: string }[]).map(({ number }) => number)).toEqual(['1']);
    port.createItems.mockClear();
    await controller.import('u-zero', 'org-1', manager, 'ws-1', { includeZeroRows: true }, file());
    expect(port.createItems.mock.calls[0]![2]).toEqual([
      expect.objectContaining({ number: '1', contractQuantity: 10 }),
      expect.objectContaining({ number: '2', contractQuantity: 0, zeroQuantity: true }),
    ]);
  });

  it('warns of the worksite’s chapter under another label, giving its label as text — and no amount in any warning', async () => {
    port.sectionLabels.mockResolvedValueOnce(new Map([['A', 'Chaussées']]));
    const preview = await controller.preview(
      'u-warn',
      'org-1',
      blind,
      'ws-1',
      {},
      request(xlsx([[...HEADER, 'Chapitre'], ['A', 'Terrassements'], ['1', 'Grave', 'palette', 10, 42], ['2', 'Enrobé', 't', 5, 42]])) as never,
    );
    expect(preview.warnings).toEqual([
      { row: 2, code: 'contractImport.warnings.sectionLabelDiffers', params: { label: 'Chaussées' } },
      { row: 3, code: 'contractImport.warnings.unknownUnit' },
    ]);
  });

  /** A made-up schedule with an amount column and its grand totals, the TTC printed 10 millimes off. */
  const TOTALS = [
    [...HEADER, 'Montant'],
    ['A.1', 'Déblais', 'm3', 100, 12.5, 1250],
    ['A.2', 'Grave', 'm3', 40, 30.125, 1205],
    ['', 'Total HT', '', '', '', 2455],
    ['', 'TVA 19 %', '', '', '', 466.45],
    ['', 'Total TTC', '', '', '', 2921.46],
  ];
  const AMOUNTS = /2455|2921|466|1000000|1250|1205|12500|30125/;

  it('previews the totals, printed and worked out, and their gaps, for whoever sees the worksite’s prices', async () => {
    const preview = await controller.preview('u-sum', 'org-1', manager, 'ws-1', {}, request(xlsx(TOTALS)) as never);
    expect(preview.printedTotals).toEqual({ exclTax: 2_455_000, vat: 466_450, inclTax: 2_921_460 });
    expect(preview.totals).toEqual({ exclTax: 2_455_000, vat: 466_450, inclTax: 2_921_450 });
    expect(preview.warnings!.map(({ code, params }) => [code, params?.total])).toEqual([
      ['contractImport.warnings.totalMismatch', 'exclTax'],
      ['contractImport.warnings.totalMismatch', 'inclTax'],
    ]);
  });

  it('tells no amount without budget:read — no total, no gap, not the market sheet’s — on the preview and the import alike', async () => {
    market.facts.mockClear();
    market.amounts.mockClear();
    const preview = await controller.preview('u-blind', 'org-1', blind, 'ws-1', {}, request(xlsx(TOTALS)) as never);
    expect(preview).not.toHaveProperty('printedTotals');
    expect(preview).not.toHaveProperty('totals');
    expect(preview.warnings).toEqual([]);
    expect(JSON.stringify(preview)).not.toMatch(AMOUNTS);
    // The market sheet's amount is not even read.
    expect(market.facts).not.toHaveBeenCalled();
    expect(market.amounts).not.toHaveBeenCalled();

    const imported = await controller.import('u-blind', 'org-1', blind, 'ws-1', {}, request(xlsx(TOTALS)) as never);
    expect(imported).toEqual({ created: 2, sections: 0 });
    // Refused, the import says its problems — never an amount either.
    const refused = await controller
      .import('u-blind', 'org-1', blind, 'ws-1', {}, request(xlsx([...TOTALS, ['9', 'Déjà là', 'm3', 1, 1, 1]])) as never)
      .catch((error: unknown) => error);
    expect(JSON.stringify(refused)).toContain('numberTaken');
    expect(JSON.stringify(refused)).not.toMatch(AMOUNTS);
    expect(market.amounts).not.toHaveBeenCalled();
  });

  it('previews no price — not even the file’s — for whoever does not see the worksite’s', async () => {
    const preview = await controller.preview('u-1', 'org-1', blind, 'ws-1', {}, request(xlsx([HEADER, ['1', 'Grave', 'm3', 10, 42]])) as never);
    expect(preview.lines[0]).not.toHaveProperty('unitPrice');
    expect(preview.pricesIgnored).toBe(true);
  });

  it('reads the sheet and the quantity column the query names, and refuses those the file does not have', async () => {
    const lots = [['N°', 'Désignation', 'U', 'Quantité', 'Lot 2'], ['1', 'Grave', 'm3', 10, 4]];
    const asked = await controller.preview('u-1', 'org-1', manager, 'ws-1', { quantityColumn: 3 }, request(xlsx(lots)) as never);
    expect(asked).toMatchObject({ sheet: 0, quantityColumn: 3, sheets: [{ index: 0, name: 'Bordereau', itemRows: 1 }] });
    expect(asked.lines[0]?.contractQuantity).toBe(10);
    await expect(controller.preview('u-1', 'org-1', manager, 'ws-1', { sheet: 1 }, request(xlsx(lots)) as never)).rejects.toMatchObject({
      fieldErrors: [expect.objectContaining({ field: 'sheet', code: 'contractImport.errors.sheetUnknown' })],
    });
    await expect(controller.import('u-1', 'org-1', manager, 'ws-1', { quantityColumn: 0 }, request(xlsx(lots)) as never)).rejects.toMatchObject({
      fieldErrors: [expect.objectContaining({ field: 'quantityColumn', code: 'contractImport.errors.columnUnknown' })],
    });
  });

  it('imports nothing when a single line is in error, and says it on its row', async () => {
    port.createItems.mockClear();
    const refused = controller.import(
      'u-1',
      'org-1',
      manager,
      'ws-1',
      {},
      request(xlsx([HEADER, ['1', 'Grave', 'm3', 10], ['9', 'Déjà là', 'm3', 1]])) as never,
    );
    await expect(refused).rejects.toBeInstanceOf(ContractImportRejectedException);
    await expect(refused).rejects.toMatchObject({
      fieldErrors: [expect.objectContaining({ field: '3.number', code: 'contractImport.errors.numberTaken' })],
    });
    expect(port.createItems).not.toHaveBeenCalled();
  });

  it('imports every line otherwise, prices left out without the right', async () => {
    const result = await controller.import('u-1', 'org-1', blind, 'ws-1', {}, request(xlsx([HEADER, ['1', 'Grave', 'm3', 10, 42]])) as never);
    expect(result).toEqual({ created: 1, sections: 0 });
    expect(port.createItems).toHaveBeenLastCalledWith('org-1', 'ws-1', [
      { row: 2, number: '1', label: 'Grave', unit: 'm3', contractQuantity: 10, sectionKey: null },
    ], []);
  });

  it('answers 429 to a second file while one is being read, and to an eleventh read in a minute', async () => {
    let release!: () => void;
    const slow: SheetReader = {
      read: (bytes) => new Promise((resolve) => (release = () => resolve(reader.read(bytes, () => true) as never))),
    };
    const slowHandler = new PreviewContractImportHandler(port as unknown as ContractPort, slow, new ContractImportGate(), market as unknown as WorksiteContractPort);
    const slowBus = { execute: (message: object) => slowHandler.execute(message as never) };
    const gated = new ContractImportController(bus as unknown as CommandBus, slowBus as unknown as QueryBus, new ContractImportGate());
    const file = () => request(xlsx([HEADER, ['1', 'Grave', 'm3', 10]])) as never;

    const first = gated.preview('u-1', 'org-1', manager, 'ws-1', {}, file());
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    await expect(gated.preview('u-2', 'org-1', manager, 'ws-1', {}, file())).rejects.toMatchObject({ status: 429 });
    release();
    await expect(first).resolves.toMatchObject({ lines: [expect.objectContaining({ number: '1' })] });

    const limited = new ContractImportController(bus as unknown as CommandBus, bus as unknown as QueryBus, new ContractImportGate());
    for (let i = 0; i < 10; i += 1) {
      await limited.preview('u-3', 'org-1', manager, 'ws-1', {}, file());
    }
    await expect(limited.import('u-3', 'org-1', manager, 'ws-1', {}, file())).rejects.toMatchObject({ status: 429 });
  });

  it('counts no request turned away while another file is read: retrying does not use up the minute', async () => {
    const gate = new ContractImportGate();
    let release!: () => void;
    const slow: SheetReader = {
      read: (bytes) => new Promise((resolve) => (release = () => resolve(reader.read(bytes, () => true) as never))),
    };
    const slowHandler = new PreviewContractImportHandler(port as unknown as ContractPort, slow, gate, market as unknown as WorksiteContractPort);
    const slowBus = { execute: (message: object) => slowHandler.execute(message as never) };
    const gated = new ContractImportController(bus as unknown as CommandBus, slowBus as unknown as QueryBus, gate);
    const file = () => request(xlsx([HEADER, ['1', 'Grave', 'm3', 10]])) as never;

    const first = gated.preview('u-1', 'org-1', manager, 'ws-1', {}, file());
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    for (let i = 0; i < 30; i += 1) {
      await expect(gated.preview('u-2', 'org-2', manager, 'ws-2', {}, file())).rejects.toMatchObject({ status: 429 });
    }
    release();
    await first;

    // Thirty turned away, none counted: the account still has its ten.
    const quick = new PreviewContractImportHandler(port as unknown as ContractPort, reader, gate, market as unknown as WorksiteContractPort);
    const quickBus = { execute: (message: object) => quick.execute(message as never) };
    const open = new ContractImportController(bus as unknown as CommandBus, quickBus as unknown as QueryBus, gate);
    for (let i = 0; i < IMPORT_RATE.limit; i += 1) {
      await expect(open.preview('u-2', 'org-2', manager, 'ws-2', {}, file())).resolves.toMatchObject({ lines: expect.any(Array) });
    }
  });

  it('holds no one up while it writes: only the reading is one at a time', async () => {
    const gate = new ContractImportGate();
    let written!: () => void;
    const writing = {
      itemNumbers: port.itemNumbers,
      sectionLabels: port.sectionLabels,
      createItems: vi.fn(() => new Promise<{ created: number; sections: number }>((resolve) => (written = () => resolve({ created: 1, sections: 0 })))),
    };
    const importer = new ImportContractItemsHandler(writing as unknown as ContractPort, reader, gate);
    const previewer = new PreviewContractImportHandler(port as unknown as ContractPort, reader, gate, market as unknown as WorksiteContractPort);
    const sheet = xlsx([HEADER, ['1', 'Grave', 'm3', 10]]);

    const imported = importer.execute(new ImportContractItemsCommand('org-1', 'ws-1', sheet, true));
    await vi.waitFor(() => expect(writing.createItems).toHaveBeenCalled());
    await expect(previewer.execute(new PreviewContractImportQuery('org-1', 'ws-1', sheet, true))).resolves.toMatchObject({
      lines: [expect.objectContaining({ number: '1' })],
    });
    written();
    await expect(imported).resolves.toEqual({ created: 1, sections: 0 });
  });

  it('asks contract:manage on the worksite of the path, as a typed item does', () => {
    const reflector = new Reflector();
    for (const route of [ContractImportController.prototype.preview, ContractImportController.prototype.import]) {
      expect(reflector.get(PERMISSIONS_KEY, route)).toEqual([Permission.CONTRACT_MANAGE]);
    }
  });
});
