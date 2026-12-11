import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/shared/api/http-client';

const saved = vi.hoisted(() => ({ calls: [] as { blob: Blob; name: string }[] }));
vi.mock('@/shared/lib/save-blob', () => ({ saveBlob: (blob: Blob, name: string) => saved.calls.push({ blob, name }) }));
import { useExportPayrollMonth } from './payroll.queries';

let api: MockAdapter;
beforeEach(() => {
  saved.calls = [];
  api = new MockAdapter(apiClient);
});
afterEach(() => api.restore());

const hook = (month: string) => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useExportPayrollMonth(month), { wrapper });
};

describe('the export, as a mutation (docs/34 §5: nothing kept)', () => {
  it('saves the file and keeps nothing of it: the mutation’s data stays empty', async () => {
    api.onGet('/payroll/2026-11/export.csv').reply(200, new Blob(['Nom;Net'], { type: 'text/csv' }));
    const { result } = hook('2026-11');
    await expect(result.current.mutateAsync()).resolves.toBeUndefined();
    expect(saved.calls.map((call) => call.name)).toEqual(['paie-2026-11.csv']);
    expect(result.current.data).toBeUndefined();
  });

  it('asks nothing and saves nothing for a month that is not one', async () => {
    const { result } = hook('2026-11/../../x');
    await expect(result.current.mutateAsync()).rejects.toBeInstanceOf(RangeError);
    expect(api.history.get).toHaveLength(0);
    expect(saved.calls).toHaveLength(0);
  });
});
