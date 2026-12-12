import { createRequire } from 'node:module';
import { lazy, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppFrame } from './app-frame';

vi.mock('@/features/auth', () => ({ OtherAccountNotice: () => null }));
vi.mock('./app-header', () => ({ AppHeader: () => <header>Chantia</header> }));
vi.mock('./app-sidebar', () => ({ AppSidebar: () => <nav>Menu</nav> }));

/** The React that Next serves the pages with, not the one installed here: it alone has the fault. */
const react = createRequire(import.meta.url)('next/dist/compiled/react') as typeof import('react');
const { hydrateRoot } = createRequire(import.meta.url)('next/dist/compiled/react-dom/client') as typeof import('react-dom/client');

const PAGE = <div>Le chantier</div>;

/** As the server sends a page: a piece standing where a child goes, there just after React asked for it. */
const late = () => lazy(() => Promise.resolve({ default: PAGE as never })) as unknown as ReactNode;

describe('the frame around every page, first shown just before its page arrives', () => {
  afterEach(() => document.body.replaceChildren());

  const open = async (frame: (children: ReactNode) => ReactNode) => {
    const box = document.createElement('div');
    box.innerHTML = renderToString(frame(PAGE));
    document.body.append(box);
    const shown = box.querySelector('main');
    const redrawn: string[] = [];
    let root!: ReturnType<typeof hydrateRoot>;
    // In a transition, as Next starts a page.
    react.startTransition(() => {
      root = hydrateRoot(box, frame(late()), { onRecoverableError: (error) => redrawn.push(String(error)) });
    });
    await vi.waitFor(() => expect(Object.keys(box.querySelector('main')!).some((key) => key.startsWith('__reactFiber'))).toBe(true));
    const kept = box.querySelector('main') === shown;
    expect(box.textContent).toContain('Le chantier');
    root.unmount();
    return { kept, redrawn };
  };

  it('keeps what the server sent, and draws nothing again', async () => {
    expect(await open((children) => <AppFrame sidebarCollapsed={false}>{children}</AppFrame>)).toEqual({ kept: true, redrawn: [] });
  });

  it('would not, with the page straight under <main>: once it does, `Page` in the frame can go', async () => {
    const { kept, redrawn } = await open((children) => <main>{children}</main>);
    expect(kept).toBe(false);
    expect(redrawn).toEqual([expect.stringMatching(/[Hh]ydrat/)]);
  });
});
