import assert from "node:assert/strict";
import test from "node:test";
import {
  StayExtensionInputError,
  calculateStayExtensionPricing,
  validateStayExtensionSchedule,
} from "../src/services/stayExtension.js";

test("validateStayExtensionSchedule extends an overdue stay and computes updated stay days", () => {
  const schedule = validateStayExtensionSchedule({
    originalCheckInDate: "2026-12-27",
    originalCheckInTime: "13:00",
    previousCheckOutDate: "2026-12-28",
    previousCheckOutTime: "13:00",
    extensionStartDate: "2026-12-28",
    extensionStartTime: "15:30",
    newCheckOutDate: "2026-12-29",
    newCheckOutTime: "13:00",
  });

  assert.equal(schedule.previousDays, 1);
  assert.equal(schedule.newDays, 2);
  assert.equal(schedule.extensionDays, 1);
  assert.equal(schedule.conflictCheckStartDate, "2026-12-28");
});

test("validateStayExtensionSchedule supports same-day afternoon extensions", () => {
  const schedule = validateStayExtensionSchedule({
    originalCheckInDate: "2026-12-27",
    originalCheckInTime: "13:00",
    previousCheckOutDate: "2026-12-28",
    previousCheckOutTime: "13:00",
    extensionStartDate: "2026-12-28",
    extensionStartTime: "14:00",
    newCheckOutDate: "2026-12-28",
    newCheckOutTime: "20:00",
  });

  assert.equal(schedule.previousDays, 1);
  assert.equal(schedule.newDays, 2);
  assert.equal(schedule.extensionDays, 1);
});

test("validateStayExtensionSchedule rejects checkout dates that do not extend the stay", () => {
  assert.throws(
    () =>
      validateStayExtensionSchedule({
        originalCheckInDate: "2026-12-27",
        previousCheckOutDate: "2026-12-28",
        previousCheckOutTime: "13:00",
        extensionStartDate: "2026-12-28",
        extensionStartTime: "14:00",
        newCheckOutDate: "2026-12-28",
        newCheckOutTime: "13:00",
      }),
    StayExtensionInputError,
  );
  assert.throws(
    () =>
      validateStayExtensionSchedule({
        originalCheckInDate: "2026-12-27",
        previousCheckOutDate: "2026-12-28",
        previousCheckOutTime: "13:00",
        extensionStartDate: "2026-12-29",
        extensionStartTime: "10:00",
        newCheckOutDate: "2026-12-29",
        newCheckOutTime: "09:00",
      }),
    StayExtensionInputError,
  );
});

test("calculateStayExtensionPricing recalculates only active units and preserves checked-out bed charges", () => {
  const pricing = calculateStayExtensionPricing({
    units: [
      { roomId: "dm1", bedId: "bed1", dailyRate: 200, currentStayAmount: 200, isActive: false },
      { roomId: "dm1", bedId: "bed2", dailyRate: 200, currentStayAmount: 200, isActive: true },
    ],
    previousDays: 1,
    newDays: 3,
    additionalMemberAmount: 0,
    previousTotalAmount: 400,
    totalPaid: 400,
    creditMemoAmount: 0,
  });

  assert.equal(pricing.units[0].newStayAmount, 200);
  assert.equal(pricing.units[1].newStayAmount, 600);
  assert.equal(pricing.newAccommodationAmount, 800);
  assert.equal(pricing.newTotalAmount, 800);
  assert.equal(pricing.deltaAmount, 400);
  assert.equal(pricing.amountDue, 400);
});

test("calculateStayExtensionPricing subtracts credit memo coverage from balance due", () => {
  const pricing = calculateStayExtensionPricing({
    units: [
      { roomId: "ac1", bedId: null, dailyRate: 1000, currentStayAmount: 1000, isActive: true },
    ],
    previousDays: 1,
    newDays: 2,
    additionalMemberAmount: 0,
    previousTotalAmount: 1000,
    totalPaid: 0,
    creditMemoAmount: 1000,
  });

  assert.equal(pricing.newTotalAmount, 2000);
  assert.equal(pricing.deltaAmount, 1000);
  assert.equal(pricing.creditMemoAmount, 1000);
  assert.equal(pricing.amountDue, 1000);
});
