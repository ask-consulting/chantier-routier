/** See cfb.cjs: plain CommonJS, also loaded by the bounded child by its path. */
export declare class Refused extends Error {
  readonly reason: 'unreadable' | 'macros' | 'encrypted';
}
export declare function wordDocumentOf(bytes: Buffer, options?: { limit?: number; entries?: number; work?: { steps: number } }): { word: Buffer; table: Buffer };
export declare function isWordDocument(bytes: Buffer): boolean;
