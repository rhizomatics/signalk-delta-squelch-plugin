"use strict";

const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { SquelchFilter } = require("../lib/filter");

function makeClock(startMs) {
  let t = startMs;
  return { now: () => t, advance: (ms) => (t += ms) };
}

describe("SquelchFilter — unrecognised paths", () => {
  test("passes values through unchanged", () => {
    const filter = new SquelchFilter();
    const result = filter.process("vessels.self", "electrical.batteries.house.current", 12.68765, true);
    assert.deepEqual(result, { keep: true, value: 12.68765 });
  });
});

describe("SquelchFilter — scalar categories (e.g. temperature)", () => {
  test("keeps the first reading, rounded", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    const result = filter.process("vessels.self", "environment.water.temperature", 288.146, true);
    assert.equal(result.keep, true);
    assert.equal(result.value, 288.15); // default temperature resolution is 0.01K
  });

  test("drops readings that don't move past the resolution's hysteresis margin", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    filter.process("vessels.self", "environment.water.temperature", 288.134, true);
    clock.advance(1000);
    const result = filter.process("vessels.self", "environment.water.temperature", 288.137, true); // +0.003, well under 0.015
    assert.equal(result.keep, false);
  });

  test("forwards once the raw value moves past the hysteresis margin", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    filter.process("vessels.self", "environment.water.temperature", 288.0, true);
    clock.advance(1000);
    const result = filter.process("vessels.self", "environment.water.temperature", 288.2, true); // +0.2, past 0.15 margin
    assert.equal(result.keep, true);
    assert.equal(result.value, 288.2);
  });

  test("forwards a heartbeat once the interval elapses, even with no movement", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({ heartbeatSeconds: 10 }, clock);
    filter.process("vessels.self", "environment.water.temperature", 288.0, true);
    clock.advance(5000);
    assert.equal(filter.process("vessels.self", "environment.water.temperature", 288.01, true).keep, false);
    clock.advance(6000); // total 11s since last forward
    const result = filter.process("vessels.self", "environment.water.temperature", 288.01, true);
    assert.equal(result.keep, true);
  });

  test("a heartbeat repeats the last value when nothing has moved, even across a rounding boundary", () => {
    const clock = makeClock(0);
    const path = "sensors.fridge.battery.strength";
    const filter = new SquelchFilter({ paths: [{ path, resolution: 0.05 }] }, clock);
    const first = filter.process("vessels.self", path, 0.53, true);
    assert.deepEqual(first, { keep: true, value: 0.55 });
    for (const raw of [0.52, 0.53, 0.515]) {
      clock.advance(60000);
      assert.deepEqual(filter.process("vessels.self", path, raw, true), first); // 0.52 and 0.515 round to 0.5
    }
  });

  test("a heartbeat doesn't reset the reference, so slow drift is still forwarded", () => {
    const clock = makeClock(0);
    const path = "environment.water.temperature";
    const filter = new SquelchFilter({ paths: [{ path, resolution: 0.1 }] }, clock);
    filter.process("vessels.self", path, 288.0, true);
    clock.advance(60000);
    assert.deepEqual(filter.process("vessels.self", path, 288.1, true), { keep: true, value: 288 });
    clock.advance(1000);
    // 0.16 from the last value forwarded on movement, though only 0.06 from the reading at the heartbeat
    assert.deepEqual(filter.process("vessels.self", path, 288.16, true), { keep: true, value: 288.2 });
  });

  test("a heartbeat restarts the heartbeat interval", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    filter.process("vessels.self", "environment.water.temperature", 288.0, true);
    clock.advance(60000);
    assert.equal(filter.process("vessels.self", "environment.water.temperature", 288.0, true).keep, true);
    clock.advance(1000);
    assert.equal(filter.process("vessels.self", "environment.water.temperature", 288.0, true).keep, false);
  });
});

