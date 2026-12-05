import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LogEmailSender, redact } from './log-email.sender';

describe('LogEmailSender — never a credential in the log, even in dev', () => {
  afterEach(() => vi.restoreAllMocks());

  it('masks an invitation’s link and its code wherever they appear', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const link = 'https://app.chantia.tn/invitation/secret-token-abc';

    await new LogEmailSender().send({
      recipient: { email: 'sana@bet.tn', name: 'Sana' },
      subjectLine: 'Votre code',
      body: `Votre code : 042517\\nLien : ${link}\\nEncore : 042517`,
      secrets: [link, '042517'],
    });

    const written = log.mock.calls.map((call) => String(call[0])).join('\\n');
    expect(written).not.toContain('042517');
    expect(written).not.toContain('secret-token-abc');
    expect(written).toContain('[masqué]');
    expect(written).toContain('sana@bet.tn');
  });

  it('leaves a message with no secret as it is', () => {
    expect(redact('Bonjour Sana', [])).toBe('Bonjour Sana');
    expect(redact('Bonjour', [''])).toBe('Bonjour');
  });
});
