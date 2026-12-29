import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pool } from "../config/db.js";
import {
  decryptBookingDocument,
  getDocumentEncryptionKey,
} from "./bookingDocuments.js";

export const DOCUMENT_CATEGORIES = [
  "bills",
  "invoices",
  "booking-applications",
  "refund-memos",
  "cancellations",
  "credit-memo-settlements",
  "reports",
  "payment-transactions",
  "booking-documents",
  "feedback",
] as const;

export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

const CATEGORY_SET = new Set<string>(DOCUMENT_CATEGORIES);

const MIME_EXTENSIONS: Record<string, string> = {
  "application/pdf": ".pdf",
  "image/jpeg": ".jpg",
  "image/png": ".png",
};

export function getDocumentsRootDir(): string {
  const configured = process.env.DOCUMENTS_STORAGE_DIR?.trim();
  return configured
    ? path.resolve(configured)
    : path.resolve(process.cwd(), "storage", "documents");
}

export function isDocumentCategory(value: unknown): value is DocumentCategory {
  return typeof value === "string" && CATEGORY_SET.has(value);
}

export function sanitizeStorageSegment(raw: string, fallback = "document"): string {
  const cleaned = String(raw ?? "")
    .normalize("NFKC")
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/\.{2,}/g, ".")
    .replace(/^[.\s-]+|[.\s-]+$/g, "")
    .slice(0, 120);
  return cleaned || fallback;
}

export function sanitizeStorageFileName(
  rawName: string,
  mimeType = "application/pdf",
): string {
  const expectedExt = MIME_EXTENSIONS[mimeType] ?? ".pdf";
  const base = sanitizeStorageSegment(
    String(rawName ?? "").replace(/\.(pdf|jpg|jpeg|png)$/i, ""),
    "document",
  );
  return `${base}${expectedExt}`;
}

export function ensureDocumentStorageDirs(): string {
  const rootDir = getDocumentsRootDir();
  fs.mkdirSync(rootDir, { recursive: true });
  for (const category of DOCUMENT_CATEGORIES) {
    fs.mkdirSync(path.join(rootDir, category), { recursive: true });
  }
  return rootDir;
}

function assertInsideRoot(rootDir: string, targetPath: string): void {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  const prefix = resolvedRoot.endsWith(path.sep)
    ? resolvedRoot
    : `${resolvedRoot}${path.sep}`;
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(prefix)) {
    throw new Error("Invalid storage path.");
  }
}

export function saveDocumentFile(params: {
  category: DocumentCategory;
  fileName: string;
  content: Buffer;
  mimeType?: string;
  subfolder?: string;
}): {
  category: DocumentCategory;
  fileName: string;
  relativePath: string;
  fullPath: string;
  bytes: number;
} {
  if (!isDocumentCategory(params.category)) {
    throw new Error("Unsupported document category.");
  }
  if (!params.content || params.content.length === 0) {
    throw new Error("Document content is empty.");
  }

  const rootDir = ensureDocumentStorageDirs();
  const safeName = sanitizeStorageFileName(
    params.fileName,
    params.mimeType || "application/pdf",
  );
  const targetDir = params.subfolder?.trim()
    ? path.join(rootDir, params.category, sanitizeStorageSegment(params.subfolder, "item"))
    : path.join(rootDir, params.category);

  assertInsideRoot(rootDir, targetDir);
  fs.mkdirSync(targetDir, { recursive: true });

  const fullPath = path.join(targetDir, safeName);
  assertInsideRoot(rootDir, fullPath);

  const tmpPath = path.join(targetDir, `.${safeName}.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(tmpPath, params.content);
    fs.renameSync(tmpPath, fullPath);
  } catch (error) {
    if (fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
    }
    throw error;
  }

  return {
    category: params.category,
    fileName: safeName,
    relativePath: path.relative(rootDir, fullPath).split(path.sep).join("/"),
    fullPath,
    bytes: params.content.length,
  };
}

function countFilesRecursive(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let count = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) count += countFilesRecursive(entryPath);
    else if (entry.isFile()) count += 1;
  }
  return count;
}

export function getDocumentStorageOverview(): {
  rootDir: string;
  directories: Array<{
    category: DocumentCategory;
    path: string;
    relativePath: string;
    fileCount: number;
  }>;
} {
  const rootDir = ensureDocumentStorageDirs();
  return {
    rootDir,
    directories: DOCUMENT_CATEGORIES.map((category) => {
      const dir = path.join(rootDir, category);
      return {
        category,
        path: dir,
        relativePath: `storage/documents/${category}`,
        fileCount: countFilesRecursive(dir),
      };
    }),
  };
}

export async function syncBookingDocumentsToStorage(bookingId: string): Promise<{
  bookingReference: string;
  saved: string[];
  skipped: number;
}> {
  const bookingResult = await pool.query<{
    booking_reference: string;
    applicant_name: string | null;
  }>(
    `
    SELECT b.booking_reference, sm.full_name AS applicant_name
    FROM bookings b
    LEFT JOIN booking_service_members sm ON sm.booking_id = b.id
    WHERE b.id = $1
    `,
    [bookingId],
  );
  const booking = bookingResult.rows[0];
  if (!booking) {
    throw new Error("Booking not found.");
  }

  const docsResult = await pool.query<{
    id: string;
    person_type: "BOOKING_PERSON" | "OCCUPANT";
    guest_name: string | null;
    content_type: string;
    encrypted_content: Buffer;
    iv: Buffer;
    auth_tag: Buffer;
  }>(
    `
    SELECT
      bd.id,
      bd.person_type,
      g.guest_name,
      bd.content_type,
      bd.encrypted_content,
      bd.iv,
      bd.auth_tag
    FROM booking_documents bd
    LEFT JOIN guests g ON g.id = bd.guest_id
    WHERE bd.booking_id = $1
    ORDER BY bd.person_type, bd.created_at, bd.id
    `,
    [bookingId],
  );

  const key = getDocumentEncryptionKey();
  const saved: string[] = [];
  let skipped = 0;
  let docIndex = 0;
  const folder = sanitizeStorageSegment(booking.booking_reference, bookingId);

  for (const row of docsResult.rows) {
    docIndex += 1;
    try {
      const content = decryptBookingDocument(
        row.encrypted_content,
        row.iv,
        row.auth_tag,
        key,
      );
      const personName = sanitizeStorageSegment(
        row.person_type === "BOOKING_PERSON"
          ? booking.applicant_name || "Applicant"
          : row.guest_name || "Occupant",
        "Person",
      );
      const stored = saveDocumentFile({
        category: "booking-documents",
        subfolder: folder,
        fileName: `${row.person_type}-${personName}-${docIndex}`,
        mimeType: row.content_type,
        content,
      });
      saved.push(stored.relativePath);
    } catch {
      skipped += 1;
    }
  }

  return {
    bookingReference: booking.booking_reference,
    saved,
    skipped,
  };
}
