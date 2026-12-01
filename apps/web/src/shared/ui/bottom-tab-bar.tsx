'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ComponentType, ReactNode, SVGProps } from 'react';
import { cn } from '@/shared/lib/cn';

/**
 * The navigation of a phone: five places under the thumb, always visible.
 *
 * It replaces the drawer below `lg`. A drawer hides the destinations behind a
 * button, which is fine for an office tool opened twice a day and wrong for one
 * used standing on a worksite with one hand: every trip costs two taps and a
 * look. Here, every trip is one tap, and where you are is always on screen.
 *
 * **The action sits in the middle.** Whatever the product wants people to do
 * most — post a photo, clock the team in — gets the centre slot and a bigger
 * target, handed in as `action`. The bar knows no domain: the items and the
 * action come from the route that composes it.
 *
 * Hidden from `lg` up, where the side rail carries the same destinations.
 */
export interface BottomTabItem {
  href: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
}

export interface BottomTabBarProps {
  /** Accessible name of the `<nav>`. */
  label: string;
  /** Four is the number that leaves room for the action; more would not fit a 360px screen. */
  items: readonly BottomTabItem[];
  /** The centre button. Placed after the first half of `items`. */
  action?: ReactNode;
}

/** `/` only matches itself — otherwise it would prefix every path and always look current. */
export function isCurrentPath(pathname: string, href: string): boolean {
  return pathname === href || (href !== '/' && pathname.startsWith(`${href}/`));
}

export function BottomTabBar({ label, items, action }: BottomTabBarProps) {
  const pathname = usePathname();
  const half = Math.ceil(items.length / 2);

  const tab = ({ href, label: text, icon: Icon }: BottomTabItem) => {
    const current = isCurrentPath(pathname, href);
    return (
      <Link
        key={href}
        href={href}
        aria-current={current ? 'page' : undefined}
        className={cn(
          'flex h-14 flex-col items-center justify-center gap-0.5 text-2xs font-semibold transition-colors',
          current ? 'text-primary' : 'text-fg-muted hover:text-fg',
        )}
      >
        <Icon className="size-6" aria-hidden />
        {text}
      </Link>
    );
  };

  return (
    <nav
      aria-label={label}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface-raised pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <div
        className="mx-auto grid max-w-lg items-center"
        style={{ gridTemplateColumns: `repeat(${items.length + (action ? 1 : 0)}, minmax(0, 1fr))` }}
      >
        {items.slice(0, half).map(tab)}
        {action && <div className="grid place-items-center">{action}</div>}
        {items.slice(half).map(tab)}
      </div>
    </nav>
  );
}
