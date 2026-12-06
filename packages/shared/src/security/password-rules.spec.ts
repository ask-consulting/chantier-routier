import { describe, expect, it, vi } from 'vitest';
import * as main from '../index';
import * as security from './index';

describe('what a password form shows of the policy', () => {
  it('comes from the main entry, the same as the policy’s', () => {
    expect(main.DEFAULT_MIN_PASSWORD_LENGTH).toBe(security.DEFAULT_MIN_PASSWORD_LENGTH);
    expect(main.PasswordRule).toBe(security.PasswordRule);
    expect('checkPasswordPolicy' in main).toBe(false);
  });

  it('loads without the list of common passwords', async () => {
    vi.resetModules();
    vi.doMock('./common-passwords', () => {
      throw new Error('The list of common passwords was loaded');
    });
    await expect(import('./password-rules')).resolves.toHaveProperty('DEFAULT_MIN_PASSWORD_LENGTH', 10);
    vi.doUnmock('./common-passwords');
  });
});
