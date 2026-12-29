import assert from "node:assert/strict";
import { test } from "node:test";
import { getCheckoutWindow } from "../src/services/checkoutWindow.js";

test("checkout changes from pre checkout to scheduled at midnight in India", () => {
  const beforeMidnight = getCheckoutWindow("2026-12-13", new Date("2026-12-12T18:29:59.999Z"));
  const atMidnight = getCheckoutWindow("2026-12-13", new Date("2026-12-12T18:30:00.000Z"));

  assert.equal(beforeMidnight.type, "PRE_CHECKOUT");
  assert.equal(beforeMidnight.isOverdue, false);
  assert.equal(atMidnight.type, "SCHEDULED");
  assert.equal(atMidnight.isOverdue, false);
});

test("checkout stays SCHEDULED after the 1 PM IST deadline with isOverdue set immediately and zero grace period", () => {
  const atDeadline = new Date("2026-12-13T13:00:00+05:30");
  const oneSecondLate = new Date("2026-12-13T13:00:01+05:30");
  const hoursLate = new Date("2026-12-13T18:45:00+05:30");

  const scheduled = getCheckoutWindow("2026-12-13", atDeadline);
  const justOverdue = getCheckoutWindow("2026-12-13", oneSecondLate);
  const overdue = getCheckoutWindow("2026-12-13", hoursLate);

  assert.equal(scheduled.type, "SCHEDULED");
  assert.equal(scheduled.isOverdue, false);
  assert.equal(justOverdue.type, "SCHEDULED");
  assert.equal(justOverdue.isOverdue, true);
  assert.equal(overdue.type, "SCHEDULED");
  assert.equal(overdue.isOverdue, true);
});
