import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateEquipmentDto } from '../../equipment/presentation/dto/create-equipment.dto';
import { UpdateEquipmentDto } from '../../equipment/presentation/dto/update-equipment.dto';
import { CreateEquipmentAssignmentDto, UpdateEquipmentAssignmentDto } from '../../equipment/presentation/dto/equipment-assignment.dto';
import { CreateOwnMaterialDto, UpdateOwnMaterialDto } from '../../material/presentation/dto/material.dto';
import { RecordDeliveryDto } from '../../purchase/presentation/delivery.dto';
import { CancelPurchaseOrderDto, IssuePurchaseOrderDto } from '../../purchase/presentation/purchase-order.dto';
import { CreateWorksiteDto } from '../../worksite/presentation/dto/create-worksite.dto';
import { UpdateWorksiteDto } from '../../worksite/presentation/dto/update-worksite.dto';

/**
 * The words of the worksites, the fleet, the materials and the purchases
 * (#163): read by every account of the company, some by its outside parties,
 * printed on orders — nothing hidden in them, nothing that turns them around.
 * Arabic and Latin letters alike; notes over lines.
 *
 * Only the texts are looked at here: each body leaves the other fields as
 * they come, and their own rules are pinned elsewhere.
 */
const errorsOn = (type: new () => object, body: object, texts: readonly string[]): string[] =>
  validateSync(plainToInstance(type, body))
    .map((error) => error.property)
    .filter((property) => texts.includes(property))
    .sort();
const RLO = '\u202E';
const ALM = '\u061C';
const LS = '\u2028';
const NUL = '\u0000';

describe('a worksite’s texts', () => {
  const texts = ['code', 'name', 'address'];

  it('take Arabic and Latin, and an address over lines', () => {
    expect(errorsOn(CreateWorksiteDto, { code: 'RN7-2026', name: 'طريق وطنية 7', address: 'Route de Sousse\nKm 12' }, texts)).toEqual([]);
    expect(errorsOn(UpdateWorksiteDto, { name: 'Réfection RN7', address: null }, texts)).toEqual([]);
  });

  it('refuse a direction mark, a control character, or a line break in a code or a name', () => {
    expect(errorsOn(CreateWorksiteDto, { code: `RN7${RLO}`, name: `RN7${NUL}`, address: `Route${LS}Sousse` }, texts)).toEqual(texts.slice().sort());
    expect(errorsOn(UpdateWorksiteDto, { code: 'RN7\n2026', name: `Nord${ALM}` }, texts)).toEqual(['code', 'name']);
  });

  it('keep their lengths', () => {
    expect(errorsOn(CreateWorksiteDto, { code: 'x'.repeat(51), name: 'x'.repeat(201), address: 'x'.repeat(301) }, texts)).toEqual(texts.slice().sort());
    expect(errorsOn(UpdateWorksiteDto, { code: '' }, texts)).toEqual(['code']);
  });
});

describe('a machine’s texts, and its assignments’ notes', () => {
  const texts = ['designation', 'fleetNumber', 'brand', 'model', 'serialNumber', 'registrationNumber', 'supplier', 'notes'];

  it('take Arabic and Latin, and notes over lines', () => {
    const body = {
      designation: 'Niveleuse',
      fleetNumber: 'N-04',
      brand: 'كاتربيلر',
      model: '140K',
      serialNumber: 'CAT0140K',
      registrationNumber: '123 TU 4567',
      supplier: 'Location du Sahel',
      notes: 'Vidange faite.\nPneus à changer.',
    };
    expect(errorsOn(CreateEquipmentDto, body, texts)).toEqual([]);
    expect(errorsOn(CreateEquipmentAssignmentDto, { notes: 'Matin seulement.\nRetour le soir.' }, ['notes'])).toEqual([]);
  });

  it('refuse what hides or turns a text around, on every one of them', () => {
    const body = Object.fromEntries(texts.map((text) => [text, `A${RLO}B`]));
    expect(errorsOn(CreateEquipmentDto, body, texts)).toEqual(texts.slice().sort());
    expect(errorsOn(UpdateEquipmentDto, { designation: `Pelle${NUL}` }, texts)).toEqual(['designation']);
    expect(errorsOn(UpdateEquipmentDto, { brand: 'Komatsu\nPC210' }, texts)).toEqual(['brand']);
    expect(errorsOn(UpdateEquipmentAssignmentDto, { notes: `ok${LS}` }, ['notes'])).toEqual(['notes']);
  });
});

describe('a material’s label', () => {
  it('takes Arabic and Latin, never blank, nor hiding anything', () => {
    expect(errorsOn(CreateOwnMaterialDto, { label: 'Gravier 15/25 — حصى' }, ['label'])).toEqual([]);
    expect(errorsOn(CreateOwnMaterialDto, { label: '   ' }, ['label'])).toEqual(['label']);
    expect(errorsOn(UpdateOwnMaterialDto, { label: `Sable${RLO}` }, ['label'])).toEqual(['label']);
    expect(errorsOn(UpdateOwnMaterialDto, {}, ['label'])).toEqual([]);
  });
});

describe('an order’s and a delivery’s texts', () => {
  it('take notes over lines, and a delivery note’s number on one', () => {
    expect(errorsOn(IssuePurchaseOrderDto, { notes: 'Livrer avant 8 h.\nAppeler le chef.' }, ['notes'])).toEqual([]);
    expect(errorsOn(RecordDeliveryDto, { noteNumber: 'BL-2026-118', notes: 'Deux sacs abîmés.\nPhoto jointe.' }, ['noteNumber', 'notes'])).toEqual([]);
    expect(errorsOn(CancelPurchaseOrderDto, { reason: 'Commandé en double.\nVoir le BC 14.' }, ['reason'])).toEqual([]);
  });

  it('refuse what hides or turns them around, and a blank reason', () => {
    expect(errorsOn(IssuePurchaseOrderDto, { notes: `ok${RLO}` }, ['notes'])).toEqual(['notes']);
    expect(errorsOn(RecordDeliveryDto, { noteNumber: 'BL\n118', notes: `ok${NUL}` }, ['noteNumber', 'notes'])).toEqual(['noteNumber', 'notes']);
    expect(errorsOn(CancelPurchaseOrderDto, { reason: '  ' }, ['reason'])).toEqual(['reason']);
    expect(errorsOn(CancelPurchaseOrderDto, { reason: `Doublon${ALM}` }, ['reason'])).toEqual(['reason']);
  });
});
