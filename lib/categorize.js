"use strict";

const POSITION_PATH = "navigation.position";

// Default rounding resolution per category, in that path's native SignalK SI
// unit. Position is handled separately (per-axis, in degrees) since lat/lon
// aren't a single scalar path.
const CATEGORY_DEFAULTS = {
  temperature: 0.01, // K (== 0.1 degC step)
  velocity: 0.05, // m/s (~0.1 knot)
  heading: 0.01745, // rad (~1 degree)
  height: 0.1, // m (depth, altitude, draft, freeboard...)
  voltage: 0.1, // V
  pressure: 100, // Pa (== 1 mbar)
  humidity: 0.001, // ratio, 0-1 (== 0.1%)
  battery: 0.01, // ratio, 0-1 (== 1%)
};

const DEFAULT_POSITION_RESOLUTION_DEG = 0.000001; // ~0.11m at the equator

// Keyword rules for auto-detecting a path's category when it isn't given an
// explicit override. Order matters: "battery" matches only the end of a path,
// so it goes first to stop a keyword in a battery's name (e.g. "speedboat")
// from claiming its charge level. "temperature" is checked before the
// looser rules so e.g. "environment.water.temperature" isn't ever mistaken
// for anything else.
const CATEGORY_RULES = [
  { category: "battery", test: (p) => /(\.stateOfCharge|\.battery\.strength)$/i.test(p) },
  { category: "temperature", test: (p) => /temperature/i.test(p) },
  { category: "velocity", test: (p) => /speed/i.test(p) },
  { category: "heading", test: (p) => /(heading|course|angle|direction|variation|deviation)/i.test(p) },
  { category: "height", test: (p) => /(depth|height|altitude|draft|freeboard)/i.test(p) },
  { category: "voltage", test: (p) => /voltage/i.test(p) },
  { category: "pressure", test: (p) => /pressure/i.test(p) },
  { category: "humidity", test: (p) => /humidity/i.test(p) },
];

// Returns one of "position" | "temperature" | "velocity" | "heading" |
// "height" | "voltage" | "pressure" | "humidity" | "battery", or null if the
// path isn't recognised.
function categorize(path) {
  if (path === POSITION_PATH) return "position";
  const rule = CATEGORY_RULES.find((r) => r.test(path));
  return rule ? rule.category : null;
}

// Paths whose value is a direction that wraps, so 359° and 1° are 2° apart, as
// are 179° and -179°. Listed by the last part of the path's name rather than
// taken from the "heading" category, which also holds angles that don't wrap
// (e.g. steering.rudderAngle) and values that aren't angles at all (e.g.
// navigation.courseGreatCircle.nextPoint.distance).
const WRAPPING_ANGLE =
  /\.(heading(True|Magnetic|Compass)|courseOverGround(True|Magnetic)|bearing(Track)?(True|Magnetic)|direction(True|Magnetic)|set(True|Magnetic)|(windA|a)ngle(Apparent|True|TrueGround|TrueWater))$/;

function isWrappingAngle(path) {
  return WRAPPING_ANGLE.test(path);
}

module.exports = { categorize, isWrappingAngle, CATEGORY_DEFAULTS, POSITION_PATH, DEFAULT_POSITION_RESOLUTION_DEG };