describe("SquelchFilter — battery charge level", () => {
  const PATH = "electrical.batteries.house.capacity.stateOfCharge";

  test("rounds to 1% by default and squelches smaller changes", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    assert.deepEqual(filter.process("vessels.self", PATH, 0.8734, true), { keep: true, value: 0.87 });
    clock.advance(1000);
    assert.equal(filter.process("vessels.self", PATH, 0.868, true).keep, false);
    clock.advance(1000);
    assert.deepEqual(filter.process("vessels.self", PATH, 0.858, true), { keep: true, value: 0.86 });
  });

  test("a path override still wins over the default", () => {
    const filter = new SquelchFilter({ paths: [{ path: PATH, resolution: 0.05 }] });
    assert.deepEqual(filter.process("vessels.self", PATH, 0.8734, true), { keep: true, value: 0.85 });
  });
});

describe("SquelchFilter — text/boolean state values", () => {
  test("forwards a changing string value every time", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    for (const state of ["standby", "auto", "wind", "standby"]) {
      clock.advance(1000);
      const result = filter.process("vessels.self", "steering.autopilot.state", state, true);
      assert.deepEqual(result, { keep: true, value: state });
    }
  });

  test("forwards a boolean value every time it changes", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    assert.equal(filter.process("vessels.self", "electrical.switches.nav.state", true, true).keep, true);
    clock.advance(1000);
    assert.equal(filter.process("vessels.self", "electrical.switches.nav.state", false, true).keep, true);
  });

  test("forwards the first n unchanging readings, then squelches, using the default threshold of 10", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    for (let i = 0; i < 10; i++) {
      clock.advance(1000);
      const result = filter.process("vessels.self", "navigation.state", "sailing", true);
      assert.equal(result.keep, true, `reading ${i + 1} of the first 10 should be forwarded`);
    }
    clock.advance(1000);
    const result = filter.process("vessels.self", "navigation.state", "sailing", true); // 11th identical reading
    assert.equal(result.keep, false);
  });

  test("resets the unchanging count once the value changes again", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({ unchangingCountThreshold: 2 }, clock);
    filter.process("vessels.self", "navigation.state", "sailing", true);
    clock.advance(1000);
    filter.process("vessels.self", "navigation.state", "sailing", true);
    clock.advance(1000);
    assert.equal(filter.process("vessels.self", "navigation.state", "sailing", true).keep, false); // 3rd identical, past threshold
    clock.advance(1000);
    const changed = filter.process("vessels.self", "navigation.state", "motoring", true);
    assert.deepEqual(changed, { keep: true, value: "motoring" });
    clock.advance(1000);
    assert.equal(filter.process("vessels.self", "navigation.state", "motoring", true).keep, true); // back within the new threshold
  });

  test("unchangingCountThreshold is configurable", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({ unchangingCountThreshold: 3 }, clock);
    for (let i = 0; i < 3; i++) {
      clock.advance(1000);
      assert.equal(filter.process("vessels.self", "navigation.state", "sailing", true).keep, true);
    }
    clock.advance(1000);
    assert.equal(filter.process("vessels.self", "navigation.state", "sailing", true).keep, false);
  });

  test("still forwards a heartbeat once suppressed", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({ heartbeatSeconds: 10, unchangingCountThreshold: 1 }, clock);
    filter.process("vessels.self", "navigation.state", "sailing", true);
    clock.advance(1000);
    assert.equal(filter.process("vessels.self", "navigation.state", "sailing", true).keep, false); // squelched, past threshold of 1
    clock.advance(9500); // total 10.5s since last forward
    const result = filter.process("vessels.self", "navigation.state", "sailing", true);
    assert.equal(result.keep, true);
  });

  test("per-path unchangingCountThreshold override takes effect", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({ paths: [{ path: "navigation.state", unchangingCountThreshold: 1 }] }, clock);
    filter.process("vessels.self", "navigation.state", "sailing", true);
    clock.advance(1000);
    const result = filter.process("vessels.self", "navigation.state", "sailing", true); // 2nd identical, past threshold of 1
    assert.equal(result.keep, false);
  });

  test("counts squelched state readings as suppressed", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({ unchangingCountThreshold: 1 }, clock);
    filter.process("vessels.self", "navigation.state", "sailing", true);
    clock.advance(1000);
    filter.process("vessels.self", "navigation.state", "sailing", true); // suppressed
    assert.deepEqual(filter.takeStats(), { total: 2, suppressed: 1, spikes: 0 });
  });
});

