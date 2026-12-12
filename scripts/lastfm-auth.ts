// Mint the Last.fm session key the bot scrobbles with (ADR 0085). Run ONCE, inside the
// container on the box, after LASTFM_API_KEY and LASTFM_SHARED_SECRET are in /srv/bot/.env:
//
//   docker compose exec app npm run lastfm-auth
//
// It prints a last.fm link. Open it logged in as the account to scrobble to, press "Yes,
// allow access", come back and press Enter. The key is printed once; put it in
// /srv/bot/.env as LASTFM_SESSION_KEY and run `make deploy`. It is never written anywhere
// by this script, and it lasts until the app is revoked at last.fm/settings/applications.
import { createInterface } from 'node:readline/promises'
import { config } from '../src/config.js'
import { authUrl, getAuthToken, getSession } from '../src/lib/lastfm-write.js'

const apiKey = config.LASTFM_API_KEY.trim()
const sharedSecret = config.LASTFM_SHARED_SECRET.trim()
if (!apiKey || !sharedSecret) {
  console.log('LASTFM_API_KEY and LASTFM_SHARED_SECRET must both be set first. See .env.example.')
  process.exit(1)
}

const token = await getAuthToken({ apiKey, sharedSecret })
if (!token.ok) {
  console.error(`Last.fm refused a request token (${token.reason}${token.code ? ` ${token.code}` : ''}): ${token.message ?? ''}`)
  process.exit(1)
}

console.log(`\nOpen this link, logged in as the account to scrobble to, and allow access:\n\n  ${authUrl(apiKey, token.token)}\n`)
const rl = createInterface({ input: process.stdin, output: process.stdout })
await rl.question('Press Enter once you have allowed it (the link works for 60 minutes) ')
rl.close()

const session = await getSession(token.token, { apiKey, sharedSecret })
if (!session.ok) {
  console.error(`No session (${session.reason}${session.code ? ` ${session.code}` : ''}): ${session.message ?? ''}`)
  console.error('Code 14 means the link was not approved yet; run the script again.')
  process.exit(1)
}
if (config.LASTFM_USERNAME && session.name.toLowerCase() !== config.LASTFM_USERNAME.toLowerCase()) {
  console.warn(`\nWARNING: this session is for ${session.name}, but LASTFM_USERNAME is ${config.LASTFM_USERNAME}.`)
}
console.log(`\nSession for ${session.name}. Put this line in /srv/bot/.env, then run make deploy:\n\nLASTFM_SESSION_KEY=${session.key}\n`)
