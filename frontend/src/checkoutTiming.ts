export type CheckoutType = "SCHEDULED" | "PRE_CHECKOUT";

interface CheckoutFlags {
  is_early_checkout?: boolean;
  is_final_checkout_group?: boolean;
  has_prior_early_checkout?: boolean;
}

export function checkoutTypeFor(guest: CheckoutFlags): CheckoutType {
  return guest.is_early_checkout ? "PRE_CHECKOUT" : "SCHEDULED";
}

export function needsCheckoutRefundDecision(guest: CheckoutFlags): boolean {
  return guest.is_final_checkout_group !== false &&
    Boolean(guest.is_early_checkout || guest.has_prior_early_checkout);
}

export const checkoutTypeLabels: Record<CheckoutType, string> = {
  SCHEDULED: "Normal Check-out",
  PRE_CHECKOUT: "Pre Check-out",
};
