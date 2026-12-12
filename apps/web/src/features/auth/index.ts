/**
 * The authentication feature's public surface.
 *
 * `api/auth.api.ts` and the session context's internals stay private. What a
 * route or another feature is allowed to know is here: who is signed in, what
 * they may do, and the three screens that get them there.
 */

export { SessionProvider, useSession } from './model/session-provider';
export { useSaveLocale } from './model/use-save-locale';
export { useOutsideParty } from './model/use-outside-party';
export {
  MY_ACCESS_KEY,
  useAccessGrant,
  useAccessSettled,
  useAccountTitle,
  useEveryPermission,
  useIsAdministrator,
  useAllows,
  usePermission,
  usePermissionEverywhere,
  usePermissions,
} from './model/use-permissions';

export { Can } from './ui/can';
export { OtherAccountNotice } from './ui/other-account-notice';
export { RequireSession } from './ui/require-session';
export { UserMenu } from './ui/user-menu';
export { LoginForm } from './ui/login-form';
export { DemoEntry } from './ui/demo-entry';
export { InvitationForm } from './ui/invitation-form';
export { InvitationFromLink } from './ui/invitation-from-link';
export { CompanySwitcher } from './ui/company-switcher';
export { ChangePasswordPage } from './ui/change-password-page';
