import { sessionEnded, sessionSwitched } from '@/features/session/session-ends';
import { preparePhoto } from '@/shared/lib/prepare-photo';
import { files } from '@/test/file-system';
import { manipulator, resetMocks } from '@/test/mocks';
import { sweepPhotoCaches } from './photo-store';

const ORIGINAL = 'file:///caches/ImagePicker/a.jpeg';
const COPY = 'file:///caches/ImageManipulator/b.jpg';
const OTHER = 'file:///caches/http/c';
const put = (...uris: string[]) => uris.forEach((uri) => files.set(uri, { modificationTime: Date.now() }));

beforeEach(() => resetMocks());

describe('the camera’s and the manipulator’s caches: no photo left behind', () => {
  it('swept: the originals and the copies, nothing else of the caches', () => {
    put(ORIGINAL, COPY, OTHER);
    sweepPhotoCaches();
    expect([...files.keys()]).toEqual([OTHER]);
  });

  it('when the app starts — killed before the photo was queued', () => {
    put(ORIGINAL, COPY);
    jest.isolateModules(() => {
      jest.requireActual('@/app/_layout');
    });
    expect([...files.keys()]).toEqual([]);
  });

  it('on signing out and on moving to another company; a session that only expired leaves them to the next start', () => {
    put(ORIGINAL, COPY);
    sessionEnded('expired', 'u1', () => undefined);
    expect(files.size).toBe(2);
    sessionEnded('signed-out', 'u1', () => undefined);
    expect(files.size).toBe(0);
    put(ORIGINAL, COPY);
    sessionSwitched('u1', () => undefined);
    expect(files.size).toBe(0);
  });

  it('the account not left meanwhile: the copy stays, for its screen', async () => {
    put(ORIGINAL);
    const made = await preparePhoto({ uri: ORIGINAL });
    expect([...files.keys()]).toEqual([made.uri]);
  });

  it('never the one being made ready — its copy, made once the account is left, goes', async () => {
    put(ORIGINAL, COPY);
    let finish = () => {};
    manipulator.manipulateAsync.mockImplementationOnce((uri: string) => new Promise((resolve) => (finish = () => {
      put(`${uri}.jpeg`);
      resolve({ uri: `${uri}.jpeg`, width: 0, height: 0 });
    })));
    const made = preparePhoto({ uri: ORIGINAL });
    sweepPhotoCaches();
    expect([...files.keys()]).toEqual([ORIGINAL]);
    finish();
    await made;
    expect(files.has(`${ORIGINAL}.jpeg`)).toBe(false);
    // Done: its original goes, and nothing is held from the next sweep.
    put(ORIGINAL);
    sweepPhotoCaches();
    expect(files.size).toBe(0);
  });
});
