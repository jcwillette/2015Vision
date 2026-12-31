# 2015 Vision

One dashboard for FRC events, built for an iPad mini and team 5687. It replaces switching between
FRC Events, Statbotics and match13 while coordinating scouting, strategy and the drive team.

## What it shows

| Screen | Contents |
|---|---|
| Now | 5687's rank, record, ranking score, EPA, xP and projected rank; the next match with both alliances, win chance and a countdown; how far the field is running behind; 5687's full schedule with results; the top 8 |
| Friends and foes | For the match on the field: which robot each of two scouts should watch because it plays with 5687 (a friend) or against 5687 (a foe) later, with "last look" warnings and the picks for the next six matches. Same rules as the Friends and Foes page |
| Schedule | Every match with teams, scores, ranking points earned out of those possible, and the favored alliance; filter to 5687 only |
| Rankings | Every team with ranking score, record, EPA (total, auto, teleop, endgame), xP and projected rank; tap a heading to sort |
| Playoffs | Before alliances are posted: an empty alliance table over the rankings, sortable by current or projected rank. After: alliances with summed ratings, and playoff matches. Selection Mode runs a simulated alliance selection at any time by tapping team numbers, seeded from current rank or from projected final rank |
| Match brief (tap a match) | Both alliances side by side with every rating, bonus RP rates and your scouting notes |
| Team (tap a team) | Ratings by phase, all of its matches, and a notes box saved on the iPad |

Times use the 24-hour clock. The last good data is kept on the iPad, so the dashboard still opens
when the venue network drops, and the header says how old the data is.

## Where the data comes from

| Data | Source | Needs |
|---|---|---|
| Schedule, results, rankings, alliances, team list | [FIRST Events API](https://frc-events.firstinspires.org/services/API) | A free username and token, saved as repository secrets |
| EPA and match predictions | [chondl's Statbotics mirror](https://statbotics.popcornpenguins.com/docs/api) (the original statbotics.io has been failing since mid 2026) | Nothing |
| xP, match predictions, projected rank | [match13 API](https://www.match13.com/docs/api/openapi.json) | A match13 key saved as a repository secret |

Without the FIRST secrets the dashboard falls back to Statbotics for schedule and results, and the
header shows which source is in use.

match13 does not answer requests from web pages and its key must stay private, so the iPad cannot
call it directly. There are two ways around that, and the dashboard uses whichever is available:

- **Live (optional, recommended for events).** A free Cloudflare Worker (`worker/`) holds the key
  and passes match13's answers to the dashboard, at most 1 minute old. Set-up takes about 15
  minutes: see [docs/live-xp-setup.md](docs/live-xp-setup.md). The header reads "xP: match13 live".
- **Saved files (always on, the backup).** A scheduled job in this repository
  (`.github/workflows/deploy.yml`) calls match13 and publishes the answers as files next to the
  dashboard. It is set for every 15 minutes, but GitHub starts scheduled jobs only when it has
  room and in practice ran it about every 6 hours. The header shows the file's time, for example
  "xP: match13 as of 14:07".

## Set-up

1. **Turn on hosting.** In the repository on GitHub: Settings, Pages, set Source to "GitHub Actions".
   After the next change to `main` the dashboard is at `https://jcwillette.github.io/2015Vision/`.
2. **Add the secrets.** Settings, Secrets and variables, Actions, New repository secret:

   | Secret | Value |
   |---|---|
   | `FIRST_API_USERNAME` | The FIRST API username |
   | `FIRST_API_KEY` | The FIRST API key (authorization token) |
   | `MATCH13_KEY` (or `MATCH13_API_KEY`) | The match13 key |
   | `MATCH13_PROXY_URL` (optional) | The address of the live xP Worker, see [docs/live-xp-setup.md](docs/live-xp-setup.md) |

   These are the same names the Friends and Foes repository uses. The FIRST details are built
   into the published page, so no device has to type them. Anyone who opens the page can read
   them in its source; they only unlock public match data and can be replaced by changing the
   secrets. The match13 key is used only inside the job and is never published.
3. **Run the publish job** (Actions, Publish dashboard, Run workflow) after changing a secret.
   Without the FIRST secrets, the dashboard falls back to Statbotics for schedule and results.
4. **Add it to the home screen.** In Safari: Share, Add to Home Screen. It then opens full screen
   like an app.

The event is picked automatically (an event on now, else the next one, else the most recent). Pick
another in Settings. To get xP for an event 5687 is not attending, add its key to `extraEvents` in
`config.json`, for example `"2026necmp"`.

Three fake events are built in for practice: one in qualification matches, one waiting on alliance
selection and one in playoffs. Pick one under Event in Settings, or add `?demo=quals`,
`?demo=selection` or `?demo=playoffs` to the address. Every team except 5687 and every score in
them is made up.

## Assumptions

- The event key used by Statbotics and match13 is the season plus the FIRST event code in lower case
  (`NHALT` becomes `2026nhalt`). True for most events.
- FIRST reports match times in the event's local time; the iPad's clock is assumed to be in the same
  time zone.
- match13's `winProb` is read as the red alliance's win chance.
- Where neither site predicts a match, the win chance is a rough estimate from summed ratings and is
  labeled as an estimate.

## Layout

```
web/            the dashboard itself: plain HTML, CSS and JavaScript, no build step
  js/api.js     talks to FIRST, Statbotics and match13 (Worker or files); one common data shape
  js/app.js     screens and interaction
  js/demo.js    three fake events for trying the screens
  js/scout.js   friends and foes logic
  js/select.js  simulated alliance selection
  sw.js         keeps the app available offline
scripts/        fetch-match13.mjs, run by the scheduled job
worker/         the optional Cloudflare Worker for live xP
docs/           live-xp-setup.md
config.json     team number and extra events for the match13 job
```

To run it on a computer: `python3 -m http.server --directory web 8000`, then open
`http://localhost:8000/?demo=quals`.

## Later: an App Store app

`web/` is a self-contained web app with a manifest and icons, so it can be wrapped as a native iOS
app with [Capacitor](https://capacitorjs.com/docs/ios) (`webDir: "web"`) once an Apple developer
license is available. A native app can call match13 directly, with the key kept in the iOS keychain,
which would remove the need for the Worker.

## Style

Jake Willette style adapted for dark mode: pine-tinted dark grounds, forest green as the identity
color, flat square cards, Carlito (metric-compatible with Calibri, bundled under the SIL Open Font
License). Red and blue mark the two alliances; that is the one departure from the single red accent.
