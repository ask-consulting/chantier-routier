/**
 * The subcontracts feature's public surface (docs/35, step 3). Everything
 * else is private: `@/features/subcontracts/*` is a forbidden import path.
 */

export { ForgetContracts } from './ui/forget-contracts';
export { Subcontracts } from './ui/subcontracts';
export { SUBCONTRACTS_READY } from './model/ready';
