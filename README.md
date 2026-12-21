# 2015 Vision

One dashboard for FRC events, built for an iPad mini and team 5687. It replaces switching between
FRC Events, Statbotics and match13 while coordinating scouting, strategy and the drive team.

## What it shows

| Screen | Contents |
|---|---|
| Now | 5687's rank, record, ranking score, EPA, xP and projected rank; the next match with both alliances, win chance and a countdown; how far the field is running behind; 5687's full schedule with results; the top 8 |
| Schedule | Every match with teams, scores and the favoured alliance; filter to 5687 only |
| Rankings | Every team with ranking score, record, EPA (total, auto, teleop, endgame), xP and projected rank; tap a heading to sort |
| Playoffs | Alliances with summed ratings, and playoff matches |
| Match brief (tap a match) | Both alliances side by side with every rating, bonus RP rates and your scouting notes |
| Team (tap a team) | Ratings by phase, all of its matches, and a notes box saved on the iPad |

Times use the 24-hour clock. The last good data is kept on the iPad, so the dashboard still opens
when the venue network drops, and the header says how old the data is.

## Where the data comes from

| Data | Source | Needs |
|---|---|---|
| Schedule, results, rankings, alliances, team list | [FIRST Events API](https://frc-events.firstinspires.org/services/API) | A free username and token, saved as repository secrets |
| EPA and match predictions | [Statbotics API](https://www.statbotics.io/docs/rest) | Nothing |
| xP, match predictions, projected rank | [match13 API](https://www.match13.com/docs/api/openapi.json) | A match13 key saved as a repository secret |

Without FIRST credentials the dashboard falls back to Statbotics for schedule and results, and the
header shows which source is in use.

match13 does not answer requests from web pages and its key must stay private, so the iPad cannot
call it directly. Instead a scheduled job in this repository (`.github/workflows/deploy.yml`) calls
match13 every 15 minutes and publishes the answers as files next to the dashboard. xP can therefore
be up to about 15 minutes old (GitHub sometimes runs scheduled jobs late).

## Set-up

1. **Turn on hosting.** In the repository on GitHub: Settings, Pages, set Source to "GitHub Actions".
   After the next change to `main` the dashboard is at `https://jcwillette.github.io/2015Vision/`.
2. **Add the secrets.** Settings, Secrets and variables, Actions, New repository secret:

   | Secret | Value |
   |---|---|
   | `FIRST_API_USERNAME` | The FIRST API username |
   | `FIRST_API_KEY` | The FIRST API key (authorization token) |
   | `MATCH13_KEY` (or `MATCH13_API_KEY`) | The match13 key |

   These are the same names the Friends and Foes repository uses. The FIRST details are built
   into the published page, so no device has to type them. Anyone who opens the page can read
   them in its source; they only unlock public match data and can be replaced by changing the
   secrets. The match13 key is used only inside the job and is never published.
3. **Run the publish job** (Actions, Publish dashboard, Run workflow) after changing a secret.
   Without the FIRST secrets, each device asks for the details in Settings instead.
4. **Add it to the home screen.** In Safari: Share, Add to Home Screen. It then opens full screen
   like an app.

The event is picked automatically (an event on now, else the next one, else the most recent). Pick
another in Settings. To get xP for an event 5687 is not attending, add its key to `extraEvents` in
`config.json`, for example `"2026necmp"`.

Add `?demo=1` to the address to see the screens with made-up data.

## Assumptions

- The event key used by Statbotics and match13 is the season plus the FIRST event code in lower case
  (`NHALT` becomes `2026nhalt`). True for most events.
- FIRST reports match times in the event's local time; the iPad's clock is assumed to be in the same
  time zone.
- match13's `winProb` is read as the red alliance's win chance.
- Where neither site predicts a match, the win chance is a rough estimate from summed ratings and is
  labelled as an estimate.

## Layout

```
web/            the dashboard itself: plain HTML, CSS and JavaScript, no build step
  js/api.js     talks to FIRST, Statbotics and the match13 files; one common data shape
  js/app.js     screens and interaction
  js/demo.js    made-up event for trying the screens
  sw.js         keeps the app available offline
scripts/        fetch-match13.mjs, run by the scheduled job
config.json     team number and extra events for the match13 job
```

To run it on a computer: `python3 -m http.server --directory web 8000`, then open
`http://localhost:8000/?demo=1`.

## Later: an App Store app

`web/` is a self-contained web app with a manifest and icons, so it can be wrapped as a native iOS
app with [Capacitor](https://capacitorjs.com/docs/ios) (`webDir: "web"`) once an Apple developer
licence is available. A native app can call match13 directly, with the key kept in the iOS keychain,
which would remove the 15-minute delay on xP.

## Style

Jake Willette style adapted for dark mode: pine-tinted dark grounds, forest green as the identity
colour, flat square cards, Carlito (metric-compatible with Calibri, bundled under the SIL Open Font
License). Red and blue mark the two alliances; that is the one departure from the single red accent.
