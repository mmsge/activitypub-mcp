import { describe, it, expect } from 'vitest'
import { adminRouter } from './router.js'

// The phone page starts a side, which writes a play and scrobbles to Last.fm. Served
// without a session, anyone could log plays and post to the account (ADR 0088).
describe('the phone page is behind the session gate', () => {
  const cases = [
    ['GET', '/admin/plate'],
    ['GET', '/admin/plate?forslag=11&side=A'],
    ['POST', '/admin/plate/side'],
    ['POST', '/admin/plate/stop'],
  ] as const

  for (const [method, path] of cases) {
    it(`${method} ${path} redirects to the login page without a session cookie`, async () => {
      const res = await adminRouter.request(path.replace('/admin', ''), { method })
      expect(res.status).toBe(302)
      expect(res.headers.get('location')).toBe('/admin/login')
    })
  }
})
