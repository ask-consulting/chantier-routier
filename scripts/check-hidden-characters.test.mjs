/**
 * The guard against hidden characters, checked on files made for it: it must
 * catch each kind, and let through what is allowed. Every trap below is built
 * from its code point — this file itself holds none.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { findHiddenCharacters, findInText } from './check-hidden-characters.mjs';

const ch = (code) => String.fromCodePoint(code);
const dir = mkdtempSync(join(tmpdir(), 'hidden-'));
after(() => rmSync(dir, { recursive: true, force: true }));

describe('the hidden-character guard', () => {
  it('catches a trap written in a source file — the negative control', () => {
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'trap.ts'), `const name = 'Ali${ch(0x202e)}';\n`);
    const found = findHiddenCharacters([dir]);
    assert.equal(found.length, 1);
    assert.equal(found[0].code, 'U+202E');
    assert.equal(found[0].line, 1);
  });

  it('catches every kind: controls, separators, marks, embeddings, isolates', () => {
    for (const code of [0x00, 0x07, 0x1b, 0x7f, 0x061c, 0x200e, 0x200f, 0x2028, 0x2029, 0x202a, 0x202e, 0x2066, 0x2069]) {
      assert.equal(findInText(`a${ch(code)}b`, 'src/x.ts').length, 1, `U+${code.toString(16)}`);
    }
  });

  it('catches the zero-width ones too, and the soft hyphen — everywhere, translations included', () => {
    for (const code of [0x200b, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0x00ad]) {
      assert.equal(findInText(`a${ch(code)}b`, 'src/x.ts').length, 1, `U+${code.toString(16)}`);
      assert.equal(findInText(`{"a": "x${ch(code)}"}`, join('apps', 'web', 'messages', 'ar.json')).length, 1, `U+${code.toString(16)} in a translation`);
    }
  });

  it('lets through tabs, line breaks, and a byte-order mark at the very start — not one further on', () => {
    assert.deepEqual(findInText(`a\tb\r\nc\n`, 'src/x.ts'), []);
    assert.deepEqual(findInText(`${ch(0xfeff)}{}`, 'src/x.json'), []);
    assert.equal(findInText(`{}${ch(0xfeff)}`, 'src/x.json')[0]?.code, 'U+FEFF');
  });

  it('lets the translation files hold the direction marks Arabic uses — and those only', () => {
    const messages = join('apps', 'web', 'messages', 'ar.json');
    for (const code of [0x200e, 0x200f, 0x061c]) {
      assert.deepEqual(findInText(`{"a": "x${ch(code)}.xlsx"}`, messages), []);
    }
    for (const code of [0x202a, 0x202e, 0x2066, 0x2069, 0x2028, 0x00]) {
      assert.equal(findInText(`{"a": "x${ch(code)}"}`, messages).length, 1, `U+${code.toString(16)}`);
    }
    // The same mark outside a translation file is caught.
    assert.equal(findInText(`{"a": "x${ch(0x200f)}"}`, join('apps', 'web', 'config.json')).length, 1);
  });

  it('skips node_modules, dist, .next and out, and the extensions it does not read', () => {
    for (const folder of ['node_modules', 'dist', '.next', 'out']) {
      mkdirSync(join(dir, 'skip', folder), { recursive: true });
      writeFileSync(join(dir, 'skip', folder, 'x.ts'), ch(0x202e));
    }
    writeFileSync(join(dir, 'skip', 'image.png'), ch(0x202e));
    assert.deepEqual(findHiddenCharacters([join(dir, 'skip')]), []);
  });
});
