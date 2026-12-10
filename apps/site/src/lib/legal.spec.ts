import { describe, expect, it } from 'vitest';
import { legal, type LegalPageId } from '@/content/legal';
import type { Lang } from '@/content/copy';
import { mailtoOf, withEmail } from './legal';

const LANGS: Lang[] = ['ar', 'la', 'fr'];
const PAGES: LegalPageId[] = ['privacy', 'deletion'];
const all = (lang: Lang, page: LegalPageId) => {
  const text = legal[lang][page];
  return [text.title, text.description, text.updated, text.intro, text.mail.label, ...text.sections.flatMap((section) => [section.title, ...section.items])].join('\n');
};

describe('the mail link', () => {
  it('opens the visitor’s mail app on the address, with its subject — and nothing else', () => {
    expect(mailtoOf('contact@chantia.tn', 'Suppression de compte')).toBe('mailto:contact@chantia.tn?subject=Suppression%20de%20compte');
  });

  it('puts the address where a text says so', () => {
    expect(withEmail('Écrivez à {email}, ou à {email}.', 'contact@chantia.tn')).toBe('Écrivez à contact@chantia.tn, ou à contact@chantia.tn.');
  });
});

describe('the privacy and deletion texts', () => {
  it('say the same in the three languages: the same sections, the same steps, the same mail subject', () => {
    for (const page of PAGES) {
      const shape = (lang: Lang) => legal[lang][page].sections.map((section) => [section.items.length, Boolean(section.ordered)]);
      expect(shape('ar')).toEqual(shape('fr'));
      expect(shape('la')).toEqual(shape('fr'));
      expect(legal.ar[page].mail.subject).toBe(legal.fr[page].mail.subject);
      expect(legal.la[page].mail.subject).toBe(legal.fr[page].mail.subject);
    }
  });

  it('name the four providers, hosted outside Tunisia, in every language', () => {
    for (const lang of LANGS) {
      for (const name of ['Supabase', 'Render', 'Sentry', 'Brevo']) {
        expect(all(lang, 'privacy')).toContain(name);
      }
    }
    expect(all('fr', 'privacy')).toContain('hors de Tunisie');
  });

  it('say 3 years after the company stops, then anonymous — on both pages', () => {
    for (const page of PAGES) {
      expect(all('fr', page)).toMatch(/3 ans après la fin de son utilisation\. (Elles sont|Il est) ensuite rendue?s? anonymes?/);
      expect(all('ar', page)).toContain('3 سنين بعد ما تحبس');
      expect(all('la', page)).toContain('3 snin ba3d ma te7bes');
    }
  });

  it('say nothing of a location: the app does not read it today', () => {
    for (const page of PAGES) {
      expect(all('fr', page)).not.toMatch(/GPS|position|localisation|géolocalisation/i);
      expect(all('la', page)).not.toMatch(/GPS|position|localisation/i);
      expect(all('ar', page)).not.toMatch(/GPS|الموقع|البلاصة متاعك|قريب من/);
    }
  });

  it('give an account no phone number — an account has an e-mail only; the sign-up form alone asks for a number', () => {
    expect(all('fr', 'deletion')).not.toMatch(/numéro de téléphone/);
    expect(all('ar', 'deletion')).not.toMatch(/نومرو (ال)?تليفون/);
    expect(all('la', 'deletion')).not.toMatch(/noumrou (el )?téléphone/);
    const numbers = (lang: Lang, word: RegExp) => legal[lang].privacy.sections.flatMap((section) => section.items).filter((item) => word.test(item));
    expect(numbers('fr', /numéro de téléphone/)).toEqual([expect.stringContaining('formulaire d’inscription')]);
    expect(numbers('ar', /نومرو (ال)?تليفون/)).toEqual([expect.stringContaining('الفورمولار متاع التسجيل')]);
    expect(numbers('la', /noumrou (el )?téléphone/)).toEqual([expect.stringContaining('formulaire mta3 el tasjil')]);
  });

  it('write to the address from the account’s own — and never ask for a password', () => {
    for (const lang of LANGS) {
      const steps = legal[lang].deletion.sections[0]!;
      expect(steps.ordered).toBe(true);
      expect(steps.items[0]).toContain('{email}');
    }
    expect(all('fr', 'deletion')).toContain('Ne nous envoyez jamais votre mot de passe.');
    expect(all('fr', 'deletion')).toContain('dans les 30 jours');
  });
});
