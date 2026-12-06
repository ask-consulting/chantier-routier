/**
 * What an error report may say, the same for the API, the web and the phone
 * (`docs/18-suivi-des-erreurs.md`). Pure: it knows nothing of the SDK and
 * takes the event as plain data.
 *
 * It starts from a list of what is allowed, never from a list of what is not:
 * a new event is built, and only the fields named here are copied into it —
 * anything else, now or in a later version of the SDK, is left behind. Every
 * text that may carry what someone typed goes through `scrubText`.
 */

type Json = Record<string, unknown>;

export interface ScrubOptions {
  /** The route as declared, `POST /worksites/:worksiteId/expenses`: put in place of any URL. */
  route?: string;
  /** For a Prisma error: its code and model, all that is kept of it. */
  prisma?: { code?: string; model?: string };
  /** The tags we set ourselves; any other is dropped. */
  tags?: readonly string[];
}

/** The longest text kept: past it, cut. */
export const SCRUBBED_TEXT_MAX = 500;

const HEADERS = new Set(['content-type', 'user-agent', 'accept-language']);
const DEFAULT_TAGS = ['status', 'task'];
const CONTEXTS = ['runtime', 'os'] as const;
const FRAME_FIELDS = ['filename', 'function', 'module', 'lineno', 'colno', 'in_app'] as const;

/**
 * What is read of a text before masking it: a little more than what is kept,
 * so a mask is not cut in half — and never the whole of a long one. The masks
 * run in the event loop: on 200 000 characters, an unbounded one would hold
 * the API for seconds.
 */
const READ_MAX = 4 * SCRUBBED_TEXT_MAX;