describe("SquelchFilter — position rounding", () => {
  // The exact noisy at-anchor sequence from the field report this plugin exists for.
  const samples = [
    { latitude: 55.772581233333334, longitude: -4.857908233333333 },
    { latitude: 55.7725812, longitude: -4.857908233333333 },
    { latitude: 55.7725811, longitude: -4.8579082499999995 },
    { latitude: 55.77258103333333, longitude: -4.857908383333333 },
    { latitude: 55.77258101666666, longitude: -4.857908366666667 },
    { latitude: 55.772580966666666, longitude: -4.8579083333333335 },
  ];

  test("keeps the first fix, rounded to the configured resolution", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    const result = filter.process("vessels.self", "navigation.position", samples[0], true);
    assert.equal(result.keep, true);
    assert.equal(result.value.latitude, 55.772581);
    assert.equal(result.value.longitude, -4.857908);
  });

  test("squelches subsequent at-anchor GPS wander that never exceeds the resolution", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    filter.process("vessels.self", "navigation.position", samples[0], true);
    for (let i = 1; i < samples.length; i++) {
      clock.advance(5000);
      const result = filter.process("vessels.self", "navigation.position", samples[i], true);
      assert.equal(result.keep, false, `sample ${i} should have been squelched`);
    }
  });

  test("per-path lat/lon resolution overrides take effect", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter(
      { paths: [{ path: "navigation.position", latResolution: 0.001, lonResolution: 0.001 }] },
      clock,
    );
    const result = filter.process("vessels.self", "navigation.position", samples[0], true);
    assert.equal(result.value.latitude, 55.773);
    assert.equal(result.value.longitude, -4.858);
  });
});

