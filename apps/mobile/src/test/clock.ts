const REAL_TIMERS = ['setTimeout', 'setInterval', 'setImmediate', 'clearTimeout', 'clearInterval', 'clearImmediate', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'performance', 'hrtime'] as const;

/**
 * The clock held at one instant, the timers left real: for a test that looks
 * for a time the screen read by itself — else the minute may turn between the
 * two. Given back with `jest.useRealTimers()`.
 */
export const holdClock = (now: Date) => void jest.useFakeTimers({ now, doNotFake: [...REAL_TIMERS] });
