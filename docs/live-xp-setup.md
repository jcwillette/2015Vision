# Live xP set-up

About 15 minutes, done once. No programming is needed.

## Why

match13 does not answer web pages directly and its key must stay private, so the dashboard cannot
ask it from the iPad. Until now a scheduled GitHub job saved the xP data as files. GitHub starts
scheduled jobs only when it has room: on 22 and 23 December 2026 it ran this one twice in 17.5
hours, so xP could be about 6 hours old.

A Cloudflare Worker fixes that. It is a small program that Cloudflare runs for free. It keeps
the match13 key, and each time the dashboard refreshes it asks match13 and passes the answer on.
xP is then at most 1 minute old.

```
iPad dashboard  ->  Cloudflare Worker (holds the key)  ->  match13
```

The scheduled GitHub job stays as a backup. If the Worker cannot be reached, the dashboard uses
the saved files, and the header shows their time instead of "live".

## Before you start

- The pull request that added this file must be merged, so the `worker` folder is on `main`.
- Have the match13 key ready (the same value as the `MATCH13_KEY` repository secret; GitHub does
  not show saved secrets, so copy it from wherever you keep it).

## Steps

1. **Make a free Cloudflare account** at <https://dash.cloudflare.com/sign-up>. The free plan is
   enough and needs no payment card.
2. **Create the Worker from this repository.** In the Cloudflare dashboard open
   **Workers & Pages**, select **Create application**, and choose to import an existing Git
   repository. Connect GitHub when asked, allow access to `2015Vision`, and pick it.
3. **Point it at the `worker` folder.** In the project settings shown before deploying, set
   **Root directory** to `worker`. Leave the build command empty and the deploy command as
   `npx wrangler deploy`. Select **Deploy**.
4. **Give the Worker the match13 key.** Open the new Worker (named `vision-match13`), then
   **Settings**. Under **Variables and Secrets** select **Add**, choose the type **Secret**, set
   the name to `MATCH13_KEY`, paste the key as the value, and select **Deploy**.
5. **Check it.** The Worker's page shows its address, which looks like
   `https://vision-match13.<your-account>.workers.dev`. Open that address followed by
   `/index.json` in a browser. A short list of event keys (for example `2026nhalt`) means it
   works. A message about `MATCH13_KEY` means step 4 did not save.
6. **Tell the dashboard where the Worker is.** In the GitHub repository: **Settings**,
   **Secrets and variables**, **Actions**, **New repository secret**. Name it
   `MATCH13_PROXY_URL` and paste the Worker's address (without `/index.json`).
7. **Publish.** In the repository: **Actions**, **Publish dashboard**, **Run workflow**. After
   about a minute, refresh the dashboard. The header reads **xP: match13 live**.

## Good to know

- **Cost.** The free plan allows 100,000 requests per day. One dashboard refresh uses 1 or 2. At
  one refresh per minute on one iPad that is under 3,000 per day.
- **What is private.** The match13 key stays inside Cloudflare. The Worker's address is built
  into the published dashboard, so anyone who finds it can read the same xP numbers the dashboard
  shows, but not the key. Other websites are blocked from using it.
- **Load on match13.** The Worker keeps each answer for 60 seconds and shares it between devices,
  so it sends match13 at most 3 requests per event per minute from each Cloudflare location.
- **A different team or site address.** In the Worker's **Variables and Secrets**, add `TEAM`
  (default 5687) or `ALLOWED_ORIGINS` (default `https://jcwillette.github.io`).
- **Turning it off.** Delete the `MATCH13_PROXY_URL` secret and run the publish job. The
  dashboard goes back to the saved files.

## Assumptions

- Cloudflare's menu names are taken from its documentation as of December 2026 and may differ
  slightly on screen.
- match13 permits this use of its key. Its rate limit is not published in the material read for
  this project; the 60-second hold is a cautious guess.
- The Worker was tested here with stand-in match13 answers, not on Cloudflare itself.

## Sources

- [Cloudflare Workers: get started in the dashboard](https://developers.cloudflare.com/workers/get-started/dashboard/)
- [Cloudflare Workers: secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
- [Cloudflare Workers Builds: configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)
- [Cloudflare Workers: limits](https://developers.cloudflare.com/workers/platform/limits/)
