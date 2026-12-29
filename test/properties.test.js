"use strict";

// Property tests: promises the README makes, checked over generated sequences of readings like those real sensors
// send. fast-check's assert returns a promise, so every one must be awaited, or its test passes whatever happens.

const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const fc = require("fast-check");
const { SquelchFilter } = require("../lib/filter");
const { CATEGORY_DEFAULTS } = require("../lib/categorize");

const SEED = 20261229; // fixed, so a run that passes once passes every time
const HYSTERESIS = 1.5;
const TURN = 2 * Math.PI;
const M_PER_DEG = 111_195;
const POSITION = "navigation.position";

const SENSORS = [
  { path: "environment.water.temperature", resolution: CATEGORY_DEFAULTS.temperature, typical: 288 },
  { path: "environment.depth.belowTransducer", resolution: CATEGORY_DEFAULTS.height, typical: 4 },
  { path: "electrical.batteries.house.voltage", resolution: CATEGORY_DEFAULTS.voltage, typical: 12.6 },
  { path: "electrical.batteries.house.capacity.stateOfCharge", resolution: CATEGORY_DEFAULTS.battery, typical: 0.5 },
];

// Feeds readings [{ dt, value, sentence? }] for one path to a filter; returns each with its result.
function run(path, readings) {
  let now = 1_000_000;
  const filter = new SquelchFilter({}, { now: () => now });
  return readings.map((reading) => {
    now += reading.dt;
    return {
      ...reading,
      result: filter.process("vessels.self", path, reading.value, true, "nmea.1", reading.sentence),
    };
  });
}

const interval = fc.constantFrom(100, 1000, 5000, 20_000);

describe("numeric readings", () => {
  test("consumers see no data only while there is none, and otherwise a value near the sensor's", async () => {
    // Steps in tenths of the resolution; null is a sensor with no data
    const steps = fc.array(fc.option(fc.integer({ min: -30, max: 30 }), { freq: 6 }), { minLength: 1, maxLength: 80 });
    await fc.assert(
      fc.property(fc.constantFrom(...SENSORS), interval, steps, ({ path, resolution, typical }, dt, moves) => {
        let raw = typical;
        const readings = moves.map((n) => ({ dt, value: n === null ? null : (raw += (n * resolution) / 10) }));
        let seen;
        for (const { value, result } of run(path, readings)) {
          if (result.keep) seen = result.value;
          assert.equal(seen === null, value === null, `consumers see ${seen}, sensor says ${value}`);
          assert.ok(
            Math.abs(seen - value) <= (HYSTERESIS + 0.5) * resolution + 1e-9,
            `${seen} is too far from ${value}`,
          );
        }
      }),
      { seed: SEED, examples: [[SENSORS[1], 1000, [0, null, 0]]] },
    );
  });

  test("a steady reading is always sent as the same value, heartbeats included", async () => {
    const offset = fc.integer({ min: 0, max: 99 }); // where in a rounding step it lies, in hundredths
    const jitter = fc.array(fc.integer({ min: -14, max: 14 }), { minLength: 1, maxLength: 60 }); // tenths of a step
    await fc.assert(
      fc.property(fc.constantFrom(...SENSORS), interval, offset, jitter, (sensor, dt, hundredths, tenths) => {
        const first = sensor.typical + (hundredths / 100) * sensor.resolution;
        const readings = [0, ...tenths].map((n) => ({ dt, value: first + (n * sensor.resolution) / 10 }));
        const sent = run(sensor.path, readings).filter((r) => r.result.keep);
        assert.equal(new Set(sent.map((r) => r.result.value)).size, 1, `sent ${sent.map((r) => r.result.value)}`);
      }),
      { seed: SEED, examples: [[SENSORS[3], 20_000, 55, [0, 0, -1]]] },
    );
  });
});

