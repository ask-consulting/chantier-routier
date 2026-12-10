'use strict';

/*
 * The relations of a Word document or a workbook (a `.rels` part), tag by tag,
 * read as XML writes them: every element named `Relationship` — with a prefix
 * or not, in any case — and its attributes one after the other, each name
 * once, each value quoted. Anything else in such a tag refuses the part. A
 * value may hold `>`; never `<`, as XML says.
 *
 * One pass, every character looked at once: `work.steps` counts them.
 * Plain CommonJS, with no dependency: the bounded child that opens a tender's
 * documents loads this file by its path.
 */

class Refused extends Error {
  constructor() {
    super('unreadable');
  }
}
const no = () => {
  throw new Refused();
};

const SPACE = new Set([' ', '\t', '\n', '\r']);
/** What ends a name: a space, `=`, `/`, `<`, `>` or a quote. */
const ENDS_NAME = new Set([' ', '\t', '\n', '\r', '=', '/', '<', '>', '"', "'"]);

/**
 * Each `Relationship` element's attributes, their values as written (not
 * decoded), in the order of the part.
 */
function relationTags(xml, work = { steps: 0 }) {
  const tags = [];
  let at = 0;
  const step = () => {
    work.steps += 1;
  };
  const skipSpaces = () => {
    const from = at;
    while (at < xml.length && SPACE.has(xml[at])) {
      step();
      at += 1;
    }
    return at > from;
  };
  const name = () => {
    const from = at;
    while (at < xml.length && !ENDS_NAME.has(xml[at])) {
      step();
      at += 1;
    }
    return xml.slice(from, at);
  };
  while (at < xml.length) {
    const open = xml.indexOf('<', at);
    if (open < 0) {
      work.steps += xml.length - at;
      break;
    }
    work.steps += open - at + 1;
    at = open + 1;
    const element = name();
    const local = element.slice(element.lastIndexOf(':') + 1);
    if (local.toLowerCase() !== 'relationship') {
      continue;
    }
    const attributes = new Map();
    for (;;) {
      const spaced = skipSpaces();
      if (xml[at] === '>' || (xml[at] === '/' && xml[at + 1] === '>')) {
        at += xml[at] === '>' ? 1 : 2;
        break;
      }
      // An attribute: after a space, a name seen once, `=`, a quoted value without `<`.
      const attribute = spaced ? name().toLowerCase() : '';
      if (attribute === '' || attributes.has(attribute)) no();
      skipSpaces();
      if (xml[at] !== '=') no();
      at += 1;
      skipSpaces();
      const quote = xml[at];
      if (quote !== '"' && quote !== "'") no();
      at += 1;
      const from = at;
      while (at < xml.length && xml[at] !== quote) {
        step();
        if (xml[at] === '<') no();
        at += 1;
      }
      attributes.set(attribute, xml.slice(from, at));
      at += 1;
    }
    tags.push(attributes);
  }
  return tags;
}

module.exports = { Refused, relationTags };
