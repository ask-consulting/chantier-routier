'use client';

import type { ReactNode } from 'react';
import { OtherAccountNotice } from '@/features/auth';
import { AppHeader } from './app-header';
import { AppSidebar } from './app-sidebar';

/**
 * The rail, the header and the page's column.
 *
 * A client component for the first paint: the page comes from the server in
 * pieces, and may not have arrived when React reaches `<main>`. With that piece
 * as its direct child, React 19.2 starts `<main>` again from inside it, finds
 * another element, and draws the whole page anew (error #418; mended by
 * facebook/react#35494). Taken by `Page`, a component and not an element, the
 * wait starts again at no cost. Kept here, not in the layout: there, `Page`
 * itself would be one of the pieces.
 */
export function AppFrame({ sidebarCollapsed, children }: { sidebarCollapsed: boolean; children: ReactNode }) {
  return (
    // The rail is the first child of the row, so `dir="rtl"` puts it on the right without a single directional class.
    <div className="flex min-h-screen">
      <AppSidebar defaultCollapsed={sidebarCollapsed} />
      {/* `min-w-0`: without it a wide table stretches this column and
        * pushes the rail off-screen instead of scrolling inside itself. */}
      <div className="flex min-w-0 flex-1 flex-col">
        <AppHeader />
        {/* `pb-28` below `lg`: the tab bar is fixed over the bottom of
          * the page, and the last card must scroll clear of it. */}
        <main className="mx-auto w-full max-w-content px-gutter pt-section pb-28 lg:px-gutter-lg lg:pb-section">
          <OtherAccountNotice />
          <Page>{children}</Page>
        </main>
      </div>
    </div>
  );
}

function Page({ children }: { children: ReactNode }) {
  return children;
}
