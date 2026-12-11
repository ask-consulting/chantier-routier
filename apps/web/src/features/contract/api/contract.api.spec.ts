import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiClient } from '@/shared/api/http-client';
import { createContractItem, fetchContractItems, fetchContractSections } from './contract.api';

/** A worksite id is written into the path encoded: never a second segment, never a query. */
let api: MockAdapter;
beforeEach(() => {
  api = new MockAdapter(apiClient);
  api.onAny().reply(200, []);
});
afterEach(() => api.restore());

describe('the worksite id in the contract paths', () => {
  it('is encoded when reading the items, their chapters, and creating one', async () => {
    const odd = 'ws/../x?y';
    await fetchContractItems(odd);
    await fetchContractSections(odd);
    await createContractItem(odd, {} as Parameters<typeof createContractItem>[1]);
    expect(api.history.get.map((request) => request.url)).toEqual([
      '/worksites/ws%2F..%2Fx%3Fy/contract-items',
      '/worksites/ws%2F..%2Fx%3Fy/contract-sections',
    ]);
    expect(api.history.post.map((request) => request.url)).toEqual(['/worksites/ws%2F..%2Fx%3Fy/contract-items']);
  });
});
