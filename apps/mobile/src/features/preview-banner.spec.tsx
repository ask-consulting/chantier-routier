import { render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { resetMocks } from '@/test/mocks';
import { DeliveryScreen } from './deliveries/ui/delivery-screen';
import { ExpenseScreen } from './expenses/ui/expense-screen';
import { FeedScreen } from './feed/ui/feed-screen';
import { PostScreen } from './feed/ui/post-screen';
import { PublishScreen } from './feed/ui/publish-screen';
import { NotificationsScreen } from './notifications/ui/notifications-screen';
import { MemberScreen } from './team/ui/member-screen';
import { TeamScreen } from './team/ui/team-screen';
import { WorksiteScreen } from './worksites/ui/worksite-screen';
import { WorksitesScreen } from './worksites/ui/worksites-screen';

beforeEach(resetMocks);

/**
 * Every business screen not yet wired to the API says so at its top, in the
 * same words: a real account must never take a made-up figure for its own.
 * Each line goes when its screen is wired — and with it, its banner.
 */
describe.each<[string, () => ReactElement]>([
  ['the feed', () => <FeedScreen />],
  ['a post', () => <PostScreen id="p1" />],
  ['publishing', () => <PublishScreen />],
  ['the worksites', () => <WorksitesScreen />],
  ['a worksite', () => <WorksiteScreen id="oliviers" />],
  ['the team', () => <TeamScreen />],
  ['a worker', () => <MemberScreen id="w3" />],
  ['an expense', () => <ExpenseScreen />],
  ['a delivery', () => <DeliveryScreen />],
  ['the notifications', () => <NotificationsScreen />],
])('%s, not yet wired to the API', (_name, screenOf) => {
  it('shows « Aperçu — données fictives » at its top', async () => {
    await render(screenOf());
    expect(screen.getByTestId('preview-banner')).toBeTruthy();
    expect(screen.getByText('Aperçu — données fictives')).toBeTruthy();
  });
});
