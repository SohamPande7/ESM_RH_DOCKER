import { BOOKING_CHECK_IN_TIME, BOOKING_CHECK_OUT_TIME, isBookingTime } from "./bookingSchedule.js";
import { roundCheckoutMoney } from "./checkoutSettlement.js";

const MILLISECONDS_PER_DAY = 86_400_000;

export class StayExtensionInputError extends Error {}

export interface StayExtensionScheduleInput {
  originalCheckInDate: string;
  originalCheckInTime?: string | null;
  previousCheckOutDate: string;
  previousCheckOutTime?: string | null;
  extensionStartDate: string;
  extensionStartTime: string;
  newCheckOutDate: string;
  newCheckOutTime: string;
}

export interface StayExtensionScheduleResult {
  originalCheckInDate: string;
  originalCheckInTime: string;
  previousCheckOutDate: string;
  previousCheckOutTime: string;
  extensionStartDate: string;
  extensionStartTime: string;
  newCheckOutDate: string;
  newCheckOutTime: string;
  previousDays: number;
  newDays: number;
  extensionDays: number;
  conflictCheckStartDate: string;
}

export interface StayExtensionUnitInput {
  roomId: string;
  bedId: string | null;
  dailyRate: number;
  currentStayAmount: number;
  isActive: boolean;
}

export interface StayExtensionUnitResult extends StayExtensionUnitInput {
  newStayAmount: number;
}

export interface StayExtensionPricingResult {
  units: StayExtensionUnitResult[];
  previousDays: number;
  newDays: number;
  extensionDays: number;
  accommodationRate: number;
  previousAccommodationAmount: number;
  newAccommodationAmount: number;
  additionalMemberAmount: number;
  previousTotalAmount: number;
  newTotalAmount: number;
  deltaAmount: number;
  totalPaid: number;
  creditMemoAmount: number;
  amountDue: number;
}

const isValidDateOnly = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  return !Number.isNaN(timestamp) && new Date(timestamp).toISOString().startsWith(value);
};

const normalizeTime = (value: string | null | undefined, fallback: string): string => {
  const match = value?.match(/^(?:[01]\d|2[0-3]):[0-5]\d/)?.[0];
  return match && isBookingTime(match) ? match : fallback;
};

const toIstMs = (date: string, time: string): number => {
  if (!isValidDateOnly(date)) {
    throw new StayExtensionInputError("Dates must use YYYY-MM-DD format.");
  }
  if (!isBookingTime(time)) {
    throw new StayExtensionInputError("Times must use HH:mm format.");
  }
  const ms = Date.parse(`${date}T${time}:00+05:30`);
  if (Number.isNaN(ms)) {
    throw new StayExtensionInputError("Invalid extension date or time.");
  }
  return ms;
};

const computeStayDays = (startMs: number, endMs: number): number =>
  Math.max(1, Math.ceil((endMs - startMs) / MILLISECONDS_PER_DAY));