// Every expression is linear: no unbounded run that a failed match would
// scan again from each next position.
const URL = /\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s"'<>`]+/gi;
/** A local part of 64 at most, an `@`, a domain of 253 at most: a failed try scans a bounded window. */
const EMAIL = /[^\s@"'<>(),;:]{1,64}@[^\s@"'<>(),;:]{1,253}/g;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
/** Twenty or more characters of base64 or hex, with a digit and a letter in them: a token, a key, a signature. */
const TOKEN = /(?<![A-Za-z0-9+/_=-])(?=[A-Za-z0-9+/_=-]*\d)(?=[A-Za-z0-9+/_=-]*[A-Za-z])[A-Za-z0-9+/_=-]{20,}/g;
/**
 * Six digits or more, apart or not by a space, a dot, a dash, after a `+` or
 * not: a phone. Digits of any script (`\p{Nd}`): « ٩٨ ١٢ ٣٤ ٥٦ » is one too.
 */
const PHONE = /\+?\p{Nd}(?:[\s.-]?\p{Nd}){5,}/gu;
const DIGITS = /\p{Nd}{3,}/gu;

/** A text with what may be someone's data masked, in this order, then cut. */
export function scrubText(text: string): string {
  return text
    .slice(0, READ_MAX)
    .replace(URL, '[url]')
    .replace(EMAIL, '[email]')
    .replace(UUID, '[id]')
    .replace(TOKEN, '[jeton]')
    .replace(PHONE, '[tel]')
    .replace(DIGITS, '#')
    .slice(0, SCRUBBED_TEXT_MAX);
}

/** A route as declared: a method, then a path of names and `:params` only. */
const ROUTE = /^[A-Z]{3,7} \/[A-Za-z0-9/:_.-]*$/;
const isRoute = (value: unknown): value is string => typeof value === 'string' && ROUTE.test(value);

/** An address reduced to its path, with no query nor fragment (an invitation's token is in the `#`), its ids and numbers masked. */
export function scrubUrl(url: string): string {
  const path = url.slice(0, READ_MAX).replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, '').split(/[?#]/)[0] ?? '';
  return path
    .split('/')
    .map((segment) => (segment === '' ? '' : scrubText(decodeSafely(segment))))
    .join('/')
    .slice(0, SCRUBBED_TEXT_MAX);
}

function decodeSafely(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === 'string' ? scrubText(value) : undefined);

function copy(from: Json, keys: readonly string[], check: (value: unknown) => boolean): Json {
  const out: Json = {};
  for (const key of keys) {
    if (check(from[key])) {
      out[key] = from[key];
    }
  }
  return out;
}

const PRISMA = /^Prisma/;

function exceptionValue(value: unknown, options: ScrubOptions, last: boolean): Json | null {
  if (!isObject(value)) {
    return null;
  }
  const out: Json = {};
  const type = typeof value.type === 'string' ? value.type.slice(0, 100) : undefined;
  if (type) {
    out.type = type;
  }
  if (type && PRISMA.test(type)) {
    // Its message quotes the query and Postgres's detail: only its code and model are said.
    const prisma = last ? options.prisma : undefined;
    out.value = [prisma?.code, prisma?.model].filter((part): part is string => typeof part === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(part)).join(' ') || '[prisma]';
  } else if (typeof value.value === 'string') {
    out.value = scrubText(value.value);
  }
  if (isObject(value.mechanism)) {
    out.mechanism = copy(value.mechanism, ['type', 'handled'], (field) => typeof field === 'string' || typeof field === 'boolean');
  }
  if (isObject(value.stacktrace) && Array.isArray(value.stacktrace.frames)) {
    out.stacktrace = {
      frames: value.stacktrace.frames.filter(isObject).map((frame) =>
        copy(frame, FRAME_FIELDS, (field) => typeof field === 'string' || typeof field === 'number' || typeof field === 'boolean'),
      ),
    };
  }
  return out;
}

/**
 * The event as it may leave: built anew from the fields allowed. Never a
 * body, a cookie, a query, a user, an address, an extra, a breadcrumb.
 */
export function scrubErrorEvent(event: Json, options: ScrubOptions = {}): Json {
  const out: Json = copy(event, ['event_id', 'timestamp', 'level', 'platform', 'release', 'environment'], (value) => typeof value === 'string' || typeof value === 'number');
  const route = options.route ?? (isRoute(event.transaction) ? event.transaction : undefined);

  if (route !== undefined && isRoute(route)) {
    out.transaction = route;
  } else if (typeof event.transaction === 'string') {
    out.transaction = scrubText(event.transaction);
  }

  if (typeof event.message === 'string') {
    out.message = scrubText(event.message);
  }
  if (isObject(event.logentry)) {
    const logentry: Json = {};
    const message = text(event.logentry.message);
    if (message !== undefined) {
      logentry.message = message;
    }
    if (Array.isArray(event.logentry.params)) {
      logentry.params = event.logentry.params.map((param) => (typeof param === 'string' || typeof param === 'number' ? scrubText(String(param)) : '[valeur]'));
    }
    out.logentry = logentry;
  }

  if (isObject(event.exception) && Array.isArray(event.exception.values)) {
    const values = event.exception.values;
    out.exception = {
      values: values.map((value, index) => exceptionValue(value, options, index === values.length - 1)).filter((value): value is Json => value !== null),
    };
  }

  if (isObject(event.request)) {
    const request: Json = {};
    if (typeof event.request.method === 'string' && /^[A-Z]{3,7}$/.test(event.request.method)) {
      request.method = event.request.method;
    }
    if (route !== undefined && isRoute(route)) {
      request.url = route.slice(route.indexOf(' ') + 1);
    } else if (typeof event.request.url === 'string') {
      request.url = scrubUrl(event.request.url);
    }
    if (isObject(event.request.headers)) {
      const headers: Json = {};
      for (const [name, value] of Object.entries(event.request.headers)) {
        if (HEADERS.has(name.toLowerCase()) && typeof value === 'string') {
          headers[name.toLowerCase()] = value.slice(0, 200);
        }
      }
      request.headers = headers;
    }
    out.request = request;
  }

  if (isObject(event.tags)) {
    const allowed = new Set(options.tags ?? DEFAULT_TAGS);
    const tags: Json = {};
    for (const [name, value] of Object.entries(event.tags)) {
      if (allowed.has(name) && (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')) {
        tags[name] = typeof value === 'string' ? scrubText(value) : value;
      }
    }
    out.tags = tags;
  }

  if (isObject(event.contexts)) {
    const contexts: Json = {};
    for (const name of CONTEXTS) {
      const context = event.contexts[name];
      if (isObject(context)) {
        contexts[name] = copy(context, ['name', 'version'], (value) => typeof value === 'string');
      }
    }
    out.contexts = contexts;
  }

  if (isObject(event.sdk)) {
    out.sdk = copy(event.sdk, ['name', 'version'], (value) => typeof value === 'string');
  }
  return out;
}
