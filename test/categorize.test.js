"use strict";

const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { categorize, isWrappingAngle } = require("../lib/categorize");

describe("categorize", () => {
  test("recognises navigation.position as position", () => {
    assert.equal(categorize("navigation.position"), "position");
  });

  test("recognises temperature paths", () => {
    assert.equal(categorize("environment.water.temperature"), "temperature");
    assert.equal(categorize("propulsion.main.temperature"), "temperature");
  });

  test("recognises speed paths as velocity", () => {
    assert.equal(categorize("navigation.speedOverGround"), "velocity");
    assert.equal(categorize("navigation.speedThroughWater"), "velocity");
  });

  test("recognises heading/course/angle paths as heading", () => {
    assert.equal(categorize("navigation.headingTrue"), "heading");
    assert.equal(categorize("navigation.courseOverGroundTrue"), "heading");
    assert.equal(categorize("environment.wind.angleApparent"), "heading");
  });

  test("recognises depth/altitude/draft paths as height", () => {
    assert.equal(categorize("environment.depth.belowTransducer"), "height");
    assert.equal(categorize("navigation.gnss.antennaAltitude"), "height");
  });

  test("recognises voltage paths", () => {
    assert.equal(categorize("electrical.batteries.house.voltage"), "voltage");
  });

  test("recognises pressure paths", () => {
    assert.equal(categorize("environment.outside.pressure"), "pressure");
  });

  test("recognises humidity paths", () => {
    assert.equal(categorize("environment.outside.humidity"), "humidity");
  });

  test("recognises battery charge levels, whatever the battery is called", () => {
    assert.equal(categorize("electrical.batteries.house.capacity.stateOfCharge"), "battery");
    assert.equal(categorize("electrical.batteries.speedboat.stateOfCharge"), "battery");
    assert.equal(categorize("sensors.fridge.battery.strength"), "battery");
  });

  test("leaves other battery paths in their own category, or none", () => {
    assert.equal(categorize("sensors.fridge.battery.voltage"), "voltage");
    assert.equal(categorize("electrical.batteries.house.temperature"), "temperature");
    assert.equal(categorize("electrical.batteries.house.capacity.remaining"), null);
  });

  test("returns null for unrecognised paths", () => {
    assert.equal(categorize("electrical.batteries.house.current"), null);
  });
});

describe("isWrappingAngle", () => {
  test("is true for directions that wrap", () => {
    for (const path of [
      "navigation.headingTrue",
      "navigation.courseOverGroundMagnetic",
      "navigation.course.calcValues.bearingTrue",
      "navigation.courseRhumbline.bearingTrackMagnetic",
      "environment.wind.directionTrue",
      "environment.wind.angleApparent",
      "environment.wind.angleTrueWater",
      "steering.autopilot.target.windAngleApparent",
    ]) {
      assert.equal(isWrappingAngle(path), true, path);
    }
  });

  test("is false for angles that don't wrap, and for paths that only sound like angles", () => {
    for (const path of [
      "steering.rudderAngle",
      "navigation.magneticVariation",
      "navigation.attitude.roll",
      "environment.wind.directionChangeAlarm",
      "navigation.courseGreatCircle.nextPoint.distance",
      "navigation.course.calcValues.crossTrackError",
    ]) {
      assert.equal(isWrappingAngle(path), false, path);
    }
  });
});