describe("SquelchFilter — position outlier (anchor-watch GNSS spike) rejection", () => {
  const anchored = { latitude: 55.772581, longitude: -4.857908 };
  // ~1.1km away — reachable only at an unrealistic speed within a few seconds.
  const spike = { latitude: 55.7826, longitude: -4.857908 };

  test("rejects a single GNSS spike implying an unrealistic speed", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    filter.process("vessels.self", "navigation.position", anchored, true);
    clock.advance(1000);
    const result = filter.process("vessels.self", "navigation.position", spike, true);
    assert.equal(result.keep, false);
  });

  test("does not misclassify a tiny real movement as a spike just because it arrived ~1ms later in wall-clock time", () => {
    // Reproduces a field report: two navigation.position deltas landed ~1ms
    // apart in processing time (multiple sentences/sources in a burst, not
    // two genuinely independent fixes), 0.4m apart — naively dividing gives
    // an impossible ~365m/s "spike" for what's actually ordinary wander.
    // minDistanceM is disabled here so this exercises the elapsed-time floor
    // specifically, not the minimum-distance exemption covered below.
    const clock = makeClock(0);
    const filter = new SquelchFilter({ positionOutlier: { minDistanceM: 0 } }, clock);
    filter.process("vessels.self", "navigation.position", anchored, true);
    clock.advance(1); // 1ms — far below any real GPS/AIS update interval
    const nearby = { latitude: anchored.latitude + 0.0000036, longitude: anchored.longitude }; // ~0.4m away
    const result = filter.process("vessels.self", "navigation.position", nearby, true);
    assert.equal(result.keep, true);
    assert.notEqual(result.reason, "spike");
  });

  test("never rejects a jump under minDistanceM, even if it implies an unrealistic speed", () => {
    // 1.5m in 1ms implies ~1500m/s, far past the default speed threshold —
    // but at that scale it's GNSS scatter, not a glitch, and the default
    // minDistanceM (2m) exempts it so the "cocked hat" of fixes isn't thinned out.
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    filter.process("vessels.self", "navigation.position", anchored, true);
    clock.advance(1);
    const nearby = { latitude: anchored.latitude + 0.0000135, longitude: anchored.longitude }; // ~1.5m away
    const result = filter.process("vessels.self", "navigation.position", nearby, true);
    assert.equal(result.keep, true);
    assert.notEqual(result.reason, "spike");
  });

  test("minDistanceM is configurable — a smaller value lets a below-default jump be rejected as a spike", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({ positionOutlier: { minDistanceM: 1 } }, clock);
    filter.process("vessels.self", "navigation.position", anchored, true);
    clock.advance(1);
    const nearby = { latitude: anchored.latitude + 0.0000135, longitude: anchored.longitude }; // ~1.5m away
    const result = filter.process("vessels.self", "navigation.position", nearby, true);
    assert.equal(result.keep, false);
    assert.equal(result.reason, "spike");
  });

  test("accepts the jump once enough consecutive readings confirm it", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    filter.process("vessels.self", "navigation.position", anchored, true);
    clock.advance(1000);
    assert.equal(filter.process("vessels.self", "navigation.position", spike, true).keep, false);
    clock.advance(1000);
    const result = filter.process("vessels.self", "navigation.position", spike, true); // 2nd confirming sample
    assert.equal(result.keep, true);
  });

  test("does not apply outlier rejection to non-self contexts (e.g. AIS targets)", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    const otherVessel = "vessels.urn:mrn:imo:mmsi:235094115";
    filter.process(otherVessel, "navigation.position", anchored, false);
    clock.advance(1000);
    const result = filter.process(otherVessel, "navigation.position", spike, false);
    assert.equal(result.keep, true);
  });

  test("can be disabled via config", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({ positionOutlier: { enabled: false } }, clock);
    filter.process("vessels.self", "navigation.position", anchored, true);
    clock.advance(1000);
    const result = filter.process("vessels.self", "navigation.position", spike, true);
    assert.equal(result.keep, true);
  });

  test("reports the rejected spike's distance and implied speed", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    filter.process("vessels.self", "navigation.position", anchored, true);
    clock.advance(1000);
    const result = filter.process("vessels.self", "navigation.position", spike, true);
    assert.equal(result.reason, "spike");
    assert.deepEqual(result.spike.from, anchored);
    assert.deepEqual(result.spike.to, spike);
    assert.ok(result.spike.distanceM > 1000);
    assert.ok(result.spike.impliedSpeedMs > 100);
  });

  test("reports the source of the rejected spike", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    filter.process("vessels.self", "navigation.position", anchored, true, "garmin-gps.1");
    clock.advance(1000);
    const result = filter.process("vessels.self", "navigation.position", spike, true, "garmin-gps.1");
    assert.equal(result.spike.source, "garmin-gps.1");
  });
});

describe("SquelchFilter — a reading coming back after no data", () => {
  // SignalK's NMEA parsers send null while a sensor has no data, e.g. a depth sounder that's lost the bottom.
  function afterGap(path, value, config) {
    const clock = makeClock(0);
    const filter = new SquelchFilter(config, clock);
    return [value, value, null, null, value, value].map((v) => {
      clock.advance(1000);
      return filter.process("vessels.self", path, v, true, "nmea.1").keep;
    });
  }

  test("forwards a depth at once, even if it's the same as before", () => {
    assert.deepEqual(afterGap("environment.depth.belowTransducer", 4.2), [true, false, true, true, true, false]);
  });

  test("forwards a position at once, even if it's the same as before", () => {
    const anchored = { latitude: 55.772581, longitude: -4.857908 };
    assert.deepEqual(afterGap("navigation.position", anchored), [true, false, true, true, true, false]);
  });

  test("forwards text at once, even if it's the same as before", () => {
    const config = { unchangingCountThreshold: 1 };
    assert.deepEqual(afterGap("steering.autopilot.state", "auto", config), [true, false, true, true, true, false]);
  });

  test("still rejects a bad fix that follows the gap", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    const anchored = { latitude: 55.772581, longitude: -4.857908 };
    const results = [anchored, null, { latitude: 55.7826, longitude: -4.857908 }, anchored].map((v) => {
      clock.advance(1000);
      return filter.process("vessels.self", "navigation.position", v, true, "gps").keep;
    });
    assert.deepEqual(results, [true, true, false, true]);
  });
});

