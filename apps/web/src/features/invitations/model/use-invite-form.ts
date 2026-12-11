'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useCallback, useEffect, useMemo } from 'react';
import { useLocale } from 'next-intl';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { carriesCompanyPrivilege, Locale, needsWorksite, UserRole, type IAccessProfile } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { useIsAdministrator } from '@/features/auth';
import { useCreateInvitation, useProfiles } from '../api/invitation.queries';

/**
 * Why an invitation was refused, as a key under `invitations.*`.
 *
 * A key rather than a sentence, like `use-login-form`: the hook decides *what
 * happened*, the component decides *how it reads*. Returning translated text
 * would drag wording into a layer meant to hold none — and would make this
 * untestable without a translation provider.
 */
export type InviteErrorKey = 'emailAlreadyUsed' | 'roleWithoutProfile' | 'invalidInput' | 'unknown';

/**
 * Per-field messages are keys under `form.errors.*` — the same namespace the
 * password rules already live in — so any form gets the same two words for
 * "empty" and "not an email" instead of inventing its own.
 */
const inviteSchema = z.object({
  email: z.string().trim().min(1, 'required').email('invalidEmail'),
  firstName: z.string().trim().min(1, 'required'),
  lastName: z.string().trim().min(1, 'required'),
  profileId: z.string().min(1, 'required'),
  allWorksites: z.boolean(),
  worksiteIds: z.array(z.string()),
  locale: z.nativeEnum(Locale),
});

export type InviteFormValues = z.infer<typeof inviteSchema>;

const EMPTY: InviteFormValues = {
  email: '',
  firstName: '',
  lastName: '',
  // Chosen once the profiles are read: the first that is not the administrator's.
  // An admin created by a slip of the wheel is a security problem.
  profileId: '',
  allWorksites: false,
  worksiteIds: [],
  locale: Locale.FRENCH,
};

/**
 * The role an account still carries, from its profile: what a base profile was
 * made from, administrator for the administrator's, and the narrowest otherwise.
 * The accesses sent with it are what decides; the role only names the account.
 */
export function roleFor(profile: IAccessProfile | undefined): UserRole {
  // `worker` stays the role of a profile of the company's own: the role grants
  // nothing (#693), the access sent with it does — and one always goes, the
  // profile being required to send (`inviteSchema`).
  if (profile?.isAdmin) {
    return UserRole.ADMIN;
  }
  return profile?.baseKey ?? UserRole.WORKER;
}

/**
 * The invite form's state, its submission, and what comes back.
 *
 * **The link is kept after success**, because the API hands it over exactly
 * once — only its hash is stored. The mail is on its way, but a mail can bounce
 * or land in spam, and an admin standing next to the person is entitled to pass
 * the link on directly. Losing it silently would be losing the one copy.
 *
 * **Two validation layers, deliberately not one.** `isComplete` is the same
 * "is it filled in" check the button always used — synchronous, so the button
 * enables the instant the last field is typed rather than a tick later. The
 * zod schema runs alongside it on every change and is what fills `errors` —
 * shape, not just presence, and only the API can tell address uniqueness apart
 * from either.
 */
/** `open`: the profiles are read once the form is shown, not with the list behind it. */
/** The screen's language as the account's: the invitation is written in it unless changed — never French by default on an Arabic screen. */
const accountLocale = (screen: string): Locale => (Object.values(Locale) as string[]).includes(screen) ? (screen as Locale) : Locale.FRENCH;

