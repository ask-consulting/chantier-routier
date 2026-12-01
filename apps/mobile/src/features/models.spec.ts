import { describe, expect, it } from 'vitest';
import { POSTS, TEAM, WORKSITES } from '@/demo';
import { likeCount, postsFor } from './feed/model/feed';
import { markAll } from './team/model/team';
import { currentPhaseIndex, filterWorksites, sortByRisk } from './worksites/model/worksites';

describe('feed', () => {
  it("keeps every post, or one worksite's", () => {
    expect(postsFor(POSTS, null)).toHaveLength(POSTS.length);
    expect(postsFor(POSTS, 'villa').every((post) => post.worksiteId === 'villa')).toBe(true);
  });

  it("counts the reader's like", () => {
    expect(likeCount(POSTS[0]!, true)).toBe(POSTS[0]!.likes + 1);
  });

  it('only points at worksites that exist', () => {
    const ids = new Set(WORKSITES.map((worksite) => worksite.id));
    expect(POSTS.every((post) => ids.has(post.worksiteId))).toBe(true);
  });
});

describe('worksites', () => {
  it('puts the late ones first, then those to check', () => {
    expect(sortByRisk(WORKSITES).map((worksite) => worksite.health)).toEqual(['late', 'control', 'ok']);
  });

  it('filters by state and by a search on name, code or client', () => {
    expect(filterWorksites(WORKSITES, 'late', '')).toHaveLength(1);
    expect(filterWorksites(WORKSITES, 'all', 'batimed').map((worksite) => worksite.id)).toEqual(['rr117']);
    expect(filterWorksites(WORKSITES, 'all', 'VB-07')).toHaveLength(1);
    expect(filterWorksites(WORKSITES, 'ok', 'villa')).toHaveLength(0);
  });

  it('finds the phase under way, or the last when all are done', () => {
    expect(currentPhaseIndex({ phases: [{ label: 'a', progress: 100 }, { label: 'b', progress: 30 }] })).toBe(1);
    expect(currentPhaseIndex({ phases: [{ label: 'a', progress: 100 }] })).toBe(0);
    expect(currentPhaseIndex({ phases: [] })).toBe(0);
  });
});

describe('team', () => {
  it('marks everyone, or no one', () => {
    expect(markAll(TEAM, true).size).toBe(TEAM.length);
    expect(markAll(TEAM, false).size).toBe(0);
  });
});