describe("SquelchFilter — bad fixes and real jumps, as receivers send them", () => {
  const anchored = { latitude: 55.772581, longitude: -4.857908 };
  const away = { latitude: 55.7826, longitude: -4.857908 }; // ~1.1km

  // Each fix is [ms since the last reading, position, sentence]; returns what happened to each.
  function run(fixes, config) {
    const clock = makeClock(0);
    const filter = new SquelchFilter(config, clock);
    return fixes.map(([ms, position, sentence]) => {
      clock.advance(ms);
      const { keep, reason } = filter.process("vessels.self", "navigation.position", position, true, "gps", sentence);
      return keep ? "sent" : (reason ?? "squelched");
    });
  }
  const sentences = (position, gap) => [
    [1000 - 2 * gap, position, "RMC"],
    [gap, position, "GGA"],
    [gap, position, "GLL"],
  ];

  test("one bad fix doesn't confirm itself by arriving in several sentences", () => {
    for (const gap of [2, 160]) {
      const results = run([...sentences(anchored, gap), ...sentences(away, gap), ...sentences(anchored, gap)]);
      assert.deepEqual(results.slice(3), ["spike", "spike", "spike", "squelched", "squelched", "squelched"]);
    }
  });

  test("a source that doesn't say which sentence it's sending can't confirm a jump within 50ms", () => {
    assert.deepEqual(
      run([
        [0, anchored],
        [1000, away],
        [2, away],
        [998, away],
      ]),
      ["sent", "spike", "spike", "sent"],
    );
  });

  test("a real jump is accepted at the start of the next fix, at 1Hz and 10Hz", () => {
    const at1Hz = run([...sentences(anchored, 160), ...sentences(away, 160), ...sentences(away, 160)]);
    assert.deepEqual(at1Hz.slice(3, 7), ["spike", "spike", "spike", "sent"]);
    assert.deepEqual(
      run([
        [0, anchored, 129025],
        [100, away, 129025],
        [30, away, 129029],
        [70, away, 129025],
      ]),
      ["sent", "spike", "spike", "sent"],
    );
  });

  test("a real jump is accepted at the next fix, even if it comes in another kind of sentence", () => {
    assert.deepEqual(
      run([
        [0, anchored, "RMC"],
        [1000, away, "RMC"],
        [1000, away, "GGA"],
      ]),
      ["sent", "spike", "sent"],
    );
  });

  test("a bad fix is rejected after the boat has been still for nearly a heartbeat", () => {
    const still = Array.from({ length: 59 }, () => [1000, anchored]);
    const results = run([...still, [1000, away], [1000, anchored]]);
    assert.deepEqual(results.slice(-2), ["spike", "sent"]); // the good fix is the heartbeat
  });

  test("scatter either side of a squelched position isn't a spike", () => {
    // 3m between fixes 100ms apart, but each only 1.5m from the last position forwarded
    const offset = (metres) => ({ ...anchored, latitude: anchored.latitude + metres / 111195 });
    const config = { positionResolution: { latitude: 0.00001, longitude: 0.00001 } };
    assert.deepEqual(
      run(
        [
          [0, anchored],
          [100, offset(-1.5)],
          [100, offset(1.5)],
        ],
        config,
      ),
      ["sent", "squelched", "squelched"],
    );
  });

  test("keeps the altitude", () => {
    const filter = new SquelchFilter();
    const fix = { latitude: 55.7725812, longitude: -4.8579082, altitude: 12.34 };
    const { value } = filter.process("vessels.self", "navigation.position", fix, true);
    assert.deepEqual(value, { latitude: 55.772581, longitude: -4.857908, altitude: 12.34 });
  });
});

