import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { isClosed, MAX_AGE_MS } from './device-store';

/**
 * Photos waiting on the phone to be sent — a delivery note taken without
 * network. Per account, out of the phone's backups, gone with the account.
 *
 * - Android: in the app's documents, which the system never clears; our
 *   data-extraction rules keep the whole `file` domain out of backups and
 *   transfers.
 * - iOS: in the caches, which iOS never backs up — the documents would go to
 *   iCloud, and nothing here can mark them otherwise. iOS may empty the caches
 *   when the phone runs out of space: a photo lost so is said to the person,
 *   never sent around (`hasPhoto`).
 *
 * A photo is named by its reception's key — letters, digits and hyphens only,
 * so a name never leaves its folder — and found again by it: nothing read back
 * from the phone's storage is ever used as a path.
 */
const ROOT = 'chantia-photos';
const SAFE = /^[A-Za-z0-9-]{1,64}$/;

const rootDirectory = () => new Directory(Platform.OS === 'ios' ? Paths.cache : Paths.document, ROOT);

function accountDirectory(accountId: string): Directory {
  if (!SAFE.test(accountId)) {
    throw new Error('Not an account id');
  }
  return new Directory(rootDirectory(), accountId);
}

/**
 * Each queue its own shelf, in the account's folder: a delivery's photo is
 * named by its key, an expense's receipt `expenses-<key>` — never a delivery's
 * key, which is a UUID. A queue tidying its photos only touches its shelf.
 */
export type PhotoShelf = 'deliveries' | 'expenses' | 'journal' | 'controls' | 'hse';
/** The shelves named by a prefix; the deliveries', the first, by none. */
const PREFIXED: readonly PhotoShelf[] = ['expenses', 'journal', 'controls', 'hse'];
const nameOf = (key: string, shelf: PhotoShelf) => (shelf === 'deliveries' ? key : `${shelf}-${key}`);
const onShelf = (name: string, shelf: PhotoShelf) =>
  shelf === 'deliveries' ? !PREFIXED.some((other) => name.startsWith(`${other}-`)) : name.startsWith(`${shelf}-`);

function photoFile(accountId: string, key: string, shelf: PhotoShelf = 'deliveries'): File {
  if (!SAFE.test(key)) {
    throw new Error('Not a reception key');
  }
  return new File(accountDirectory(accountId), `${nameOf(key, shelf)}.jpg`);
}

/**
 * Moves a photo just made ready into the account's own place, under the
 * reception's key — moved, never copied, so the prepared file does not stay
 * behind in the caches.
 *
 * For an account just left (signed out, switched away) nothing is kept: a
 * move that ends after the account was wiped is undone, its folder with it.
 */
export async function keepPhoto(accountId: string, key: string, uri: string, shelf: PhotoShelf = 'deliveries'): Promise<void> {
  accountDirectory(accountId).create({ intermediates: true, idempotent: true });
  const target = photoFile(accountId, key, shelf);
  if (target.exists) {
    target.delete();
  }
  await new File(uri).move(target);
  if (isClosed(accountId)) {
    forgetAccountPhotos(accountId);
  }
}

/**
 * Moves an entry's photos onto its shelf, each under its own id. One that
 * cannot be moved never costs the entry, nor the photos already moved: its
 * copy goes, and its id is given back, for the entry to say it is lost.
 */
export async function keepPhotos(accountId: string, photos: readonly { id: string }[], uris: readonly string[], shelf: PhotoShelf): Promise<ReadonlySet<string>> {
  const lost = new Set<string>();
  for (const [at, uri] of uris.entries()) {
    try {
      await keepPhoto(accountId, photos[at]!.id, uri, shelf);
    } catch {
      lost.add(photos[at]!.id);
      discardFile(uri);
    }
  }
  return lost;
}

