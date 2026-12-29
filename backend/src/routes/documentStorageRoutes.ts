import express, { Router, type Request, type Response } from "express";
import {
  getDocumentStorageOverview,
  isDocumentCategory,
  saveDocumentFile,
  syncBookingDocumentsToStorage,
} from "../services/documentStorage.js";

const router = Router();

const canManageDocuments = (req: Request): boolean =>
  ["ADMIN", "RECEPTIONIST"].includes(String(req.authUser?.role ?? "").toUpperCase());

const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
]);

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

router.get("/directories", (req: Request, res: Response): void => {
  if (!canManageDocuments(req)) {
    res.status(403).json({ success: false, message: "Document storage access is not allowed." });
    return;
  }
  try {
    res.json({ success: true, ...getDocumentStorageOverview() });
  } catch (error) {
    console.error("Document storage overview error:", error);
    res.status(500).json({ success: false, message: "Unable to load document storage folders." });
  }
});

router.post(
  "/auto-save",
  express.json({ limit: "25mb" }),
  (req: Request, res: Response): void => {
    if (!canManageDocuments(req)) {
      res.status(403).json({ success: false, message: "Document auto-save access is not allowed." });
      return;
    }

    const { category, fileName, contentBase64, mimeType, subfolder } = req.body ?? {};
    if (!isDocumentCategory(category)) {
      res.status(400).json({ success: false, message: "A valid document category is required." });
      return;
    }
    if (typeof fileName !== "string" || !fileName.trim()) {
      res.status(400).json({ success: false, message: "A valid file name is required." });
      return;
    }
    if (typeof contentBase64 !== "string" || !contentBase64.trim()) {
      res.status(400).json({ success: false, message: "Document content is required." });
      return;
    }

    const resolvedMime =
      typeof mimeType === "string" && ALLOWED_MIME_TYPES.has(mimeType)
        ? mimeType
        : "application/pdf";

    let content: Buffer;
    try {
      const normalized = contentBase64.replace(/^data:[^;]+;base64,/, "");
      content = Buffer.from(normalized, "base64");
    } catch {
      res.status(400).json({ success: false, message: "Invalid base64 document content." });
      return;
    }

    if (content.length === 0 || content.length > 20 * 1024 * 1024) {
      res.status(400).json({ success: false, message: "Document size must be between 1 byte and 20 MB." });
      return;
    }

    try {
      const saved = saveDocumentFile({
        category,
        fileName,
        content,
        mimeType: resolvedMime,
        subfolder: typeof subfolder === "string" ? subfolder : undefined,
      });
      res.status(201).json({ success: true, ...saved });
    } catch (error) {
      console.error("Document auto-save error:", error);
      res.status(500).json({ success: false, message: "Unable to auto-save the document." });
    }
  },
);

router.post("/booking/:bookingId/sync", async (req: Request, res: Response): Promise<void> => {
  if (!canManageDocuments(req)) {
    res.status(403).json({ success: false, message: "Document sync access is not allowed." });
    return;
  }
  const bookingId = typeof req.params.bookingId === "string" ? req.params.bookingId : "";
  if (!UUID_PATTERN.test(bookingId)) {
    res.status(400).json({ success: false, message: "A valid booking ID is required." });
    return;
  }

  try {
    const result = await syncBookingDocumentsToStorage(bookingId);
    res.json({ success: true, ...result });
  } catch (error) {
    console.error("Booking document sync error:", error);
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Unable to sync booking documents.",
    });
  }
});

export default router;
