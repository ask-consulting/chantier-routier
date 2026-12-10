/** See office-relations.cjs: plain CommonJS, loaded by the bounded child by its path. */
export declare class Refused extends Error {}

/** Each `Relationship` element's attributes, names in lower case, values as written. `work.steps`: the characters looked at. */
export declare function relationTags(xml: string, work?: { steps: number }): Map<string, string>[];
