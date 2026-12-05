import { describe, expect, it } from 'vitest';
import { doneStretches, doneWithin, extentOf, layerProgress, layerProgressOf, mergeStretches, pkStretch, stretchesLength } from './linear';

describe('pkStretch', () => {
  it('puts a stretch given backwards in order', () => {
    expect(pkStretch(1650, 1200)).toEqual({ startM: 1200, endM: 1650 });
  });

  it('is nothing with an end missing', () => {
    expect(pkStretch(1200, null)).toBeNull();
    expect(pkStretch(null, null)).toBeNull();
  });
});

describe('mergeStretches', () => {
  it('joins overlapping stretches, whatever their order', () => {
    expect(
      mergeStretches([
        { startM: 1300, endM: 1650 },
        { startM: 1200, endM: 1400 },
      ]),
    ).toEqual([{ startM: 1200, endM: 1650 }]);
  });

  it('joins stretches that touch, and keeps a gap a gap', () => {
    expect(
      mergeStretches([
        { startM: 0, endM: 500 },
        { startM: 500, endM: 800 },
        { startM: 1000, endM: 1200 },
      ]),
    ).toEqual([
      { startM: 0, endM: 800 },
      { startM: 1000, endM: 1200 },
    ]);
  });

  it('swallows a stretch inside another', () => {
    expect(
      mergeStretches([
        { startM: 0, endM: 1000 },
        { startM: 200, endM: 300 },
      ]),
    ).toEqual([{ startM: 0, endM: 1000 }]);
  });

  it('orders a backwards stretch before merging it', () => {
    expect(
      mergeStretches([
        { startM: 900, endM: 600 },
        { startM: 500, endM: 700 },
      ]),
    ).toEqual([{ startM: 500, endM: 900 }]);
  });

  it('leaves what it is given untouched', () => {
    const given = [{ startM: 0, endM: 100 }, { startM: 50, endM: 200 }];
    mergeStretches(given);
    expect(given).toEqual([{ startM: 0, endM: 100 }, { startM: 50, endM: 200 }]);
  });
});

describe('doneStretches', () => {
  it('counts no ground for an entry cancelled to 0, nor for one without a PK', () => {
    const done = doneStretches([
      { quantity: 230, pkStartM: 1200, pkEndM: 1650 },
      { quantity: 0, pkStartM: 1650, pkEndM: 2400 },
      { quantity: 40, pkStartM: null, pkEndM: null },
    ]);

    expect(done).toEqual([{ startM: 1200, endM: 1650 }]);
  });

  it('counts the ground once where two days overlap', () => {
    const done = doneStretches([
      { quantity: 100, pkStartM: 0, pkEndM: 400 },
      { quantity: 100, pkStartM: 300, pkEndM: 700 },
    ]);

    expect(stretchesLength(done)).toBe(700);
  });
});

describe('doneWithin', () => {
  it('counts only what is done inside the planned stretch', () => {
    const done = [
      { startM: 0, endM: 300 },
      { startM: 900, endM: 1500 },
    ];

    expect(doneWithin(done, { startM: 200, endM: 1200 })).toBe(100 + 300);
  });

  it('counts overlapping days once', () => {
    expect(
      doneWithin(
        [
          { startM: 0, endM: 400 },
          { startM: 200, endM: 600 },
        ],
        { startM: 0, endM: 1000 },
      ),
    ).toBe(600);
  });
});

describe('layerProgress', () => {
  it('reads a layer: planned, done once, done where planned, and what has no PK', () => {
    const layer = layerProgress(1000, 2000, [
      { quantity: 120, pkStartM: 800, pkEndM: 1300 },
      { quantity: 90, pkStartM: 1500, pkEndM: 1200 },
      { quantity: 0, pkStartM: 1300, pkEndM: 2000 },
      { quantity: 15, pkStartM: null, pkEndM: null },
    ]);

    expect(layer).toEqual({
      planned: { startM: 1000, endM: 2000 },
      done: [{ startM: 800, endM: 1500 }],
      doneMetres: 700,
      doneWithinPlannedMetres: 500,
      entriesWithoutPk: 1,
    });
  });

  it('has nothing done within a plan it does not have', () => {
    expect(layerProgress(null, null, [{ quantity: 1, pkStartM: 0, pkEndM: 10 }]).doneWithinPlannedMetres).toBeNull();
  });
});

describe('layerProgressOf', () => {
  it('answers as layerProgress does, from stretches already found', () => {
    const entries = [
      { quantity: 5, pkStartM: 1300, pkEndM: 1650 },
      { quantity: 5, pkStartM: 1200, pkEndM: 1400 },
      { quantity: 3, pkStartM: null, pkEndM: null },
    ];
    expect(layerProgressOf(1000, 2000, [{ startM: 1200, endM: 1650 }], 1)).toEqual(layerProgress(1000, 2000, entries));
  });

  it('merges again what it is given, in any order', () => {
    const progress = layerProgressOf(null, null, [{ startM: 1600, endM: 1800 }, { startM: 1200, endM: 1650 }], 0);
    expect(progress.done).toEqual([{ startM: 1200, endM: 1800 }]);
    expect(progress.doneMetres).toBe(600);
    expect(progress.doneWithinPlannedMetres).toBeNull();
  });
});

describe('extentOf', () => {
  it('holds every stretch, ignoring the missing ones', () => {
    expect(extentOf([null, { startM: 500, endM: 900 }, { startM: 0, endM: 600 }])).toEqual({ startM: 0, endM: 900 });
    expect(extentOf([null])).toBeNull();
  });
});
