/**
 * The worksite's activity feed on the home page (docs/26): open since the API
 * answers `GET /worksites/:id/activity` (#592). Open, it replaces the demo
 * everywhere: the made-up feed, its posts, « Publier », the bell and the
 * notifications are taken out — nothing invented is shown (docs/26).
 * To merge only once the API is deployed on dev, the same day as the mobile's.
 */
export const ACTIVITY_FEED_READY = true as boolean;
