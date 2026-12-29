# Changelog

All notable changes to this plugin are documented here. Format loosely follows [Keep a Changelog](https://keepachangelog.com/).

## [Unreleased]

- A reading that comes back after a sensor had no data is now sent at once. If it was about the same as before the gap, it was held back until the next heartbeat, so a depth, position or autopilot state could show as missing for up to a minute after the sensor had recovered
- Improved handling of GNSS position spikes
  - One bad fix no longer confirms itself when the receiver reports it in several NMEA sentences or PGNs (e.g. RMC, GGA and GLL): the next fix has to agree. A real jump, such as after a GNSS dropout, is accepted at that next fix, usually a second later, where these receivers had it accepted within the same fix
  - A bad fix is now rejected however long the boat has been still. Protection used to fade between heartbeats, so that after 59 seconds at anchor a jump of over 1 km was accepted, and the next good fix rejected instead
- A steady heading close to north, or wind angle close to dead astern, is now squelched like any other. Jitter from 359° to 1°, or 179° to -179°, was taken for a full turn and always sent
- A position's altitude is no longer removed. It's passed on unrounded when the position is sent; a change of altitude alone doesn't send one
- With a coarse custom resolution, a heading just short of north is rounded to 0, not to a full turn

## [0.5.2]

- Battery charge levels are now recognised automatically: paths ending in `.stateOfCharge` or `.battery.strength` are rounded to 0.01 (1%) and squelched like other numeric values (#50)
  - These paths were passed through untouched before. To change the rounding, set the `battery` category resolution, or add a path override; existing overrides still win

## [0.5.1]

- Numeric heartbeats repeat the last value sent instead of the current reading, so a steady value near a rounding boundary no longer flips between two rounded values, which could raise and clear SignalK zone notifications (#50)
  - A published value can stay up to 1.5 rounding steps, plus rounding, from the raw reading until the reading moves further
  - Position heartbeats are unchanged

## [0.5.0]

- Paths fed by more than one `$source` automatically get a shorter heartbeat, so a steady preferred source isn't mistaken for a silent one by SignalK's source priorities and the path doesn't flap between sources
  - Defaults to 10 seconds, configurable as `multiSourceHeartbeatSeconds`
  - A per-path heartbeat override still wins
  - A path drops back to the normal heartbeat once its other sources have been silent for 10 heartbeats
- Squelch state is now pruned for any context/path/source not seen for 10 of its heartbeat intervals, so memory no longer grows with every AIS target seen since restart
- Hourly debug summary includes the number of path/source keys being tracked

## [0.4.6]

- Correct missing changed from 0.4.5

## [0.4.5]

- Apply a configurable minimum distance for rejecting GNSS spikes
  - Defaults to 2m
  - Can be configured to anything, including down to 0m, in the plugin config

## [0.4.4]

- When logging a GNSS spike, include the elapsed time between the two positions

## [0.4.3]

- Refer to `GNSS spikes` rather than `GPS Spikes` since could be Galileo, Glonass, Beidou etc
- When logging GNSS spikes, refer to current boat as `self` rather than its full URN

## [0.4.2]

- Log squelch as a percentage of total delta volume over period

## [0.4.1]

- Improved handling of GNSS position spikes
  - Elapsed time floor moved to 50ms from 1ms to cope better with modern 10Hz GPS
  - Multiple GNSS sources handled independently
- Improved logging of rejected GNSS position spikes

## [0.4.0]

- Squelching repeated values now only kicks in after a sequence of n unchanging values, where n is configurable and defaults to 10
  - This helps avoid trying to squelch genuinely changing data that has occasional repeat
- Squelching applies also to repeated text and boolean values

## [0.3.1]

- Adjusted defaults
- Position one extra decimal place, to support by default modern <1m resolution GPS, e.g. Garmin 24xd
- Temperature one extra decimal place, since Kelvin conversion is always to two decimal places

## [0.3.0]

- Additional logging, to summarize suppressed deltas, and for spike detection

## [0.2.0]

- Added voltage, humidity and pressure to scope

## [0.1.0]

- Initial release
- Rounds/squelches position, temperature, velocity, heading, and height paths via `registerDeltaInputHandler`
- Anchor-watch GNSS (e.g. GPS) spike rejection for the vessel's own position, with multi-sample confirmation for real jumps, ignores other AIS vessels
- Per-path overrides (category, resolution, lat/lon resolution, heartbeat)
