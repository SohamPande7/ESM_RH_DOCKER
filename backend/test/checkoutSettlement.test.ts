import assert from "node:assert/strict";
import test from "node:test";
import { calculateCheckoutSettlement } from "../src/services/checkoutSettlement.js";

test("collects remaining original balance with zero late/delay charges", () => {
  const quote = calculateCheckoutSettlement(2000, 500, 0);
  assert.equal(quote.original_paid, 500);
  assert.equal(quote.total_additional_charges, 0);
  assert.equal(quote.total_payable, 2000);
  assert.equal(quote.amount_due, 1500);
});

test("settlement payments are not double counted", () => {
  const quote = calculateCheckoutSettlement(2000, 500, 300);
  assert.equal(quote.original_paid, 500);
  assert.equal(quote.amount_due, 1200);
});

test("Credit Memo principal is excluded while extended balance above the memo remains due", () => {
  const unextended = calculateCheckoutSettlement(50, 0, 0, true, 50);
  assert.equal(unextended.is_credit_memo, true);
  assert.equal(unextended.credit_memo_amount, 50);
  assert.equal(unextended.total_payable, 0);
  assert.equal(unextended.amount_due, 0);

  const extended = calculateCheckoutSettlement(120, 20, 0, true, 50);
  assert.equal(extended.is_credit_memo, true);
  assert.equal(extended.credit_memo_amount, 50);
  assert.equal(extended.total_payable, 70);
  assert.equal(extended.amount_due, 50);
});
