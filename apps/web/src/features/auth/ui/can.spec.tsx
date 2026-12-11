import { cleanup, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseGrant, grantedPermissions, Permission, UserRole, type IAccessGrant } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { MY_ACCESS_KEY, useAccessSettled, useAccountTitle, usePermission } from '../model/use-permissions';
import { Can } from './can';

/**
 * `Can` and the permission hooks under it — mocked in every screen's tests,
 * so pinned here once against the real role matrix. The rule worth the most:
 * several permissions means **all** of them, which is what keeps a manager
 * without `budget:manage` from the fleet's write buttons.
 */

let session: { user: { id: string; role: UserRole } | null } = { user: null };
vi.mock('../model/session-provider', () => ({
  useSession: () => session,
}));

let api: MockAdapter;
/** What `/me/access` answers: by default, the base profile of the role on every worksite. */
let grant: IAccessGrant | null = null;
beforeEach(() => {
  api = new MockAdapter(apiClient);
  api.onGet('/me/access').reply(() => {
    const answer = grant ?? baseGrant(session.user?.role ?? UserRole.WORKER, 'all');
    return [200, { ...answer, permissions: grantedPermissions(answer) }];
  });
});
afterEach(() => {
  api.restore();
  cleanup();
  session = { user: null };
  grant = null;
});

function signedInAs(role: UserRole): void {
  session = { user: { id: 'u', role } };
}

describe('Can', () => {
  it('on a worksite, shows its children only where the permission is held — not for a right held on another worksite', async () => {
    signedInAs(UserRole.FOREMAN);
    grant = baseGrant(UserRole.FOREMAN, ['ws-a']);
    renderWithProviders(
      <>
        <Can permission={Permission.EXPENSE_RECORD} worksiteId="ws-a">
          <span>here</span>
        </Can>
        <Can permission={Permission.EXPENSE_RECORD} worksiteId="ws-b" fallback={<span>not here</span>}>
          <span>there</span>
        </Can>
      </>,
    );

    expect(await screen.findByText('here')).toBeTruthy();
    expect(screen.getByText('not here')).toBeTruthy();
    expect(screen.queryByText('there')).toBeNull();
  });

  it('shows its children to a role holding the permission', () => {
    signedInAs(UserRole.SITE_MANAGER);
    renderWithProviders(<Can permission={Permission.CLIENT_MANAGE}>edit</Can>);

    expect(screen.getByText('edit')).toBeTruthy();
  });

  it('hides them from a role without it, or shows the fallback', () => {
    signedInAs(UserRole.FOREMAN);
    renderWithProviders(
      <Can permission={Permission.CLIENT_MANAGE} fallback="read only">
        edit
      </Can>,
    );

    expect(screen.queryByText('edit')).toBeNull();
    expect(screen.getByText('read only')).toBeTruthy();
  });

  it('requires every permission of a list', () => {
    signedInAs(UserRole.FOREMAN);
    renderWithProviders(
      <>
        <Can permission={[Permission.EQUIPMENT_READ, Permission.BUDGET_READ]}>money</Can>
        <Can permission={[Permission.EQUIPMENT_READ, Permission.WORKSITE_READ]}>fleet</Can>
      </>,
    );

    expect(screen.queryByText('money')).toBeNull();
    expect(screen.getByText('fleet')).toBeTruthy();
  });

  it('shows nothing to nobody', () => {
    renderWithProviders(<Can permission={Permission.WORKSITE_READ}>anything</Can>);

    expect(screen.queryByText('anything')).toBeNull();
    expect(api.history.get).toHaveLength(0);
  });

  it('follows the profiles the administrator gave, once they are read', async () => {
    signedInAs(UserRole.FOREMAN);
    // A foreman by role, made secretary by profile: clients, and no roll call.
    grant = {
      accesses: [{ permissions: [Permission.CLIENT_MANAGE], allWorksites: false, worksiteIds: [] }],
    };
    renderWithProviders(
      <>
        <Can permission={Permission.CLIENT_MANAGE}>clients</Can>
        <Can permission={Permission.TIMESHEET_MANAGE}>roll call</Can>
      </>,
    );

    expect(await screen.findByText('clients')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('roll call')).toBeNull());
  });
});

describe('usePermission on a worksite', () => {
  function Probe({ worksiteId }: { worksiteId?: string }) {
    return <p>{usePermission(Permission.TIMESHEET_MANAGE, worksiteId) ? 'yes' : 'no'}</p>;
  }

  it('answers for that worksite once the accesses are read', async () => {
    signedInAs(UserRole.FOREMAN);
    grant = baseGrant(UserRole.FOREMAN, ['A']);
    renderWithProviders(
      <>
        <Probe worksiteId="A" />
        <Probe worksiteId="B" />
        <Probe />
      </>,
    );

    await waitFor(() =>
      expect(screen.getAllByText(/yes|no/).map((node) => node.textContent)).toEqual(['yes', 'no', 'yes']),
    );
  });
});

describe('useAccountTitle', () => {
  function Title() {
    return <p>{useAccountTitle('Chef de chantier (rôle)')}</p>;
  }

  it('names the account by its profiles once read, by its role until then', async () => {
    signedInAs(UserRole.FOREMAN);
    grant = {
      accesses: [
        { permissions: [], allWorksites: false, worksiteIds: ['A'], profileName: 'Chef de projet' },
        { permissions: [], allWorksites: true, worksiteIds: [], profileName: 'Secrétaire' },
      ],
    };
    renderWithProviders(<Title />);

    expect(screen.getByText('Chef de chantier (rôle)')).toBeTruthy();
    expect(await screen.findByText('Chef de projet · Secrétaire')).toBeTruthy();
  });
});

describe('useAccessSettled', () => {
  function Settled() {
    return <span>{useAccessSettled() ? 'settled' : 'reading'}</span>;
  }

  it('false until the rights are read, false again while they are read anew (a focus back), true once answered — never true signed out', async () => {
    signedInAs(UserRole.FOREMAN);
    let answer: (() => void) | null = null;
    const view = renderWithProviders(<Settled />);
    expect(screen.getByText('reading')).toBeTruthy();
    expect(await screen.findByText('settled')).toBeTruthy();
    // Read anew, the answer held back: not settled meanwhile, the grant kept or not.
    api.onGet('/me/access').reply(() => new Promise((resolve) => {
      answer = () => resolve([200, { ...baseGrant(UserRole.FOREMAN, 'all'), permissions: grantedPermissions(baseGrant(UserRole.FOREMAN, 'all')) }]);
    }));
    void view.queryClient.invalidateQueries({ queryKey: MY_ACCESS_KEY });
    expect(await screen.findByText('reading')).toBeTruthy();
    answer!();
    expect(await screen.findByText('settled')).toBeTruthy();
    cleanup();
    session = { user: null };
    renderWithProviders(<Settled />);
    expect(screen.getByText('reading')).toBeTruthy();
  });
});