describe("SquelchFilter — directions that wrap", () => {
  const DEG = Math.PI / 180;
  function run(path, values, config) {
    const clock = makeClock(0);
    const filter = new SquelchFilter(config, clock);
    return values.map((v) => {
      clock.advance(1000);
      return filter.process("vessels.self", path, v, true).keep;
    });
  }

  test("squelches a steady heading jittering across north, and forwards a real turn", () => {
    const degrees = [359.8, 0.3, 359.7, 0.1, 2.5];
    assert.deepEqual(
      run(
        "navigation.headingMagnetic",
        degrees.map((d) => d * DEG),
      ),
      [true, false, false, false, true],
    );
  });

  test("squelches an apparent wind jittering across dead astern, and forwards a real shift", () => {
    const degrees = [179.8, -179.7, 179.9, -177];
    assert.deepEqual(
      run(
        "environment.wind.angleApparent",
        degrees.map((d) => d * DEG),
      ),
      [true, false, false, true],
    );
  });

  test("doesn't treat a distance in a course path as an angle", () => {
    const distances = [10, 10 + 2 * Math.PI];
    assert.deepEqual(run("navigation.courseGreatCircle.nextPoint.distance", distances), [true, true]);
  });

  test("rounds a heading just short of north to 0 rather than a full turn", () => {
    const filter = new SquelchFilter({ categoryResolution: { heading: 5 * DEG } });
    assert.deepEqual(filter.process("vessels.self", "navigation.headingTrue", 358 * DEG, true), {
      keep: true,
      value: 0,
    });
  });
});

describe("SquelchFilter — per-source state isolation", () => {
  // This plugin runs upstream of the SignalK server's own source-priority
  // resolution, so a path fed by more than one source is seen here as each
  // source's raw, independent stream, interleaved — squelch state is keyed
  // by source (as well as context/path) so one source's readings are never
  // compared against another's.
  test("a different source's first fix is never spike-checked against another source's last position", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    const poorFix = { latitude: 55.772581, longitude: -4.857908 };
    filter.process("vessels.self", "navigation.position", poorFix, true, "teltonika-gps.1");
    clock.advance(1000);
    // ~1.1km away — would look like an impossible jump if compared against
    // the Teltonika fix, but it's a different device's very first reading.
    const betterFix = { latitude: 55.7826, longitude: -4.857908 };
    const result = filter.process("vessels.self", "navigation.position", betterFix, true, "garmin-gps.1");
    assert.equal(result.keep, true);
    assert.notEqual(result.reason, "spike");
  });

  test("two sources on the same numeric path are squelched independently", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    filter.process("vessels.self", "environment.water.temperature", 288.0, true, "sensorA");
    clock.advance(1000);
    // sensorB's first-ever reading is always forwarded, even though it's
    // close enough to sensorA's last value that source-less keying would
    // have squelched it as "no movement".
    const result = filter.process("vessels.self", "environment.water.temperature", 288.005, true, "sensorB");
    assert.equal(result.keep, true);
  });

  test("two sources on the same text path are squelched independently", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({ unchangingCountThreshold: 1 }, clock);
    filter.process("vessels.self", "navigation.state", "sailing", true, "sourceA");
    clock.advance(1000);
    assert.equal(filter.process("vessels.self", "navigation.state", "sailing", true, "sourceA").keep, false); // sourceA past its threshold
    clock.advance(1000);
    const result = filter.process("vessels.self", "navigation.state", "sailing", true, "sourceB"); // sourceB's first-ever reading
    assert.equal(result.keep, true);
  });
});

