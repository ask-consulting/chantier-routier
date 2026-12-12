import { describe, expect, it } from 'vitest';
import { saidIn } from './harness';

describe('what an answer says, its random parts aside', () => {
  const answer = { id: '350a9ec2-1111-4111-8111-35012000abcd', code: 'RN-350a9e', profile: 'p-350a9ec2', sha256: '350'.padEnd(64, 'a'), at: '2026-12-05T08:35:00.350Z', label: 'Terrassement' };

  it('finds no amount in an id, a code, a digest nor a time', () => {
    expect(JSON.stringify(answer)).toMatch(/350|12000/);
    expect(saidIn(answer)).not.toMatch(/350|12000/);
    expect(saidIn(JSON.stringify(answer))).toBe(saidIn(answer));
  });

  it('still finds one that is really there — a number, a text, or beside an id — and a day', () => {
    for (const leak of [{ amount: 350_500 }, { amount: '350500' }, { label: 'Gasoil 350' }, { label: `${answer.id}:350` }, { ref: 'BL-350' }, { ref: 'DT-350500' }, { ref: 'RN-3505000' }, { ref: 'p-350500' }]) {
      expect(saidIn({ ...answer, ...leak }), JSON.stringify(leak)).toMatch(/350/);
    }
    expect(saidIn(answer)).toContain('2026-12-05');
  });
});
