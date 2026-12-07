# waterloo-halls-locks

Cloudflare Worker + KV that stores shared "this room is locked" reports for the demo page
(`web/demo/`). Reports expire after 7 days. No accounts.

```
GET    /reports           -> { "MC 2065": { "at": <epoch ms> }, ... }
POST   /reports {"room"}  -> report a room locked now (repeats within 60 s are ignored)
DELETE /reports/<room>    -> clear a room's report ("It's open")
```

Writes are accepted only from `https://campus.yuvijain.com` and `http://localhost` / `http://127.0.0.1`
(any port). Room ids must look like `MC 2065`.

## Deploy

```sh
cd worker
npm install
npx wrangler login
npx wrangler kv namespace create LOCKS     # prints an id
# put that id in wrangler.toml (replace REPLACE_WITH_KV_NAMESPACE_ID)
npx wrangler deploy                        # prints https://waterloo-halls-locks.<subdomain>.workers.dev
```

Then set `LOCKS_API` at the top of `web/demo/js/locks-api.js` to the printed URL. Until it is set,
the demo page makes no requests and behaves like the live site.

## Develop and test

```sh
npm test                 # handler unit tests (node --test)
npx wrangler dev         # local worker + local KV on http://127.0.0.1:8787, no login needed
```

Free plan note: KV allows 1,000 writes a day, and every new report or clear is one write.