export function useInviteForm(open = true) {
  const screenLocale = accountLocale(useLocale());
  const create = useCreateInvitation();
  const fetched = useProfiles(open);
  const administrator = useIsAdministrator();
  // What this account may give: an administrator, every profile; anybody else,
  // none that makes an administrator or changes the company (the project
  // lead's base profile among them). The API refuses the same.
  // Never the old base « Ouvrier » (`worker`): a worker has no account (PO,
  // 2026-12-11) — the profile stays in the companies made before, until the
  // data migration, but is never given again.
  const offered = useMemo(
    () =>
      fetched.data
        ?.filter((profile) => profile.baseKey !== UserRole.WORKER)
        .filter((profile) => administrator || (!profile.isAdmin && !carriesCompanyPrivilege(profile.permissions))),
    [administrator, fetched.data],
  );
  const profiles = { ...fetched, data: offered };
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset: resetFields,
    formState: { errors },
  } = useForm<InviteFormValues>({
    resolver: zodResolver(inviteSchema),
    mode: 'onChange',
    defaultValues: { ...EMPTY, locale: screenLocale },
  });

  const values = watch();
  const chosen = profiles.data?.find((profile) => profile.id === values.profileId);
  // A profile that works on worksites, on none: the person could act nowhere.
  const missingWorksite = chosen ? needsWorksite(chosen.permissions, values) : false;
  const isComplete =
    !missingWorksite &&
    values.email.trim().length > 0 &&
    values.firstName.trim().length > 0 &&
    values.lastName.trim().length > 0 &&
    values.profileId.length > 0;

  // Never the administrator's by default — with only that one, the choice is left to the reader.
  const firstProfile = profiles.data?.find((profile) => !profile.isAdmin)?.id;
  // A profile chosen and no longer offered — the inviter no longer an
  // administrator while the form is open, say — goes back to the first offered:
  // the form never sends what it does not show (the API refuses it anyway).
  const loaded = profiles.data !== undefined;
  const stillOffered = profiles.data?.some((profile) => profile.id === values.profileId) ?? true;
  // Only a real change is written: nothing offered and nothing chosen stays so, never a loop.
  const target = values.profileId && stillOffered ? values.profileId : (firstProfile ?? '');
  useEffect(() => {
    if (loaded && target !== values.profileId) {
      setValue('profileId', target, { shouldValidate: true });
    }
  }, [loaded, target, values.profileId, setValue]);

  // The refusal was about what was in the boxes; the moment one changes, it is
  // stale. Leaving it up makes the form look broken while it is being fixed.
  useEffect(() => {
    const subscription = watch(() => create.reset());
    return () => subscription.unsubscribe();
  }, [watch, create]);

  const reset = useCallback(() => {
    resetFields({ ...EMPTY, locale: screenLocale, profileId: firstProfile ?? '' });
    create.reset();
  }, [create, resetFields, firstProfile, screenLocale]);

  const toggleWorksite = (id: string) =>
    setValue(
      'worksiteIds',
      values.worksiteIds.includes(id)
        ? values.worksiteIds.filter((worksiteId) => worksiteId !== id)
        : [...values.worksiteIds, id],
    );

  const submit = handleSubmit(async (submitted) => {
    // `mutateAsync` rejects on failure; the mutation's own `error` is what the
    // form reads, so the rejection itself has nowhere useful to go.
    await create
      .mutateAsync({
        email: submitted.email.trim(),
        firstName: submitted.firstName.trim(),
        lastName: submitted.lastName.trim(),
        role: roleFor(profiles.data?.find((profile) => profile.id === submitted.profileId)),
        locale: submitted.locale,
        accesses: [
          {
            profileId: submitted.profileId,
            allWorksites: submitted.allWorksites,
            worksiteIds: submitted.allWorksites ? [] : submitted.worksiteIds,
          },
        ],
      })
      .catch(() => undefined);
  });

  return {
    register,
    errors,
    profiles: profiles.data ?? [],
    allWorksites: values.allWorksites,
    missingWorksite,
    worksiteIds: values.worksiteIds,
    setAllWorksites: (all: boolean) => setValue('allWorksites', all),
    toggleWorksite,
    reset,
    submit,
    isComplete,
    pending: create.isPending,
    error: create.error ? toErrorKey(create.error) : null,
    /** Non-null once it worked: the account, and the link, shown once. */
    issued: create.data ?? null,
  };
}

function toErrorKey(caught: unknown): InviteErrorKey {
  if (!(caught instanceof ApiError)) {
    return 'unknown';
  }
  // 409 is the one an admin can act on — the address already belongs to an
  // account, here or in another organization, and the API deliberately does not
  // say which. Everything else is either a typo (400) or not their problem.
  if (caught.status === 409) {
    return 'emailAlreadyUsed';
  }
  // A role with no base profile and no access (#693): said as such, never « a field is wrong ».
  if (caught.fields?.some((field) => field.code === 'access.errors.roleWithoutProfile')) {
    return 'roleWithoutProfile';
  }
  return caught.status === 400 ? 'invalidInput' : 'unknown';
}