/** Deletes a file of the caches, if it is there: a photo no one waits for. */
export function discardFile(uri: string): void {
  try {
    const file = new File(uri);
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Nothing to do.
  }
}

/** Whether the reception's photo is still on the phone. */
export function hasPhoto(accountId: string, key: string, shelf: PhotoShelf = 'deliveries'): boolean {
  try {
    return photoFile(accountId, key, shelf).exists;
  } catch {
    return false;
  }
}

/** Where the photo is, to be sent or shown. */
export function photoUri(accountId: string, key: string, shelf: PhotoShelf = 'deliveries'): string {
  return photoFile(accountId, key, shelf).uri;
}

export function forgetPhoto(accountId: string, key: string, shelf: PhotoShelf = 'deliveries'): void {
  try {
    const file = photoFile(accountId, key, shelf);
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Nothing to do.
  }
}

/** Every photo kept for the account: on leaving it. */
export function forgetAccountPhotos(accountId: string): void {
  try {
    const directory = accountDirectory(accountId);
    if (directory.exists) {
      directory.delete();
    }
  } catch {
    // Nothing to do.
  }
}

/**
 * The account's photos no reception waits for any more — the queue's own
 * record of them lost, or past seven days. Returns the keys of those gone.
 */
export function forgetPhotosExcept(accountId: string, keys: ReadonlySet<string>, shelf: PhotoShelf = 'deliveries'): string[] {
  const gone: string[] = [];
  try {
    const directory = accountDirectory(accountId);
    if (!directory.exists) {
      return gone;
    }
    for (const entry of directory.list()) {
      const name = entry.name.replace(/\.jpg$/, '');
      if (!onShelf(name, shelf)) {
        continue;
      }
      const key = shelf === 'deliveries' ? name : name.slice(shelf.length + 1);
      if (!(entry instanceof File) || !keys.has(key)) {
        entry.delete();
        gone.push(key);
      }
    }
  } catch {
    // What could not be read stays until the account is left.
  }
  return gone;
}

/** Where expo-image-picker and expo-image-manipulator write their files. */
const CACHES = ['ImagePicker', 'ImageManipulator'];
/** The photos being made ready, by file name: read by the manipulator, never swept under it. */
const preparing = new Set<string>();
/** How many times the caches were swept: a copy made ready across a sweep belongs to an account already left. */
let sweeps = 0;
export const sweepCount = () => sweeps;
const fileName = (uri: string) => uri.split('/').pop() ?? uri;

/** Runs the work on a photo of the caches, kept from the sweep meanwhile. */
export async function whilePreparing<T>(uri: string, work: () => Promise<T>): Promise<T> {
  preparing.add(fileName(uri));
  try {
    return await work();
  } finally {
    preparing.delete(fileName(uri));
  }
}

/**
 * At start-up — the app killed before a photo was queued — and on leaving an
 * account: no photo stays behind in the caches. Those queued are on their
 * shelf already, elsewhere.
 */
export function sweepPhotoCaches(): void {
  sweeps += 1;
  for (const name of CACHES) {
    try {
      const directory = new Directory(Paths.cache, name);
      if (!directory.exists) {
        continue;
      }
      for (const entry of directory.list()) {
        if (!preparing.has(entry.name)) {
          entry.delete();
        }
      }
    } catch {
      // Tried again at the next start.
    }
  }
}

/** At start-up: photos of any account older than seven days go, like everything kept. */
export function forgetExpiredPhotos(now: number = Date.now()): void {
  try {
    const root = rootDirectory();
    if (!root.exists) {
      return;
    }
    for (const account of root.list()) {
      if (!(account instanceof Directory)) {
        account.delete();
        continue;
      }
      for (const entry of account.list()) {
        const at = entry instanceof File ? entry.modificationTime : undefined;
        if (typeof at !== 'number' || at > now || now - at > MAX_AGE_MS) {
          entry.delete();
        }
      }
    }
  } catch {
    // Nothing to do.
  }
}
