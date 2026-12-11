import { describe, it, expect } from 'vitest'
import { getTopPostsSchema, rankColumn, shapeSummary, shapeTopPost, type TopPostRow } from './top-posts.js'

const w = { favourites: 1, reblogs: 3, replies: 2 }

function row(p: Partial<TopPostRow>): TopPostRow {
  return {
    ap_id: 'https://skvip.lol/users/markus/statuses/1',
    url: 'https://skvip.lol/@markus/1',
    actor_ap_id: 'https://skvip.lol/users/markus',
    published_at: '2026-12-01T14:00:00Z',
    content_text: 'Hei',
    visibility: 'public',
    favourites: 0, reblogs: 0, replies: 0,
    peak_favourites: 0, peak_reblogs: 0, peak_replies: 0, peak_score: 0,
    ...p,
  }
}

describe('getTopPostsSchema', () => {
  it('ranks by score, ten posts, originals only by default', () => {
    const input = getTopPostsSchema.parse({})
    expect(input.sort_by).toBe('score')
    expect(input.limit).toBe(10)
    expect(input.exclude_replies).toBe(true)
    expect(input.object_types).toEqual(['Note', 'Question'])
  })

  it('refuses an unknown sort rather than ranking by something else', () => {
    expect(() => getTopPostsSchema.parse({ sort_by: 'views' })).toThrow()
  })
})

describe('rankColumn', () => {
  it('ranks on the peak, never the latest count', () => {
    expect(rankColumn('score')).toBe('peak_score')
    expect(rankColumn('favourites')).toBe('peak_favourites')
    expect(rankColumn('reblogs')).toBe('peak_reblogs')
    expect(rankColumn('replies')).toBe('peak_replies')
  })
})

describe('shapeTopPost', () => {
  it('scores the latest counts with the weights and keeps the peak beside them', () => {
    const p = shapeTopPost(row({
      favourites: '20', reblogs: 1, replies: 1,
      peak_favourites: 21, peak_reblogs: 1, peak_replies: 1, peak_score: '26',
    }), 1, w)
    expect(p).toMatchObject({
      rank: 1, favourites: 20, reblogs: 1, replies: 1, score: 25,
      peak: { favourites: 21, reblogs: 1, replies: 1, score: 26 },
    })
  })

  it('falls back to the AP id when the post has no url', () => {
    expect(shapeTopPost(row({ url: null }), 1, w).url).toBe('https://skvip.lol/users/markus/statuses/1')
  })

  it('cuts long text to 280 characters', () => {
    const text = shapeTopPost(row({ content_text: 'a'.repeat(500) }), 1, w).text
    expect(text).toHaveLength(280)
    expect(text.endsWith('…')).toBe(true)
  })

  it('returns an ISO date and an empty string for no text', () => {
    const p = shapeTopPost(row({ published_at: new Date('2026-12-01T14:00:00Z'), content_text: null }), 1, w)
    expect(p.published_at).toBe('2026-12-01T14:00:00.000Z')
    expect(p.text).toBe('')
  })
})

describe('shapeSummary', () => {
  it('reports coverage and rounds the typical post', () => {
    const s = shapeSummary({
      posts_in_window: '742', posts_with_snapshot: '615',
      fav_mean: '2.3739', fav_median: '2', fav_sum: '1460',
      reb_mean: '0.2487', reb_median: '0', reb_sum: '153',
      rep_mean: '0.7235', rep_median: '0', rep_sum: '445',
      score_mean: '4.567', score_median: '3',
    })
    expect(s.coverage).toEqual({ posts_in_window: 742, posts_with_snapshot: 615, pct: 82.88 })
    expect(s.per_post.favourites).toEqual({ mean: 2.37, median: 2, sum: 1460 })
    expect(s.per_post.score).toEqual({ mean: 4.57, median: 3 })
  })

  it('is all zeros for an empty window, not NaN', () => {
    const s = shapeSummary({
      posts_in_window: 0, posts_with_snapshot: 0,
      fav_mean: null, fav_median: null, fav_sum: null,
      reb_mean: null, reb_median: null, reb_sum: null,
      rep_mean: null, rep_median: null, rep_sum: null,
      score_mean: null, score_median: null,
    })
    expect(s.coverage.pct).toBe(0)
    expect(s.per_post.replies).toEqual({ mean: 0, median: 0, sum: 0 })
  })
})
