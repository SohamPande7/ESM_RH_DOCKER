export interface CheckoutSettlementQuote {
  original_amount: number;
  original_paid: number;
  is_credit_memo: boolean;
  credit_memo_amount: number;
  total_additional_charges: number;
  total_payable: number;
  settlement_paid: number;
  amount_due: number;
}

export function roundCheckoutMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function calculateCheckoutSettlement(
  originalAmount: number,
  originalPaid: number,
  settlementPaid: number,
  isCreditMemo = false,
  creditMemoAmount?: number,
): CheckoutSettlementQuote {
  const original = roundCheckoutMoney(originalAmount);
  const paid = roundCheckoutMoney(originalPaid);
  const settled = roundCheckoutMoney(settlementPaid);
  const rawCreditMemo = isCreditMemo
    ? Math.max(0, roundCheckoutMoney(creditMemoAmount ?? original))
    : 0;
  const coveredCreditMemo = Math.min(original, rawCreditMemo);
  const totalPayable = Math.max(0, roundCheckoutMoney(original - coveredCreditMemo));
  const amountDue = Math.max(0, roundCheckoutMoney(totalPayable - paid - settled));
  return {
    original_amount: original,
    original_paid: paid,
    is_credit_memo: isCreditMemo,
    credit_memo_amount: coveredCreditMemo,
    total_additional_charges: 0,
    total_payable: totalPayable,
    settlement_paid: settled,
    amount_due: amountDue,
  };
}
