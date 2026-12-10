/** See zip-layout.cjs: plain CommonJS, also loaded by the bounded child by its path. */
export declare class Refused extends Error {}

/** A part of a zip as its central index lists it: what is read of it, and only that. */
export interface ZipEntry {
  name: string;
  method: number;
  flags: number;
  crc: number;
  compressedSize: number;
  size: number;
  /** Where its local header lies. */
  local: number;
  /** Where its data starts, once its local header was checked. */
  data: number;
}

export declare function zipIndex(bytes: Buffer, options: { entries: number }): Map<string, ZipEntry>;