describe("directions", () => {
  const resolution = CATEGORY_DEFAULTS.heading;
  const jitter = fc.array(fc.integer({ min: -7, max: 7 }), { minLength: 2, maxLength: 40 }); // tenths of a step

  test("a steady direction is sent once, whichever way it points", async () => {
    const paths = fc.constantFrom("navigation.headingTrue", "environment.wind.angleApparent");
    await fc.assert(
      fc.property(paths, fc.integer({ min: 0, max: 359 }), jitter, (path, degrees, tenths) => {
        const readings = tenths.map((n) => {
          const angle = ((degrees / 360) * TURN + (n * resolution) / 10 + TURN) % TURN;
          const signed = path.includes("wind") && angle > Math.PI; // SignalK's wind angles are -π to π
          return { dt: 1000, value: signed ? angle - TURN : angle };
        });
        const sent = run(path, readings).filter((r) => r.result.keep);
        assert.equal(sent.length, 1, `steady on ${degrees}°, sent ${sent.map((r) => r.result.value)}`);
      }),
      {
        seed: SEED,
        numRuns: 500,
        examples: [
          ["navigation.headingTrue", 0, [2, -2]],
          ["environment.wind.angleApparent", 180, [-2, 2]],
        ],
      },
    );
  });
});

describe("own position", () => {
  const place = fc.record({
    latitude: fc.integer({ min: -65, max: 65 }),
    longitude: fc.integer({ min: -179, max: 179 }),
  });
  const north = (p, metres) => ({ ...p, latitude: p.latitude + metres / M_PER_DEG });
  const FAR_M = fc.integer({ min: 100, max: 5000 });
  const stillFor = fc.integer({ min: 1, max: 130 }); // fixes, at 1Hz
  const sentences = fc.constantFrom([undefined], ["RMC"], ["RMC", "GGA"], ["RMC", "GGA", "GLL"], [129025, 129029]);
  const gap = fc.integer({ min: 1, max: 300 }); // ms between the sentences of one fix

  // One fix a second, each reported in every one of the sentences.
  const at1Hz = (positions, kinds, gapMs) =>
    positions.flatMap((value) =>
      kinds.map((sentence, i) => ({ dt: i ? gapMs : 1000 - gapMs * (kinds.length - 1), value, sentence })),
    );

  test("one bad fix is never sent, nor any good one rejected because of it", async () => {
    await fc.assert(
      fc.property(
        place,
        FAR_M,
        stillFor,
        sentences,
        gap,
        fc.boolean(),
        (anchor, metres, still, kinds, gapMs, noData) => {
          const bad = north(anchor, metres);
          const positions = [...Array(still).fill(anchor), ...(noData ? [null] : []), bad, anchor, anchor];
          for (const { value, result } of run(POSITION, at1Hz(positions, kinds, gapMs))) {
            assert.equal(
              result.reason === "spike",
              value === bad,
              `${JSON.stringify(value)}: ${JSON.stringify(result)}`,
            );
          }
        },
      ),
      {
        seed: SEED,
        examples: [
          [{ latitude: 55, longitude: -4 }, 1100, 1, ["RMC", "GGA", "GLL"], 2, false],
          [{ latitude: 55, longitude: -4 }, 1100, 59, ["RMC"], 1, false],
        ],
      },
    );
  });

  test("a real jump is sent as soon as the next fix agrees", async () => {
    await fc.assert(
      fc.property(place, FAR_M, stillFor, sentences, gap, (anchor, metres, still, kinds, gapMs) => {
        const moved = north(anchor, metres);
        const results = run(POSITION, at1Hz([...Array(still).fill(anchor), moved, moved], kinds, gapMs));
        assert.equal(results.at(-kinds.length).result.keep, true);
      }),
      { seed: SEED },
    );
  });

  test("every fix of a boat getting under way is sent at once, up to the maximum speed", async () => {
    const speed = fc.integer({ min: 1, max: 12 }); // m/s: the default maximum, 25 knots, is 12.9
    await fc.assert(
      fc.property(place, stillFor, speed, sentences, gap, (anchor, still, metresPerSecond, kinds, gapMs) => {
        const passage = Array.from({ length: 30 }, (_, i) => north(anchor, (i + 1) * metresPerSecond));
        const results = run(POSITION, at1Hz([...Array(still).fill(anchor), ...passage], kinds, gapMs));
        const firstReports = results.slice(still * kinds.length).filter((r) => r.sentence === kinds[0]);
        assert.ok(firstReports.every((r) => r.result.keep));
      }),
      { seed: SEED },
    );
  });
});
