/** Holiday season window tests. Run: npm run test:holiday-season */
import { test } from "node:test";
import assert from "node:assert/strict";
import { HOLIDAY_END_ISO, HOLIDAY_START_ISO, isHolidaySeason } from "./holiday-season";

test("constants", () => {
  assert.equal(HOLIDAY_END_ISO, "2027-01-03T23:59:59+11:00");
  assert.equal(HOLIDAY_START_ISO, "2026-12-20T00:00:00+11:00");
});

test("inside the window", () => {
  assert.equal(isHolidaySeason(new Date("2026-12-20T00:00:00+11:00")), true);
  assert.equal(isHolidaySeason(new Date("2026-12-24T05:00:00+11:00")), true);
  assert.equal(isHolidaySeason(new Date("2027-01-01T00:00:00+11:00")), true);
  assert.equal(isHolidaySeason(new Date("2027-01-03T23:59:00+11:00")), true);
  assert.equal(isHolidaySeason(new Date("2027-01-03T23:59:59+11:00")), true);
  assert.equal(isHolidaySeason(new Date("2027-01-03T23:59:59.999+11:00")), true);
});

test("outside the window", () => {
  assert.equal(isHolidaySeason(new Date("2026-12-19T23:59:59+11:00")), false);
  assert.equal(isHolidaySeason(new Date("2027-01-04T00:00:00+11:00")), false);
  assert.equal(isHolidaySeason(new Date("2027-01-04T00:00:00Z")), false);
  assert.equal(isHolidaySeason(new Date("2027-06-01T00:00:00+11:00")), false);
  assert.equal(isHolidaySeason(new Date("invalid")), false);
});

test("timezone independent (UTC input)", () => {
  // 3 Jan 2027 23:59:59 AEDT == 3 Jan 12:59:59 UTC
  assert.equal(isHolidaySeason(new Date("2027-01-03T12:59:59Z")), true);
  // 4 Jan 2027 00:00 AEDT == 3 Jan 13:00 UTC
  assert.equal(isHolidaySeason(new Date("2027-01-03T13:00:00Z")), false);
});