describe("SquelchFilter — multi-source heartbeat", () => {
  const PATH = "environment.water.temperature";

  test("a single-source path uses the default 60s heartbeat", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    filter.process("vessels.self", PATH, 288.0, true, "gps.a");
    clock.advance(11000);
    assert.equal(filter.process("vessels.self", PATH, 288.0, true, "gps.a").keep, false);
  });

  test("once a second source is seen, each source gets the 10s multi-source heartbeat", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    filter.process("vessels.self", PATH, 288.0, true, "gps.a");
    filter.process("vessels.self", PATH, 288.0, true, "gps.b");
    clock.advance(9000);
    assert.equal(filter.process("vessels.self", PATH, 288.0, true, "gps.a").keep, false);
    clock.advance(2000); // 11s since gps.a's last forward
    assert.equal(filter.process("vessels.self", PATH, 288.0, true, "gps.a").keep, true);
    assert.equal(filter.process("vessels.self", PATH, 288.0, true, "gps.b").keep, true);
  });

  test("applies to text/boolean paths too", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({ unchangingCountThreshold: 1 }, clock);
    filter.process("vessels.self", "steering.autopilot.state", "auto", true, "ap.a");
    filter.process("vessels.self", "steering.autopilot.state", "auto", true, "ap.b");
    clock.advance(11000);
    assert.equal(filter.process("vessels.self", "steering.autopilot.state", "auto", true, "ap.a").keep, true);
  });

  test("is scoped per context — another vessel's sources don't affect ours", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    filter.process("vessels.self", PATH, 288.0, true, "gps.a");
    filter.process("vessels.urn:mrn:imo:mmsi:123456789", PATH, 288.0, false, "ais");
    clock.advance(11000);
    assert.equal(filter.process("vessels.self", PATH, 288.0, true, "gps.a").keep, false);
  });

  test("multiSourceHeartbeatSeconds is configurable", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({ multiSourceHeartbeatSeconds: 5 }, clock);
    filter.process("vessels.self", PATH, 288.0, true, "gps.a");
    filter.process("vessels.self", PATH, 288.0, true, "gps.b");
    clock.advance(6000);
    assert.equal(filter.process("vessels.self", PATH, 288.0, true, "gps.a").keep, true);
  });

  test("never lengthens a global heartbeat that's already shorter", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({ heartbeatSeconds: 3 }, clock);
    filter.process("vessels.self", PATH, 288.0, true, "gps.a");
    filter.process("vessels.self", PATH, 288.0, true, "gps.b");
    clock.advance(4000);
    assert.equal(filter.process("vessels.self", PATH, 288.0, true, "gps.a").keep, true);
  });

  test("a per-path heartbeat override wins over the multi-source heartbeat", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({ paths: [{ path: PATH, heartbeatSeconds: 30 }] }, clock);
    filter.process("vessels.self", PATH, 288.0, true, "gps.a");
    filter.process("vessels.self", PATH, 288.0, true, "gps.b");
    clock.advance(11000);
    assert.equal(filter.process("vessels.self", PATH, 288.0, true, "gps.a").keep, false);
  });

  test("drops back to the default heartbeat once the second source has gone away", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    filter.process("vessels.self", PATH, 288.0, true, "gps.a");
    filter.process("vessels.self", PATH, 288.0, true, "gps.b");
    // gps.a keeps reporting; gps.b falls silent for 10 default heartbeats
    for (let i = 0; i < 60; i++) {
      clock.advance(10000);
      filter.process("vessels.self", PATH, 288.0, true, "gps.a");
    }
    clock.advance(11000);
    assert.equal(filter.process("vessels.self", PATH, 288.0, true, "gps.a").keep, false);
  });
});

