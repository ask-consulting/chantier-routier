/**
 * `expo-file-system` in memory: a file is an address and when it was written.
 * A test reads `files` to see what the phone holds, and writes it to make a
 * photo disappear or grow old.
 */
export const files = new Map<string, { modificationTime: number }>();

const join = (parts: (string | { uri: string })[]) =>
  parts
    .map((part) => (typeof part === 'string' ? part : part.uri))
    .map((part, index) => (index === 0 ? part.replace(/\/+$/, '') : part.replace(/^\/+|\/+$/g, '')))
    .join('/');

export class File {
  readonly uri: string;
  constructor(...parts: (string | { uri: string })[]) {
    this.uri = join(parts);
  }
  get name(): string {
    return this.uri.split('/').pop() ?? '';
  }
  get exists(): boolean {
    return files.has(this.uri);
  }
  get modificationTime(): number | undefined {
    return files.get(this.uri)?.modificationTime;
  }
  async copy(target: File): Promise<void> {
    if (!files.has(this.uri)) {
      throw new Error('No such file');
    }
    files.set(target.uri, { modificationTime: Date.now() });
  }
  async move(target: File): Promise<void> {
    await this.copy(target);
    files.delete(this.uri);
  }
  delete(): void {
    files.delete(this.uri);
  }
}

/** Every move of a file waits from now on, until the test lets them go — or refuses them, the phone full — and back to normal then. */
export function holdMoves(): (refused?: 'refused') => void {
  const move = File.prototype.move;
  let open = () => {};
  let refuse = () => {};
  const passed = new Promise<void>((resolve, reject) => {
    open = resolve;
    refuse = () => reject(new Error('disk is full'));
  });
  File.prototype.move = async function (this: File, target: File) {
    await passed;
    return move.call(this, target);
  };
  return (refused) => {
    File.prototype.move = move;
    (refused ? refuse : open)();
  };
}

export class Directory {
  readonly uri: string;
  constructor(...parts: (string | { uri: string })[]) {
    this.uri = join(parts);
  }
  get name(): string {
    return this.uri.split('/').pop() ?? '';
  }
  get exists(): boolean {
    return [...files.keys()].some((uri) => uri.startsWith(`${this.uri}/`));
  }
  create(): void {
    // Directories exist through their files here.
  }
  list(): (File | Directory)[] {
    const children = new Map<string, File | Directory>();
    for (const uri of files.keys()) {
      if (!uri.startsWith(`${this.uri}/`)) {
        continue;
      }
      const [head, ...rest] = uri.slice(this.uri.length + 1).split('/');
      children.set(head!, rest.length === 0 ? new File(this.uri, head!) : new Directory(this.uri, head!));
    }
    return [...children.values()];
  }
  delete(): void {
    for (const uri of [...files.keys()]) {
      if (uri.startsWith(`${this.uri}/`)) {
        files.delete(uri);
      }
    }
  }
}

export const Paths = {
  get document() {
    return new Directory('file:///documents');
  },
  get cache() {
    return new Directory('file:///caches');
  },
};
