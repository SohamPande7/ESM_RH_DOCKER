import { BOOKING_CHECK_OUT_TIME } from "./bookingSchedule.js";

export type CheckoutWindowType = "PRE_CHECKOUT" | "SCHEDULED";

export const getCheckoutWindow = (
  checkoutDate: string,
  checkoutAt: Date,
  checkoutTime = BOOKING_CHECK_OUT_TIME,
) => {
  const startsAt = new Date(`${checkoutDate}T00:00:00+05:30`);
  const normalizedTime = checkoutTime.match(/^(?:[01]\d|2[0-3]):[0-5]\d/)?.[0] ?? BOOKING_CHECK_OUT_TIME;
  const dueAt = new Date(`${checkoutDate}T${normalizedTime}:00+05:30`);
  const type: CheckoutWindowType = checkoutAt < startsAt
    ? "PRE_CHECKOUT"
    : "SCHEDULED";

  return { type, dueAt, isOverdue: checkoutAt > dueAt };
};
