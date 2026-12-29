import { useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "../api";
import { formatActualStay, formatExpectedStay } from "../stayTimes";
import "./ReCheckInModal.css";

export interface ReCheckInTarget {
  booking_id: string;
  booking_reference: string;
  room_id: string;
  room_number: string;
  bed_id?: string | null;
  bed_number?: number | null;
  allotment_ids?: string[];
  guest_label: string;
  actual_check_in_at?: string | null;
  expected_check_out_date: string;
  expected_check_out_time?: string | null;
  is_checkout_overdue?: boolean;
}

export interface ReCheckInResult {
  message: string;
  extension: {
    id: string;
    new_check_out_date: string;
    new_check_out_time: string;
    delta_amount: number | string;
    payment_amount?: number | string | null;
  };
  pricing_updated: boolean;
  amount_due: number | null;
}

interface ReCheckInQuoteResponse {
  available: boolean;
  conflict_message: string | null;
  conflict_booking_reference: string | null;
  scope_type: "ROOM" | "BED";
  pricing: {
    previous_days: number;
    new_days: number;
    extension_days: number;
    previous_total_amount: number;
    new_total_amount: number;
    delta_amount: number;
    total_paid: number;
    credit_memo_amount: number;
    amount_due: number;
  } | null;
}

function getCurrentIstParts() {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date()).map((part) => [part.type, part.value]),
  );
  const hour = parts.hour === "24" ? "00" : parts.hour;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${hour}:${parts.minute}`,
  };
}

function addDays(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.slice(0, 10).split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

function money(value: number) {
  return `₹${Number(value || 0).toFixed(2)}`;
}

export default function ReCheckInModal({
  target,
  onClose,
  onCompleted,
}: {
  target: ReCheckInTarget;
  onClose: () => void;
  onCompleted: (result: ReCheckInResult) => void;
}) {
  const initialIst = useMemo(() => getCurrentIstParts(), []);
  const currentCheckoutDate = target.expected_check_out_date.slice(0, 10);
  const currentCheckoutTime = target.expected_check_out_time?.slice(0, 5) || "13:00";
  const defaultNewCheckoutDate = addDays(
    currentCheckoutDate >= initialIst.date ? currentCheckoutDate : initialIst.date,
    1,
  );

  const [extensionStartDate, setExtensionStartDate] = useState(initialIst.date);
  const [extensionStartTime, setExtensionStartTime] = useState(initialIst.time);
  const [newCheckOutDate, setNewCheckOutDate] = useState(defaultNewCheckoutDate);
  const [newCheckOutTime, setNewCheckOutTime] = useState(currentCheckoutTime);
  const [remarks, setRemarks] = useState("");
  const [quote, setQuote] = useState<ReCheckInQuoteResponse | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState("");
  const [collectPaymentNow, setCollectPaymentNow] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "ONLINE" | "UPI" | "CHEQUE">("CASH");
  const [transactionNumber, setTransactionNumber] = useState("");
  const [chequeDate, setChequeDate] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const idempotencyKey = useRef<string>(crypto.randomUUID());

  const scopeBody = useMemo(
    () => ({
      booking_id: target.booking_id,
      ...(target.allotment_ids?.length
        ? { allotment_ids: target.allotment_ids }
        : { room_id: target.room_id }),
    }),
    [target.allotment_ids, target.booking_id, target.room_id],
  );

  useEffect(() => {
    idempotencyKey.current = crypto.randomUUID();
  }, [extensionStartDate, extensionStartTime, newCheckOutDate, newCheckOutTime, collectPaymentNow, paymentAmount, paymentMethod, transactionNumber, chequeDate, remarks]);

  useEffect(() => {
    if (!extensionStartDate || !extensionStartTime || !newCheckOutDate || !newCheckOutTime) {
      setQuote(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void (async () => {
        setQuoteLoading(true);
        setQuoteError("");
        try {
          const response = await apiFetch("http://localhost:5000/api/check-outs/re-check-in/quote", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
              ...scopeBody,
              extension_start_date: extensionStartDate,
              extension_start_time: extensionStartTime,
              new_check_out_date: newCheckOutDate,
              new_check_out_time: newCheckOutTime,
            }),
          });
          const data = await response.json();
          if (!response.ok) {
            throw new Error(data.message || "Unable to verify extension availability.");
          }
          setQuote(data as ReCheckInQuoteResponse);
          const suggested = data.pricing?.amount_due ?? 0;
          if (suggested <= 0) {
            setCollectPaymentNow(false);
            setPaymentAmount("");
          } else {
            setPaymentAmount((current) =>
              current && Number(current) > 0 && Number(current) <= suggested
                ? current
                : String(Number(suggested).toFixed(2)),
            );
          }
        } catch (err) {
          if (controller.signal.aborted) return;
          setQuote(null);
          setQuoteError(err instanceof Error ? err.message : "Unable to verify extension availability.");
        } finally {
          if (!controller.signal.aborted) setQuoteLoading(false);
        }
      })();
    }, 250);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [scopeBody, extensionStartDate, extensionStartTime, newCheckOutDate, newCheckOutTime]);

  const submit = async () => {
    if (submitting || quoteLoading || !quote?.available) return;
    setSubmitError("");
    const parsedPaymentAmount = Number(paymentAmount);
    if (collectPaymentNow) {
      if (!quote.pricing || quote.pricing.amount_due <= 0) {
        setSubmitError("There is no pending balance to collect.");
        return;
      }
      if (!Number.isFinite(parsedPaymentAmount) || parsedPaymentAmount <= 0 || parsedPaymentAmount > quote.pricing.amount_due + 0.01) {
        setSubmitError("Enter a payment amount greater than zero and up to the updated balance due.");
        return;
      }
      if (paymentMethod !== "CASH" && !transactionNumber.trim()) {
        setSubmitError(paymentMethod === "CHEQUE" ? "Cheque number is required." : "Transaction/reference number is required.");
        return;
      }
      if (paymentMethod === "CHEQUE" && !chequeDate) {
        setSubmitError("Cheque date is required.");
        return;
      }
    }

    setSubmitting(true);
    try {
      const response = await apiFetch("http://localhost:5000/api/check-outs/re-check-in", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey.current,
        },
        body: JSON.stringify({
          ...scopeBody,
          extension_start_date: extensionStartDate,
          extension_start_time: extensionStartTime,
          new_check_out_date: newCheckOutDate,
          new_check_out_time: newCheckOutTime,
          remarks: remarks.trim() || undefined,
          payment: collectPaymentNow
            ? {
                amount: parsedPaymentAmount,
                payment_method: paymentMethod,
                transaction_number: paymentMethod === "CASH" ? undefined : transactionNumber.trim(),
                cheque_date: paymentMethod === "CHEQUE" ? chequeDate : undefined,
              }
            : undefined,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.message || "Unable to complete Re-Check-In.");
      }
      onCompleted(data as ReCheckInResult);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Unable to complete Re-Check-In.");
    } finally {
      setSubmitting(false);
    }
  };

  const canSubmit =
    !submitting &&
    !quoteLoading &&
    Boolean(quote?.available) &&
    Boolean(extensionStartDate && extensionStartTime && newCheckOutDate && newCheckOutTime);

  return (
    <div className="recheckin-backdrop" role="presentation">
      <section
        className="recheckin-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="recheckin-modal-title"
      >
        <div className="recheckin-header">
          <div>
            <p className="recheckin-eyebrow">IN-PLACE STAY EXTENSION</p>
            <h2 id="recheckin-modal-title">Re-Check-In · {target.booking_reference}</h2>
          </div>
          {target.is_checkout_overdue && (
            <span className="recheckin-overdue-pill">CHECKOUT OVERDUE</span>
          )}
        </div>

        <div className="recheckin-meta">
          <div>
            <span>Accommodation</span>
            <strong>
              {target.room_number}
              {target.bed_number != null ? ` · Bed ${target.bed_number}` : ""}
            </strong>
          </div>
          <div>
            <span>Guest(s)</span>
            <strong>{target.guest_label}</strong>
          </div>
          <div>
            <span>Original Check-in (preserved)</span>
            <strong>{formatActualStay(target.actual_check_in_at)}</strong>
          </div>
          <div>
            <span>Current Expected Check-out</span>
            <strong>{formatExpectedStay(currentCheckoutDate, currentCheckoutTime)} IST</strong>
          </div>
        </div>

        <p className="recheckin-note">
          Extends this booking in-place without checking out or triggering housekeeping. Original check-in time is preserved and zero late/delay fee is charged.
        </p>

        <div className="recheckin-grid">
          <label className="recheckin-field">
            Extension Start Date
            <input
              type="date"
              value={extensionStartDate}
              disabled={submitting}
              onChange={(event) => setExtensionStartDate(event.target.value)}
            />
          </label>
          <label className="recheckin-field">
            Extension Start Time (IST)
            <input
              type="time"
              value={extensionStartTime}
              disabled={submitting}
              onChange={(event) => setExtensionStartTime(event.target.value)}
            />
          </label>
          <label className="recheckin-field">
            New Expected Check-out Date
            <input
              type="date"
              value={newCheckOutDate}
              min={extensionStartDate || currentCheckoutDate}
              disabled={submitting}
              onChange={(event) => setNewCheckOutDate(event.target.value)}
            />
          </label>
          <label className="recheckin-field">
            New Expected Check-out Time (IST)
            <input
              type="time"
              value={newCheckOutTime}
              disabled={submitting}
              onChange={(event) => setNewCheckOutTime(event.target.value)}
            />
          </label>
        </div>

        {quoteLoading && (
          <div className="recheckin-quote" role="status">
            <p className="recheckin-quote-status">Checking room/bed availability and recalculating stay charges…</p>
          </div>
        )}

        {!quoteLoading && quoteError && (
          <p className="recheckin-error" role="alert">{quoteError}</p>
        )}

        {!quoteLoading && quote && (
          <div className={`recheckin-quote ${quote.available ? "available" : "unavailable"}`} role="status">
            <p className="recheckin-quote-status">
              {quote.available
                ? "Available for extension — no conflicting booking found."
                : quote.conflict_message || "Accommodation is unavailable for the selected dates."}
            </p>
            {quote.pricing && (
              <div className="recheckin-quote-grid">
                <div>
                  <span>Stay Days</span>
                  <strong>{quote.pricing.previous_days} → {quote.pricing.new_days}</strong>
                </div>
                <div>
                  <span>Previous Total</span>
                  <strong>{money(quote.pricing.previous_total_amount)}</strong>
                </div>
                <div>
                  <span>New Total</span>
                  <strong>{money(quote.pricing.new_total_amount)}</strong>
                </div>
                <div>
                  <span>Extension Charge</span>
                  <strong>{money(quote.pricing.delta_amount)}</strong>
                </div>
                <div>
                  <span>Already Paid</span>
                  <strong>{money(quote.pricing.total_paid)}</strong>
                </div>
                {quote.pricing.credit_memo_amount > 0 && (
                  <div>
                    <span>Credit Memo Covered</span>
                    <strong>{money(quote.pricing.credit_memo_amount)}</strong>
                  </div>
                )}
                <div>
                  <span>Updated Balance Due</span>
                  <strong>{money(quote.pricing.amount_due)}</strong>
                </div>
              </div>
            )}
          </div>
        )}

        {quote?.available && quote.pricing && quote.pricing.amount_due > 0 && (
          <div className="recheckin-payment-box">
            <label className="recheckin-payment-toggle">
              <input
                type="checkbox"
                checked={collectPaymentNow}
                disabled={submitting}
                onChange={(event) => setCollectPaymentNow(event.target.checked)}
              />
              Collect payment now (optional — otherwise due at final checkout)
            </label>
            {collectPaymentNow && (
              <div className="recheckin-grid" style={{ marginTop: 12, marginBottom: 0 }}>
                <label className="recheckin-field">
                  Amount (₹)
                  <input
                    type="number"
                    min="0.01"
                    max={quote.pricing.amount_due}
                    step="0.01"
                    value={paymentAmount}
                    disabled={submitting}
                    onChange={(event) => setPaymentAmount(event.target.value)}
                  />
                </label>
                <label className="recheckin-field">
                  Payment Method
                  <select
                    value={paymentMethod}
                    disabled={submitting}
                    onChange={(event) => setPaymentMethod(event.target.value as typeof paymentMethod)}
                  >
                    <option value="CASH">Cash</option>
                    <option value="ONLINE">Online</option>
                    <option value="UPI">UPI</option>
                    <option value="CHEQUE">Cheque</option>
                  </select>
                </label>
                {paymentMethod !== "CASH" && (
                  <label className="recheckin-field">
                    {paymentMethod === "CHEQUE" ? "Cheque Number" : "Transaction / Ref No."}
                    <input
                      value={transactionNumber}
                      disabled={submitting}
                      onChange={(event) => setTransactionNumber(event.target.value)}
                    />
                  </label>
                )}
                {paymentMethod === "CHEQUE" && (
                  <label className="recheckin-field">
                    Cheque Date
                    <input
                      type="date"
                      value={chequeDate}
                      disabled={submitting}
                      onChange={(event) => setChequeDate(event.target.value)}
                    />
                  </label>
                )}
              </div>
            )}
          </div>
        )}

        <label className="recheckin-field">
          Remarks (optional)
          <textarea
            value={remarks}
            disabled={submitting}
            placeholder="Reason for extension or receptionist notes…"
            onChange={(event) => setRemarks(event.target.value)}
          />
        </label>

        {submitError && <p className="recheckin-error" role="alert">{submitError}</p>}

        <div className="recheckin-actions">
          <button type="button" className="recheckin-btn-secondary" disabled={submitting} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="recheckin-btn-primary" disabled={!canSubmit} onClick={() => void submit()}>
            {submitting ? "Extending…" : "Confirm Re-Check-In"}
          </button>
        </div>
      </section>
    </div>
  );
}