export function validateStayExtensionSchedule(
  input: StayExtensionScheduleInput,
): StayExtensionScheduleResult {
  const originalCheckInDate = input.originalCheckInDate.slice(0, 10);
  const previousCheckOutDate = input.previousCheckOutDate.slice(0, 10);
  const originalCheckInTime = normalizeTime(input.originalCheckInTime, BOOKING_CHECK_IN_TIME);
  const previousCheckOutTime = normalizeTime(input.previousCheckOutTime, BOOKING_CHECK_OUT_TIME);
  const extensionStartDate = input.extensionStartDate.trim();
  const extensionStartTime = input.extensionStartTime.trim();
  const newCheckOutDate = input.newCheckOutDate.trim();
  const newCheckOutTime = input.newCheckOutTime.trim();

  const originalCheckInMs = toIstMs(originalCheckInDate, originalCheckInTime);
  const previousCheckOutMs = toIstMs(previousCheckOutDate, previousCheckOutTime);
  const extensionStartMs = toIstMs(extensionStartDate, extensionStartTime);
  const newCheckOutMs = toIstMs(newCheckOutDate, newCheckOutTime);

  if (extensionStartMs < originalCheckInMs) {
    throw new StayExtensionInputError(
      "Extension start date and time cannot be before the booking check-in date and time.",
    );
  }
  if (newCheckOutMs <= extensionStartMs) {
    throw new StayExtensionInputError(
      "New expected check-out date and time must be after the extension start date and time.",
    );
  }
  if (newCheckOutMs <= previousCheckOutMs) {
    throw new StayExtensionInputError(
      "New expected check-out date and time must be later than the current expected check-out. Use Pre Check-Out for early departure.",
    );
  }

  const previousDays = computeStayDays(originalCheckInMs, previousCheckOutMs);
  const newDays = computeStayDays(originalCheckInMs, newCheckOutMs);
  const extensionDays = Math.max(0, newDays - previousDays);
  const conflictCheckStartDate =
    previousCheckOutDate < extensionStartDate ? previousCheckOutDate : extensionStartDate;

  return {
    originalCheckInDate,
    originalCheckInTime,
    previousCheckOutDate,
    previousCheckOutTime,
    extensionStartDate,
    extensionStartTime,
    newCheckOutDate,
    newCheckOutTime,
    previousDays,
    newDays,
    extensionDays,
    conflictCheckStartDate,
  };
}

export function calculateStayExtensionPricing(input: {
  units: StayExtensionUnitInput[];
  previousDays: number;
  newDays: number;
  additionalMemberAmount: number;
  previousTotalAmount: number;
  totalPaid: number;
  creditMemoAmount: number;
}): StayExtensionPricingResult {
  if (input.units.length === 0) {
    throw new StayExtensionInputError("No accommodation units were found for pricing.");
  }
  if (input.units.some((unit) => !Number.isFinite(unit.dailyRate) || unit.dailyRate <= 0)) {
    throw new StayExtensionInputError("Every accommodation unit must have a valid daily rate.");
  }

  const units: StayExtensionUnitResult[] = input.units.map((unit) => {
    const currentAmount = roundCheckoutMoney(unit.currentStayAmount);
    const extendedAmount = unit.isActive
      ? Math.max(currentAmount, roundCheckoutMoney(unit.dailyRate * input.newDays))
      : currentAmount;
    return {
      ...unit,
      currentStayAmount: currentAmount,
      newStayAmount: extendedAmount,
    };
  });

  const previousAccommodationAmount = roundCheckoutMoney(
    units.reduce((sum, unit) => sum + unit.currentStayAmount, 0),
  );
  const newAccommodationAmount = roundCheckoutMoney(
    units.reduce((sum, unit) => sum + unit.newStayAmount, 0),
  );
  const unitRateSum = units.reduce((sum, unit) => sum + unit.dailyRate, 0);
  const accommodationRate = roundCheckoutMoney(unitRateSum / units.length);
  const additionalMemberAmount = Math.max(0, roundCheckoutMoney(input.additionalMemberAmount));
  const previousTotalAmount = roundCheckoutMoney(input.previousTotalAmount);
  const newTotalAmount = roundCheckoutMoney(newAccommodationAmount + additionalMemberAmount);
  const deltaAmount = roundCheckoutMoney(newTotalAmount - previousTotalAmount);
  const totalPaid = Math.max(0, roundCheckoutMoney(input.totalPaid));
  const creditMemoAmount = Math.min(
    newTotalAmount,
    Math.max(0, roundCheckoutMoney(input.creditMemoAmount)),
  );
  const amountDue = Math.max(0, roundCheckoutMoney(newTotalAmount - creditMemoAmount - totalPaid));

  return {
    units,
    previousDays: input.previousDays,
    newDays: input.newDays,
    extensionDays: Math.max(0, input.newDays - input.previousDays),
    accommodationRate,
    previousAccommodationAmount,
    newAccommodationAmount,
    additionalMemberAmount,
    previousTotalAmount,
    newTotalAmount,
    deltaAmount,
    totalPaid,
    creditMemoAmount,
    amountDue,
  };
}
