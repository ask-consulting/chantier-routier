import { describe, expect, it } from 'vitest';
import { deviceOf } from './device';

describe('deviceOf', () => {
  it.each([
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'chrome', 'windows'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0', 'edge', 'windows'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15', 'safari', 'macos'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1', 'safari', 'ios'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1', 'chrome', 'ios'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0', 'firefox', 'linux'],
    ['Mozilla/5.0 (Linux; Android 14; SM-A546B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36', 'chrome', 'android'],
    ['okhttp/4.12.0', 'chantia', 'android'],
    ['Chantia/1.0 CFNetwork/1494.0.7 Darwin/23.4.0', 'chantia', 'ios'],
  ])('%s', (userAgent, client, system) => {
    expect(deviceOf(userAgent)).toEqual({ client, system });
  });

  it('knows nothing of what is not in its list — never words of the client', () => {
    expect(deviceOf(null)).toEqual({ client: null, system: null });
    expect(deviceOf('curl/8.5.0')).toEqual({ client: null, system: null });
    expect(deviceOf('Votre compte est bloqué, appelez le 99 999 999')).toEqual({ client: null, system: null });
  });

  it('reads no further than a real user agent goes', () => {
    expect(deviceOf(`${'x'.repeat(600)} Firefox/133.0`)).toEqual({ client: null, system: null });
  });
});
