"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const createPlugin = require("../index");

test("tells the sentences of one bad fix apart by the source SignalK gives each update", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  let handler;
  const plugin = createPlugin({
    selfContext: "vessels.self",
    debug() {},
    setPluginStatus() {},
    registerDeltaInputHandler: (h) => (handler = h),
  });
  plugin.start({});
  t.after(() => plugin.stop());

  // Sends one fix as a serial receiver does, in RMC and GGA 160ms apart; returns how many were forwarded.
  function sendFix(latitude, source) {
    let forwarded = 0;
    for (const kind of source) {
      const update = {
        $source: "gps.GP",
        source: { label: "gps", ...kind },
        values: [{ path: "navigation.position", value: { latitude, longitude: -4.857908 } }],
      };
      handler({ context: "vessels.self", updates: [update] }, () => (forwarded += 1));
      t.mock.timers.tick(160);
    }
    t.mock.timers.tick(1000 - 160 * source.length);
    return forwarded;
  }

  for (const source of [
    [{ sentence: "RMC" }, { sentence: "GGA" }],
    [{ pgn: 129025 }, { pgn: 129029 }],
  ]) {
    sendFix(55.772581, source);
    assert.equal(sendFix(55.7826, source), 0, "a bad fix");
    assert.equal(sendFix(55.772581, source), 0, "back to the last position sent, so nothing new");
  }
});
