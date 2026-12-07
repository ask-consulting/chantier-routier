#!/usr/bin/env node
/**
 * No hidden character written literally in the sources.
 *
 * A control character, a line or paragraph separator, a mark that turns text
 * around, a zero-width or soft-hyphen character cannot be seen in a review, and an editor or a diff may move or
 * drop it. Where a test needs one, it writes the escape (`'\u202E'`), never
 * the character itself. This guard fails on any such character found in
 * apps/ and packages/, with the file, the line and the code point.
 *
 * Allowed:
 * - `\t`, `\n`, `\r`, and a byte-order mark at the very start of a file only;
 * - in translation files only (`messages/*.json`), the three direction marks
 *   Arabic text legitimately uses — U+200E and U+200F (around « .xlsx », say)
 *   and U+061C. Never the embeddings and isolates (U+202A-202E, U+2066-2069).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.sql', '.prisma', '.yml', '.json'];
// Dependencies and build output — `out` is a static export (apps/site), ignored by git as the others.
const SKIPPED = new Set(['node_modules', 'dist', '.next', '.next-smoke', 'out', '.turbo', '.expo', 'coverage']);
const TRANSLATION_MARKS = new Set([0x200e, 0x200f, 0x061c]);

/** Whether a file holds translations: a JSON file in a `messages` folder. */
export function isTranslationFile(path) {
  return path.endsWith('.json') && path.split(sep).includes('messages');
}

/** Whether this code point may not be written literally. */
function hidden(code) {
  return (
    (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
    code === 0x7f ||
    code === 0x00ad ||
    code === 0x061c ||
    code === 0x200b ||
    code === 0x200e ||
    code === 0x200f ||
    code === 0x2028 ||
    code === 0x2029 ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x2064) ||
    (code >= 0x2066 && code <= 0x2069) ||
    code === 0xfeff
  );
}

/** The hidden characters of one file's text: line, column, code point. */
export function findInText(text, path) {
  const found = [];
  const translation = isTranslationFile(path);
  let line = 1;
  let column = 0;
  let index = 0;
  for (const char of text) {
    const code = char.codePointAt(0);
    column += 1;
    const leadingBom = code === 0xfeff && index === 0;
    if (hidden(code) && !leadingBom && !(translation && TRANSLATION_MARKS.has(code))) {
      found.push({ path, line, column, code: `U+${code.toString(16).toUpperCase().padStart(4, '0')}` });
    }
    if (code === 0x0a) {
      line += 1;
      column = 0;
    }
    index += char.length;
  }
  return found;
}

/** Every hidden character under these folders. */
export function findHiddenCharacters(roots) {
  const found = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (SKIPPED.has(name)) {
        continue;
      }
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        walk(path);
      } else if (EXTENSIONS.some((extension) => name.endsWith(extension))) {
        found.push(...findInText(readFileSync(path, 'utf8'), path));
      }
    }
  };
  for (const root of roots) {
    walk(root);
  }
  return found;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const roots = process.argv.length > 2 ? process.argv.slice(2) : ['apps', 'packages'];
  const found = findHiddenCharacters(roots);
  for (const { path, line, column, code } of found) {
    console.error(`${relative(process.cwd(), path)}:${line}:${column}  ${code} written literally — write its escape instead`);
  }
  if (found.length > 0) {
    console.error(`${found.length} hidden character(s) found.`);
    process.exit(1);
  }
  console.log('No hidden character written literally.');
}
