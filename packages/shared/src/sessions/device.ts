/**
 * « Mes appareils » (my devices): what a session's device is, read from the
 * user agent the client sent — through a closed list of patterns only. The
 * user agent is text a client chose: nothing of it is ever shown as it is, so
 * a crafted one shows as an unknown device, never as words of its own.
 */
export const DEVICE_CLIENTS = ['chantia', 'edge', 'firefox', 'chrome', 'safari'] as const;
export type DeviceClient = (typeof DEVICE_CLIENTS)[number];

export const DEVICE_SYSTEMS = ['android', 'ios', 'windows', 'macos', 'linux'] as const;
export type DeviceSystem = (typeof DEVICE_SYSTEMS)[number];

export interface DeviceKind {
  /** Null: none of the list — « Appareil inconnu ». */
  client: DeviceClient | null;
  system: DeviceSystem | null;
}

/** Longer than any real user agent: what is past it is not read. */
const MAX_READ = 512;

/** First match wins: Edge says Chrome and Safari too, Chrome says Safari. */
const CLIENTS: readonly [DeviceClient, RegExp][] = [
  // The app (it names itself), or the HTTP stacks its requests go through.
  ['chantia', /^Chantia\/|^okhttp\/|\bCFNetwork\//],
  ['edge', /\bEdg(?:e|A|iOS)?\//],
  ['firefox', /\b(?:Firefox|FxiOS)\//],
  ['chrome', /\b(?:Chrome|CriOS)\//],
  ['safari', /\bVersion\/[\d.]+.*\bSafari\//],
];

const SYSTEMS: readonly [DeviceSystem, RegExp][] = [
  ['android', /\bAndroid\b|^okhttp\//],
  ['ios', /\b(?:iPhone|iPad|iPod)\b|\bCFNetwork\/|\(ios\)/],
  ['windows', /\bWindows NT\b/],
  ['macos', /\bMacintosh\b|\bMac OS X\b/],
  ['linux', /\bLinux\b|\bX11\b/],
];

export function deviceOf(userAgent: string | null | undefined): DeviceKind {
  const text = (userAgent ?? '').slice(0, MAX_READ);
  const client = CLIENTS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
  const system = SYSTEMS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
  return { client, system };
}
