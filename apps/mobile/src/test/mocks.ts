/**
 * What every screen test stubs: navigation, and the phone's camera.
 *
 * `router` is the one object screens navigate with; recording its calls is how
 * a test checks that « Commenter » goes to the conversation. The picker is
 * replaced so a test decides what the « camera » returns.
 */
export const router = { push: jest.fn(), back: jest.fn(), setParams: jest.fn() };

export const picked: { photos: { uri: string; name: string }[] } = { photos: [] };

export function resetMocks() {
  router.push.mockReset();
  router.back.mockReset();
  router.setParams.mockReset();
  picked.photos = [];
}
