import type { Booking, BookingStatus } from "../types.js";

/**
 * Normalise a stored status value.
 *
 * Unknown or missing statuses fall back to `"reserved"`, so a booking left
 * without a recognised status by a migration or manual edit still blocks the
 * calendar instead of silently freeing the dates.
 */
export function normalizedStatus(status: Booking["status"]): BookingStatus {
  return status === "booked" || status === "requested" || status === "declined" ? status : "reserved";
}

/** Only confirmed stays (reserved or booked) block dates for other guests. */
export function blocksCalendar(status: Booking["status"]): boolean {
  const normalized = normalizedStatus(status);
  return normalized === "reserved" || normalized === "booked";
}
