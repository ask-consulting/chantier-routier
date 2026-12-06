import { describe, expect, it } from 'vitest';
import { PERMISSION_CATALOG } from '@chantia/shared';
import ar from '../../../../messages/ar.json';
import fr from '../../../../messages/fr.json';
import { permissionKey } from './access';

const LANGUAGES = { fr: fr.access, ar: ar.access } as unknown as Record<string, { domain: Record<string, string>; permission: Record<string, string> }>;

/**
 * « Profils et permissions » shows every domain and permission of the
 * catalog: one added in shared without its words here would show as a raw key.
 */
describe('the permission catalog, in both languages', () => {
  for (const [language, labels] of Object.entries(LANGUAGES)) {
    it(`names every domain and every permission in ${language}`, () => {
      const missing: string[] = [];
      for (const domain of PERMISSION_CATALOG) {
        if (!labels.domain[domain.key]?.trim()) {
          missing.push(`domain.${domain.key}`);
        }
        for (const permission of domain.permissions) {
          if (!labels.permission[permissionKey(permission)]?.trim()) {
            missing.push(`permission.${permissionKey(permission)}`);
          }
        }
      }
      expect(missing).toEqual([]);
    });
  }
});
