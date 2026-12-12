/**
 * A worksite to choose is named through `worksiteLabels`: two of the same name
 * show their code. Never its bare name on a chip.
 */
// Node's own modules, typed here only: the app's tsconfig leaves Node's types out.
const { readdirSync, readFileSync, statSync } = jest.requireActual<{
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
  statSync(path: string): { isDirectory(): boolean };
}>('fs');
const { join } = jest.requireActual<{ join(...parts: string[]): string }>('path');
declare const __dirname: string;

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx$/.test(name) && !/\.spec\.tsx$/.test(name) ? [path] : [];
  });
/** A chip of a list, labelled by a bare `name` — the languages of the settings apart (`choice`). */
const BARE = /<Chip\b[^>]*?\blabel=\{(?:isolated?\()?(?!choice\b)\w+\.name\b/;

describe('worksites to choose from', () => {
  it('knows a bare name when it sees one', () => {
    expect('<Chip key={worksite.id} on={false} label={worksite.name} />').toMatch(BARE);
    expect('<Chip on label={isolate(one.name)} />').toMatch(BARE);
    expect('<Chip on={false} label={worksiteLabels(worksites)[index]!} />').not.toMatch(BARE);
  });

  it('are never named by a bare name', () => {
    const sources = files(join(__dirname, '..', '..')).map((path) => ({ path, source: readFileSync(path, 'utf8') }));
    expect(sources.filter(({ source }) => BARE.test(source)).map(({ path }) => path)).toEqual([]);
    // The ten screens where one is chosen.
    expect(sources.filter(({ source }) => /worksiteLabels\(/.test(source))).toHaveLength(10);
  });
});
