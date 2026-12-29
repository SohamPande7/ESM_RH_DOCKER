import { apiFetch } from "./api";

export type AutoSaveCategory =
  | "bills"
  | "invoices"
  | "booking-applications"
  | "refund-memos"
  | "cancellations"
  | "credit-memo-settlements"
  | "reports"
  | "payment-transactions"
  | "booking-documents"
  | "feedback";

const savedKeys = new Set<string>();
const syncedBookings = new Set<string>();

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export interface AutoSaveResult {
  category: AutoSaveCategory;
  fileName: string;
  relativePath: string;
  bytes: number;
}

export async function autoSavePdfToServer(
  category: AutoSaveCategory,
  fileName: string,
  pdfBytes: Uint8Array,
  options?: { subfolder?: string; force?: boolean },
): Promise<AutoSaveResult | null> {
  const dedupeKey = `${category}::${options?.subfolder ?? ""}::${fileName}`;
  if (!options?.force && savedKeys.has(dedupeKey)) {
    return null;
  }

  savedKeys.add(dedupeKey);
  try {
    const response = await apiFetch("http://localhost:5000/api/documents/auto-save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        category,
        fileName,
        subfolder: options?.subfolder,
        mimeType: "application/pdf",
        contentBase64: bytesToBase64(pdfBytes),
      }),
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      savedKeys.delete(dedupeKey);
      console.warn("Document auto-save failed:", category, fileName, data?.message);
      return null;
    }
    return {
      category,
      fileName: data.fileName,
      relativePath: `storage/documents/${data.relativePath}`,
      bytes: Number(data.bytes ?? pdfBytes.length),
    };
  } catch (error) {
    savedKeys.delete(dedupeKey);
    console.warn("Document auto-save failed:", category, fileName, error);
    return null;
  }
}

export async function syncBookingDocumentsToServer(bookingId: string): Promise<string[] | null> {
  if (!bookingId || syncedBookings.has(bookingId)) return null;
  syncedBookings.add(bookingId);
  try {
    const response = await apiFetch(
      `http://localhost:5000/api/documents/booking/${encodeURIComponent(bookingId)}/sync`,
      { method: "POST" },
    );
    const data = await response.json();
    if (!response.ok || !data.success) {
      syncedBookings.delete(bookingId);
      console.warn("Booking document sync failed:", bookingId, data?.message);
      return null;
    }
    return Array.isArray(data.saved) ? (data.saved as string[]) : [];
  } catch (error) {
    syncedBookings.delete(bookingId);
    console.warn("Booking document sync failed:", bookingId, error);
    return null;
  }
}

export interface ServerStorageDirectory {
  category: AutoSaveCategory;
  path: string;
  relativePath: string;
  fileCount: number;
}