describe("SquelchFilter — state pruning", () => {
  const AIS = (n) => `vessels.urn:mrn:imo:mmsi:${n}`;

  test("drops state for keys not seen for 10 heartbeats", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    for (let n = 0; n < 100; n++) filter.process(AIS(n), "navigation.speedOverGround", 3.2, false, "ais");
    assert.equal(filter.trackedKeys, 100);
    clock.advance(10 * 60 * 1000);
    filter.process("vessels.self", "navigation.speedOverGround", 3.2, true, "gps");
    assert.equal(filter.trackedKeys, 1);
    assert.equal(filter.lastAccepted.size, 1);
    assert.equal(filter.pathSources.size, 1);
  });

  test("keeps state for keys still being seen", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    for (let i = 0; i < 20; i++) {
      filter.process(AIS(1), "navigation.speedOverGround", 3.2, false, "ais");
      clock.advance(60000);
    }
    assert.equal(filter.trackedKeys, 1);
  });

  test("does not track state for paths it leaves untouched", () => {
    const filter = new SquelchFilter();
    filter.process("vessels.self", "electrical.batteries.house.current", 0.87, true, "bms");
    filter.process("vessels.self", "navigation.position", null, true, "gps");
    assert.deepEqual(filter.process("vessels.self", "environment.water.temperature", NaN, true, "probe"), {
      keep: true,
      value: NaN,
    });
    assert.equal(filter.trackedKeys, 0);
    assert.equal(filter.pathSources.size, 0);
  });

  test("a pruned key's next reading is forwarded as a first reading", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    filter.process(AIS(1), "navigation.speedOverGround", 3.2, false, "ais");
    clock.advance(10 * 60 * 1000);
    filter.prune();
    clock.advance(1000);
    assert.equal(filter.process(AIS(1), "navigation.speedOverGround", 3.2, false, "ais").keep, true);
  });

  test("clears pending spike and unchanging-count state along with the key", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    filter.process("vessels.self", "navigation.position", { latitude: 55.0, longitude: -5.0 }, true, "gps");
    clock.advance(1000);
    filter.process("vessels.self", "navigation.position", { latitude: 56.0, longitude: -5.0 }, true, "gps");
    filter.process("vessels.self", "steering.autopilot.state", "auto", true, "ap");
    assert.equal(filter.pendingSpike.size, 1);
    assert.equal(filter.unchangingCount.size, 1);
    clock.advance(10 * 60 * 1000);
    filter.prune();
    assert.equal(filter.pendingSpike.size, 0);
    assert.equal(filter.unchangingCount.size, 0);
  });
});

describe("SquelchFilter — stats", () => {
  test("starts at zero and is unaffected by kept values", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    filter.process("vessels.self", "environment.water.temperature", 288.0, true);
    assert.deepEqual(filter.takeStats(), { total: 1, suppressed: 0, spikes: 0 });
  });

  test("counts squelched scalar and position readings as suppressed", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    filter.process("vessels.self", "environment.water.temperature", 288.0, true);
    clock.advance(1000);
    filter.process("vessels.self", "environment.water.temperature", 288.01, true); // suppressed
    assert.deepEqual(filter.takeStats(), { total: 2, suppressed: 1, spikes: 0 });
  });

  test("counts a rejected GNSS spike as both suppressed and a spike", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    const anchored = { latitude: 55.772581, longitude: -4.857908 };
    const spike = { latitude: 55.7826, longitude: -4.857908 };
    filter.process("vessels.self", "navigation.position", anchored, true);
    clock.advance(1000);
    filter.process("vessels.self", "navigation.position", spike, true); // rejected spike
    assert.deepEqual(filter.takeStats(), { total: 2, suppressed: 1, spikes: 1 });
  });

  test("resets counts after being read", () => {
    const clock = makeClock(0);
    const filter = new SquelchFilter({}, clock);
    filter.process("vessels.self", "environment.water.temperature", 288.0, true);
    clock.advance(1000);
    filter.process("vessels.self", "environment.water.temperature", 288.01, true);
    filter.takeStats();
    assert.deepEqual(filter.takeStats(), { total: 0, suppressed: 0, spikes: 0 });
  });
});
