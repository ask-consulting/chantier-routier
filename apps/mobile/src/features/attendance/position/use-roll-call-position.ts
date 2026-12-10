import type { IAttendancePosition } from '@chantia/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { ROLL_CALL_POSITION_READY } from './ready';
import { readPosition } from './read-position';

/**
 * The roll call's position, read ahead so that the validation never waits:
 * on the screen's opening when the permission is already given, or when the
 * site manager taps « Valider » — the first time, the system asks then. At
 * the confirmation, what is ready goes, or `null`.
 *
 * `undefined` while the switch is off: the validation is sent as before.
 * Nothing of it is kept: it lives in this screen's memory only.
 */
export function useRollCallPosition(validates: boolean): { position: IAttendancePosition | null | undefined; prepare: () => void } {
  const [position, setPosition] = useState<IAttendancePosition | null>(null);
  const reading = useRef(false);
  const read = useCallback(async (ask: boolean) => {
    if (!ROLL_CALL_POSITION_READY || reading.current) {
      return;
    }
    reading.current = true;
    try {
      const read = await readPosition(ask, Platform.OS);
      if (read) {
        setPosition(read);
      }
    } finally {
      reading.current = false;
    }
  }, []);
  useEffect(() => {
    if (validates) {
      void read(false);
    }
  }, [validates, read]);
  return { position: ROLL_CALL_POSITION_READY ? position : undefined, prepare: () => void read(true) };
}
