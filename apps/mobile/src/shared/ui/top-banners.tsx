import { createContext, useCallback, useContext, useId, useLayoutEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/shared/theme/use-colors';

type Mark = (id: string, shown: boolean) => void;
const Shown = createContext<Mark | null>(null);

/**
 * The banners above every screen, under one top margin: the status bar's,
 * taken once by whichever banners are shown — and not at all when none is,
 * so the screens start where they always did. Each banner says it is shown
 * with `useShownOnTop`.
 */
export function TopBanners({ alsoShown = false, children }: { alsoShown?: boolean; children: ReactNode }) {
  const colors = useColors();
  const { top } = useSafeAreaInsets();
  const [shown, setShown] = useState<ReadonlySet<string>>(() => new Set());
  const mark = useCallback<Mark>((id, on) => {
    setShown((before) => {
      if (before.has(id) === on) {
        return before;
      }
      const after = new Set(before);
      if (on) {
        after.add(id);
      } else {
        after.delete(id);
      }
      return after;
    });
  }, []);
  const any = alsoShown || shown.size > 0;
  return (
    <Shown.Provider value={mark}>
      <View testID="top-banners" style={{ paddingTop: any ? top : 0, backgroundColor: any ? colors.signalSubtle : undefined }}>
        {children}
      </View>
    </Shown.Provider>
  );
}

/** A banner says whether it is shown: before it is painted, so the margin never comes a frame late. */
export function useShownOnTop(shown: boolean) {
  const mark = useContext(Shown);
  const id = useId();
  useLayoutEffect(() => {
    if (!mark) {
      return;
    }
    mark(id, shown);
    return () => mark(id, false);
  }, [mark, id, shown]);
}
