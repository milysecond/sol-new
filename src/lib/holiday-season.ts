/**
 * Holiday season window for the sol.new "Happy Holidays" snow theme.
 * Pure helper, safe on server and client.
 *
 * Active from 2026-12-20 00:00 AEDT through the end of 3 Jan 2027 AEDT,
 * and off from 2027-01-04 00:00 AEDT (Australia/Melbourne, UTC+11).
 */

export const HOLIDAY_START_ISO = "2026-12-20T00:00:00+11:00";
/** Last instant shown as 23:59:59 on 3 Jan 2027 AEDT; the season ends at 4 Jan 00:00 AEDT. */
export const HOLIDAY_END_ISO = "2027-01-03T23:59:59+11:00";
/** Exclusive end: 4 Jan 2027 00:00:00 AEDT. */
export const HOLIDAY_END_EXCLUSIVE_ISO = "2027-01-04T00:00:00+11:00";

const START = Date.parse(HOLIDAY_START_ISO);
const END_EXCLUSIVE = Date.parse(HOLIDAY_END_EXCLUSIVE_ISO);

export function isHolidaySeason(now: Date = new Date()): boolean {
  const t = now.getTime();
  if (!Number.isFinite(t)) return false;
  return t >= START && t < END_EXCLUSIVE;
}
