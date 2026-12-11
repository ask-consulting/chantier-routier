import { describe, expect, it } from 'vitest';
import { Refused, relationTags } from './office-relations.cjs';

describe('the relations of an Office document, tag by tag (docs/29)', () => {
  it('reads every Relationship element and its attributes as written: a prefix or not, `>` in a value, other elements passed', () => {
    const xml =
      '<?xml version="1.0"?><Relationships xmlns="r">' +
      '<Relationship Id="r>1" Type="t" Target="a?b>c"/>' +
      "<pr:Relationship\n\tID='x' TargetMode = \"External\" >" +
      '<Other Type="no"/><RELATIONSHIP Id="y"/></Relationships>';
    expect(relationTags(xml).map((tag) => Object.fromEntries(tag))).toEqual([
      { id: 'r>1', type: 't', target: 'a?b>c' },
      { id: 'x', targetmode: 'External' },
      { id: 'y' },
    ]);
  });

  it('takes a name outside ASCII as a name: its value never read as another attribute', () => {
    expect(relationTags(`<Relationship TargetMode="External" é="x Type='h'"/>`).map((tag) => Object.fromEntries(tag))).toEqual([{ targetmode: 'External', é: "x Type='h'" }]);
  });

  it('refuses a tag it cannot read whole: a name twice, no space before a name, no quote, `<` in a value, a value never closed, no end', () => {
    for (const xml of [
      '<Relationship Type="a" type="b"/>',
      '<Relationship Type="a"Target="b"/>',
      '<Relationship Type=a/>',
      '<Relationship Type="a<b"/>',
      '<Relationship Type="a/>',
      '<Relationship Type',
      '<Relationship Type="a"',
      '<Relationship ="a"/>',
    ]) {
      expect(() => relationTags(xml), xml).toThrow(Refused);
    }
  });

  it('looks at each character once: a part of 256 KiB of a tag never ended costs its length, not its square', () => {
    const size = 256 * 1024;
    for (const xml of ['<Relationship ' + 'a'.repeat(size), '<Relationship ' + 'a="b" '.repeat(size / 6), '<' + 'Relationship'.repeat(size / 12), '<a'.repeat(size / 2)]) {
      const work = { steps: 0 };
      const started = performance.now();
      try {
        relationTags(xml, work);
      } catch (error) {
        expect(error).toBeInstanceOf(Refused);
      }
      expect(work.steps).toBeLessThanOrEqual(xml.length + 1);
      // A loose guard only: the count above is the measure.
      expect(performance.now() - started).toBeLessThan(2_000);
    }
  });
});
