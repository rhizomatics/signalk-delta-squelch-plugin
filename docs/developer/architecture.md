# Architecture

How the plugin works, and why it's built this way.

CommonJS SignalK plugin (factory function exporting `{id, name, description, schema, start, stop}`).
All the actual logic is pure and lives in `lib/`, tested directly without touching `app.*`; `index.js`
is a thin wire-up between the SignalK plugin API and that logic.

```
index.js
  → app.registerDeltaInputHandler(...)   — runs before the server applies/broadcasts any delta
    → for each update.values[] entry:
      → lib/filter.js: SquelchFilter#process(context, path, value, isSelf, source, sentence)
        → lib/categorize.js: categorize(path)   — auto-detect category, or use a path override
        → lib/geo.js: haversineMeters / angleDifference / roundTo / roundAngleTo / knotsToMs
      → returns { keep, value } — drop the value, or replace it with its rounded form
    → updates/deltas left with no values (and no meta) are dropped entirely;
      next(delta) is only called if something survives
```

## Why `registerDeltaInputHandler` and not a subscription-level throttle

A per-subscription throttle (e.g. a websocket client's `minPeriod` policy) only reduces traffic to
that one subscriber — the noisy deltas are still generated, still processed by every other plugin,
and often still logged to disk. `registerDeltaInputHandler` runs once, upstream of the full data
model and every consumer (other plugins, REST/websocket clients, loggers), so filtering there is the
only way to reduce the actual CPU/eMMC/power cost rather than just hiding it from one client. See
the [SignalK server-api docs](https://demo.signalk.org/documentation/develop/plugins/server_plugin_api.html).

## `lib/filter.js` — `SquelchFilter`

The stateful core. One instance per plugin `start()`, holding five maps keyed by
`` `${context}:${path}:${source}` `` (`source` being the delta update's `$source`) — this plugin runs
upstream of the server's own source-priority resolution, so a path fed by more than one device is
seen here as each source's raw, independently-noisy stream, interleaved. Keying state per-source
stops one source's readings from being compared against another's — otherwise a legitimate switch
from a poor fix to a better one can look like the vessel teleporting relative to whichever source
happened to report last:

- `lastAccepted` — the last raw value actually forwarded, plus its timestamp. Movement is always
  checked against this _raw_ value, not the rounded one, with a `1.5×` resolution margin
  (`HYSTERESIS_FACTOR`) — comparing against the rounded value would let a reading sitting on a
  rounding-grid boundary chatter back and forth every sample. A scalar heartbeat with no movement
  repeats this value and updates only the timestamp, so it can't bypass the margin. Position
  heartbeats still take the current fix. A value that's passed untouched, usually `null` for "no
  data", marks the entry `replaced`: consumers no longer have the value it holds, so the next reading
  is forwarded even if it hasn't moved. The entry itself stays, as a fix after a gap is still
  spike-checked against it.
- `lastFix` — own position only, the last fix that passed the spike check, forwarded or not.
- `pendingSpike` — position-only, tracks a candidate cluster of rejected (spike) readings so a
  _real_ jump (e.g. after a GPS dropout) can still be confirmed and accepted after enough
  consecutive fixes agree, rather than freezing the position forever.
- `unchangingCount` — text/boolean-only, counts consecutive identical readings so far.
- `lastSeen` — when each key was last processed and its prune TTL (`PRUNE_AFTER_HEARTBEATS` × its
  effective heartbeat). `prune()` runs lazily from `process()` at most once per default heartbeat
  and drops a stale key from all five maps, so AIS targets that have left range don't accumulate.

Separately, `pathSources` maps `` `${context}:${path}` `` → source → last-seen time. When a path has
more than one live source, `_heartbeatMs(path, true)` substitutes `multiSourceHeartbeatSeconds`
(default 10s, capped at the global default; a per-path `heartbeatSeconds` override always wins).
SignalK applies source priorities _after_ this handler and treats a squelched value as silence, so a
60s heartbeat would let a steady preferred source lose the path to a backup after its 15s timeout.
Sources are forgotten after `PRUNE_AFTER_HEARTBEATS` default heartbeats — deliberately the longer
window, since staying on the short heartbeat too long only costs extra deltas.

`resolveConfig(path)` resolves category + resolution once per path: an explicit entry in the
`paths` config array wins, else `categorize()`'s auto-detected category and its default resolution,
else `null` (path untouched). Position is special-cased throughout since its value is a
`{latitude, longitude}` object rather than a scalar, and needs two independent resolutions.

`process()` special-cases `typeof rawValue === "boolean" || "string"` before consulting
`resolveConfig`/`categorize()` at all — text/boolean values (notification, state, switch paths) have
no unit or rounding step, so there's no category to auto-detect. `_processState` dedupes on exact
equality instead of a resolution: the first `unchangingCountThreshold` consecutive identical
readings (default 10, `resolveConfig`-independent — see `_stateConfig`) are still forwarded, and only
once that streak is exceeded does it start being squelched, subject to the same heartbeat as numeric
paths. A path that only ever emits on a real change never reaches the threshold and is never
squelched.

Position outlier rejection (`_isSpike`) is only invoked when `isSelf` is true — an AIS contact
travelling fast isn't a "spike" just because it isn't the vessel we're on. Two points about it:

- **It checks the jump twice**: from the last fix forwarded, and from the last good one received
  (`lastFix`). The first alone fades while the boat is still, since its fixes are squelched and the time
  since the last one forwarded grows to a heartbeat, long enough for a jump of 1 km to look slow. The
  second allows for at least a second's travel, so it adds rejections only for jumps no boat could make,
  never for ordinary scatter or for fixes that arrive bunched up.
- **A jump is confirmed by later fixes, not by the same one again.** Receivers report each fix in several
  sentences or PGNs, and SignalK makes each a `navigation.position` with the same `$source`. A reading
  counts as a later fix once its kind of sentence (`source.sentence` or `source.pgn`) has come round
  again, or a second has passed. Time alone can't tell them apart: at 4800 baud the sentences of one fix
  are spread over longer than the 100 ms between fixes at 10 Hz. Readings less than 50 ms apart never
  confirm each other, which also covers sources that don't name the sentence.

## `lib/categorize.js`

Keyword-based path → category mapping (`battery`, `temperature`, `velocity`, `heading`, `height`,
`voltage`, `pressure`, `humidity`) plus the literal `navigation.position` check for `position`. `battery`
goes first and matches only the end of a path, so a battery's name can't put its charge level in another
category. Deliberately simple regexes over SignalK's path vocabulary; a path outside these categories
needs an explicit `paths` config entry with its own `category`/`resolution` to be handled at all.

`isWrappingAngle` says which paths are directions that wrap (0 to 2π, or -π to π), and so are compared
and rounded as such. It lists path names, as the `heading` category also catches angles that don't wrap
(`steering.rudderAngle`) and values that aren't angles (`navigation.courseGreatCircle.nextPoint.distance`).

## `lib/geo.js`

`haversineMeters`, `knotsToMs`, `roundTo`, and `angleDifference` and `roundAngleTo` for directions that
wrap. `roundTo` runs the snapped value through
`toPrecision(12)` before returning — a plain `Math.round(v / r) * r` leaves binary float noise
behind (e.g. `288.09999999999997` instead of `288.1`), which would defeat the point of rounding to a
"sensible" value in the first place.

## Tests

`test/properties.test.js` checks the README's promises over generated sequences of readings, with
[fast-check](https://fast-check.dev). Its `fc.assert` returns a promise: always `await` it, or the test
passes whatever happens. The other tests are ordinary examples.
