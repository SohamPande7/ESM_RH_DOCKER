import { formatTime } from "./components/cancellationFormat";

export interface FinalBillPdfStayRow {
  room_number: string;
  bed_number: number | null;
  guest_name?: string;
  check_in_at?: string | null;
  check_out_at?: string | null;
  daily_rate?: number | string | null;
  stay_days?: number | string | null;
  amount?: number | string | null;
}

export interface FinalBillPdfCreditMemoDetail {
  payment_date: string;
  payment_mode: string;
  amount: number | string;
  transaction_reference?: string | null;
  receipt_number?: string | null;
}

export interface FinalBillPdfData {
  id: string;
  booking_id: string;
  bill_number: string;
  bill_date?: string;
  generated_at?: string | null;
  booking_reference?: string;
  booking_person_name?: string;
  booking_guest_names?: string;
  guest_name?: string;
  mobile_number?: string;
  room_number?: string;
  bed_number?: number | null;
  category_name?: string;
  stay_days?: number;
  room_charges: number | string;
  food_charges: number | string;
  other_charges: number | string;
  discount_amount: number | string;
  total_amount: number | string;
  payment_status?: string;
  payment_method?: string | null;
  original_amount_paid?: number | string;
  additional_amount_paid?: number | string;
  amount_paid?: number | string;
  accommodation_rate_details?: FinalBillPdfStayRow[];
  additional_person_count?: number;
  additional_person_rate?: number;
  additional_person_charges?: number;
  other_relation_count?: number;
  other_relation_rate?: number;
  other_relation_charges?: number;
  credit_memo_settlement_details?: FinalBillPdfCreditMemoDetail[];
  pricing_source?: string;
  legacy_daily_rate?: number | null;
  legacy_authorization_reason?: string | null;
  show_signatures?: boolean;
}

interface JpegPage {
  jpeg: Uint8Array;
  width: number;
  height: number;
}

export function sanitizePdfBaseName(rawName: string): string {
  const cleaned = String(rawName || "document")
    .trim()
    .replace(/\.pdf$/i, "")
    .replace(/[<>:"/\\|?*]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[.\s-]+|[.\s-]+$/g, "");
  return cleaned || "document";
}

export function sanitizePdfFileName(rawName: string): string {
  return `${sanitizePdfBaseName(rawName)}.pdf`;
}

function money(value: number | string | undefined | null): string {
  return Number(value || 0).toFixed(2);
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/**
 * Builds a spec-compliant multi-page A4 PDF (PDF 1.4) wrapping DCTDecode JPEG page images.
 */
export function buildPdfFromJpegPages(pages: JpegPage[]): Uint8Array {
  if (pages.length === 0) {
    throw new Error("At least one page is required to generate a PDF.");
  }

  const encoder = new TextEncoder();
  const pageWidthPt = 595.28;
  const pageHeightPt = 841.89;

  // Object numbering:
  // 1 = Catalog, 2 = Pages, then per page: [pageObj, contentObj, imageObj]
  const pageIds = pages.map((_, index) => 3 + index * 3);
  const totalObjects = 2 + pages.length * 3;
  const objects: Array<{ id: number; body: Uint8Array }> = [
    {
      id: 1,
      body: encoder.encode("<< /Type /Catalog /Pages 2 0 R >>"),
    },
    {
      id: 2,
      body: encoder.encode(
        `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`,
      ),
    },
  ];

  pages.forEach((page, index) => {
    const pageId = 3 + index * 3;
    const contentId = pageId + 1;
    const imageId = pageId + 2;
    const imageName = `Im${index}`;
    const drawStream = `q ${pageWidthPt.toFixed(2)} 0 0 ${pageHeightPt.toFixed(2)} 0 0 cm /${imageName} Do Q`;
    const drawBytes = encoder.encode(drawStream);

    objects.push({
      id: pageId,
      body: encoder.encode(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidthPt.toFixed(2)} ${pageHeightPt.toFixed(2)}] ` +
          `/Resources << /XObject << /${imageName} ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`,
      ),
    });
    objects.push({
      id: contentId,
      body: concatBytes([
        encoder.encode(`<< /Length ${drawBytes.length} >>\nstream\n`),
        drawBytes,
        encoder.encode("\nendstream"),
      ]),
    });
    objects.push({
      id: imageId,
      body: concatBytes([
        encoder.encode(
          `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} ` +
            `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`,
        ),
        page.jpeg,
        encoder.encode("\nendstream"),
      ]),
    });
  });

  const chunks: Uint8Array[] = [];
  const offsets: number[] = new Array(totalObjects + 1).fill(0);
  let cursor = 0;

  const push = (bytes: Uint8Array) => {
    chunks.push(bytes);
    cursor += bytes.length;
  };

  // Binary comment marks the file as containing binary stream data.
  push(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  for (const obj of objects) {
    offsets[obj.id] = cursor;
    push(encoder.encode(`${obj.id} 0 obj\n`));
    push(obj.body);
    push(encoder.encode("\nendobj\n"));
  }

  const xrefOffset = cursor;
  let xref = `xref\n0 ${totalObjects + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= totalObjects; id += 1) {
    xref += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  push(encoder.encode(xref));

  return concatBytes(chunks);
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const safe = String(text || "");
  if (!safe) return [""];
  const words = safe.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

async function canvasToJpeg(canvas: HTMLCanvasElement): Promise<JpegPage> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => (result ? resolve(result) : reject(new Error("Unable to encode bill PDF page."))),
      "image/jpeg",
      0.93,
    );
  });
  return {
    jpeg: new Uint8Array(await blob.arrayBuffer()),
    width: canvas.width,
    height: canvas.height,
  };
}

export interface StructuredPdfSection {
  heading?: string;
  pairs?: Array<[string, string]>;
  table?: {
    headers: string[];
    rows: string[][];
    alignRightCols?: number[];
  };
  note?: string;
}

export interface StructuredPdfData {
  title: string;
  subtitle?: string;
  fileName: string;
  meta?: Array<[string, string]>;
  sections: StructuredPdfSection[];
  footerLabel?: string;
}

/**
 * Generates clean A4 Final Bill PDF bytes (PDF 1.4) without triggering a browser download.
 */
export async function generateFinalBillPdfBytes(bill: FinalBillPdfData): Promise<{ fileName: string; pdfBytes: Uint8Array }> {
  const fileName = sanitizePdfFileName(bill.bill_number);
  const pageW = 794; // A4 at 96 dpi
  const pageH = 1123;
  const scale = 2.5;
  const marginX = 48;
  const marginTop = 44;
  const footerReserve = 42;
  const contentW = pageW - marginX * 2;
  const maxY = pageH - footerReserve;

  const fontStack = '"Segoe UI", system-ui, -apple-system, Arial, sans-serif';
  const canvases: HTMLCanvasElement[] = [];

  const createPage = () => {
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(pageW * scale);
    canvas.height = Math.round(pageH * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas rendering is unavailable in this browser.");
    ctx.scale(scale, scale);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, pageW, pageH);
    ctx.textBaseline = "top";
    canvases.push(canvas);
    return ctx;
  };

  let ctx = createPage();
  let y = marginTop;

  const ensureSpace = (heightNeeded: number) => {
    if (y + heightNeeded > maxY) {
      ctx = createPage();
      y = marginTop;
    }
  };

  const logoSrc =
    document.querySelector<HTMLImageElement>(".checkout-followup-bill-brand img, .final-bill-brand img")?.currentSrc ||
    "/esm-rest-house-logo.png";
  const logoImg = await loadImage(logoSrc);

  // Header
  const headerStartY = y;
  let brandTextX = marginX;
  if (logoImg) {
    ctx.drawImage(logoImg, marginX, y, 52, 52);
    brandTextX = marginX + 66;
  }
  ctx.fillStyle = "#17233c";
  ctx.font = `700 20px ${fontStack}`;
  ctx.textAlign = "left";
  ctx.fillText("ESM REST HOUSE", brandTextX, y + 4);
  ctx.fillStyle = "#475569";
  ctx.font = `400 13px ${fontStack}`;
  ctx.fillText("Government Rest House", brandTextX, y + 30);

  ctx.textAlign = "right";
  ctx.fillStyle = "#17233c";
  ctx.font = `800 22px ${fontStack}`;
  ctx.fillText("FINAL BILL", marginX + contentW, y + 2);
  ctx.fillStyle = "#475569";
  ctx.font = `400 12.5px ${fontStack}`;
  ctx.fillText(`Bill No: ${bill.bill_number}`, marginX + contentW, y + 30);
  ctx.fillText(`Bill Date: ${bill.bill_date?.slice(0, 10) || "—"}`, marginX + contentW, y + 47);
  let rightBottom = y + 64;
  if (bill.generated_at) {
    ctx.fillText(`Generated at: ${formatTime(bill.generated_at)}`, marginX + contentW, y + 64);
    rightBottom = y + 81;
  }

  y = Math.max(headerStartY + 60, rightBottom) + 14;
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(marginX, y);
  ctx.lineTo(marginX + contentW, y);
  ctx.stroke();
  y += 22;

  // Guest & Stay Details (2-column)
  const colW = (contentW - 24) / 2;
  const drawDetailColumn = (x: number, heading: string, lines: Array<{ text: string; bold?: boolean }>) => {
    let localY = y;
    ctx.textAlign = "left";
    ctx.fillStyle = "#17233c";
    ctx.font = `800 12px ${fontStack}`;
    ctx.fillText(heading, x, localY);
    localY += 20;
    for (const item of lines) {
      ctx.fillStyle = item.bold ? "#17233c" : "#475569";
      ctx.font = `${item.bold ? 700 : 400} 13px ${fontStack}`;
      const wrapped = wrapText(ctx, item.text, colW);
      for (const line of wrapped) {
        ctx.fillText(line, x, localY);
        localY += 18;
      }
    }
    return localY;
  };

  const guestLines: Array<{ text: string; bold?: boolean }> = [
    { text: bill.booking_person_name || bill.guest_name || "—", bold: true },
  ];
  if (bill.booking_guest_names) guestLines.push({ text: `Guests: ${bill.booking_guest_names}` });
  guestLines.push({ text: `Mobile: ${bill.mobile_number || "—"}` });
  guestLines.push({ text: `Booking Ref: ${bill.booking_reference || "—"}` });

  const stayLines: Array<{ text: string; bold?: boolean }> = [
    { text: `Room: ${bill.room_number || "—"}${bill.bed_number == null ? "" : ` · Bed ${bill.bed_number}`}` },
    { text: `Category: ${bill.category_name || "—"}` },
    { text: `Billable days: ${bill.stay_days ?? "—"}` },
  ];

  const leftEnd = drawDetailColumn(marginX, "GUEST DETAILS", guestLines);
  const rightEnd = drawDetailColumn(marginX + colW + 24, "STAY DETAILS", stayLines);
  y = Math.max(leftEnd, rightEnd) + 18;

  // Stay timestamp table
  if (bill.accommodation_rate_details && bill.accommodation_rate_details.length > 0) {
    const drawStayHeader = () => {
      ensureSpace(44);
      ctx.fillStyle = "#17233c";
      ctx.font = `700 12.5px ${fontStack}`;
      ctx.textAlign = "left";
      ctx.fillText("Accommodation / Guest", marginX + 8, y + 8);
      ctx.fillText("Actual Check-in", marginX + contentW * 0.48, y + 8);
      ctx.textAlign = "right";
      ctx.fillText("Actual Check-out", marginX + contentW - 8, y + 8);
      y += 30;
      ctx.strokeStyle = "#94a3b8";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(marginX, y);
      ctx.lineTo(marginX + contentW, y);
      ctx.stroke();
    };

    drawStayHeader();
    for (const stay of bill.accommodation_rate_details) {
      const label = `${stay.room_number}${stay.bed_number != null ? ` · Bed ${stay.bed_number}` : ""}${stay.guest_name ? ` · ${stay.guest_name}` : ""}`;
      ctx.font = `400 12.5px ${fontStack}`;
      const wrappedLabel = wrapText(ctx, label, contentW * 0.44);
      const rowH = Math.max(30, wrappedLabel.length * 16 + 14);
      if (y + rowH > maxY) {
        ctx = createPage();
        y = marginTop;
        drawStayHeader();
      }
      ctx.fillStyle = "#17233c";
      ctx.textAlign = "left";
      let ly = y + 8;
      for (const line of wrappedLabel) {
        ctx.fillText(line, marginX + 8, ly);
        ly += 16;
      }
      ctx.fillText(stay.check_in_at || "—", marginX + contentW * 0.48, y + 8);
      ctx.textAlign = "right";
      ctx.fillText(stay.check_out_at || "—", marginX + contentW - 8, y + 8);
      y += rowH;
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(marginX, y);
      ctx.lineTo(marginX + contentW, y);
      ctx.stroke();
    }
    y += 22;
  }

  // Charges table
  const drawChargesHeader = () => {
    ensureSpace(46);
    ctx.fillStyle = "#17233c";
    ctx.font = `700 12.5px ${fontStack}`;
    ctx.textAlign = "left";
    ctx.fillText("Description", marginX + 8, y + 8);
    ctx.textAlign = "right";
    ctx.fillText("Amount (₹)", marginX + contentW - 8, y + 8);
    y += 30;
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(marginX, y);
    ctx.lineTo(marginX + contentW, y);
    ctx.stroke();
  };

  drawChargesHeader();

  const chargeRows: Array<{ label: string; amount: string }> = [
    { label: "Accommodation charges", amount: money(bill.room_charges) },
  ];
  if ((bill.additional_person_count || 0) > 0) {
    chargeRows.push({
      label: `Additional ESM / retired members (${bill.additional_person_count} × ₹${money(bill.additional_person_rate)})`,
      amount: money(bill.additional_person_charges),
    });
  }
  if ((bill.other_relation_count || 0) > 0) {
    chargeRows.push({
      label: `Other relations (${bill.other_relation_count} × ₹${money(bill.other_relation_rate)})`,
      amount: money(bill.other_relation_charges),
    });
  }
  chargeRows.push(
    { label: "Food charges", amount: money(bill.food_charges) },
    { label: "Other charges", amount: money(bill.other_charges) },
    { label: "Discount", amount: `−${money(bill.discount_amount)}` },
  );

  for (const row of chargeRows) {
    if (y + 32 > maxY) {
      ctx = createPage();
      y = marginTop;
      drawChargesHeader();
    }
    ctx.fillStyle = "#17233c";
    ctx.font = `400 13px ${fontStack}`;
    ctx.textAlign = "left";
    ctx.fillText(row.label, marginX + 8, y + 9);
    ctx.textAlign = "right";
    ctx.fillText(row.amount, marginX + contentW - 8, y + 9);
    y += 32;
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(marginX, y);
    ctx.lineTo(marginX + contentW, y);
    ctx.stroke();
  }

  // Totals footer
  const totalAmount = Number(bill.total_amount || 0);
  const totalPaid = Number(bill.amount_paid ?? 0);
  const balance = Math.max(0, totalAmount - totalPaid);
  const hasPaymentBreakdown = bill.amount_paid !== undefined;
  const totalsRows: Array<{ label: string; amount: string }> = hasPaymentBreakdown
    ? [
        { label: "Gross charges", amount: `₹${money(totalAmount)}` },
        { label: "Payments received", amount: `−₹${money(totalPaid)}` },
        { label: "Balance payable", amount: `₹${money(balance)}` },
      ]
    : [{ label: "TOTAL PAYABLE", amount: `₹${money(totalAmount)}` }];

  ensureSpace(totalsRows.length * 36 + 12);
  ctx.strokeStyle = "#17233c";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(marginX, y);
  ctx.lineTo(marginX + contentW, y);
  ctx.stroke();

  for (const row of totalsRows) {
    ctx.fillStyle = "#17233c";
    ctx.font = `700 15px ${fontStack}`;
    ctx.textAlign = "left";
    ctx.fillText(row.label, marginX + 8, y + 10);
    ctx.textAlign = "right";
    ctx.fillText(row.amount, marginX + contentW - 8, y + 10);
    y += 36;
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(marginX, y);
    ctx.lineTo(marginX + contentW, y);
    ctx.stroke();
  }

  // Payment summary
  y += 18;
  const paymentLines: Array<{ label: string; value: string }> = [];
  if (bill.original_amount_paid !== undefined) {
    paymentLines.push({ label: "Original booking payment: ", value: money(bill.original_amount_paid) });
  }
  if (bill.additional_amount_paid !== undefined) {
    paymentLines.push({ label: "Additional checkout payment: ", value: money(bill.additional_amount_paid) });
  }
  if (bill.amount_paid !== undefined) {
    paymentLines.push({ label: "Total paid: ", value: money(bill.amount_paid) });
    paymentLines.push({ label: "Outstanding balance: ", value: money(balance) });
  }
  paymentLines.push({
    label: "Payment status: ",
    value: `${bill.payment_status || "PENDING"}${bill.payment_method ? ` · Method: ${bill.payment_method}` : ""}`,
  });
  for (const entry of bill.credit_memo_settlement_details ?? []) {
    paymentLines.push({
      label: "Credit Memo settlement: ",
      value:
        `${entry.payment_date} · ${entry.payment_mode} · ₹${money(entry.amount)}` +
        (entry.receipt_number ? ` · Receipt ${entry.receipt_number}` : "") +
        (entry.transaction_reference ? ` · Ref ${entry.transaction_reference}` : ""),
    });
  }

  for (const line of paymentLines) {
    ensureSpace(22);
    ctx.textAlign = "left";
    ctx.fillStyle = "#1e293b";
    ctx.font = `400 13px ${fontStack}`;
    ctx.fillText(line.label, marginX, y);
    const labelW = ctx.measureText(line.label).width;
    ctx.font = `700 13px ${fontStack}`;
    const wrappedVal = wrapText(ctx, line.value, Math.max(120, contentW - labelW));
    wrappedVal.forEach((part, idx) => {
      ctx.fillText(part, idx === 0 ? marginX + labelW : marginX, y);
      y += 20;
    });
  }

  if (bill.pricing_source === "ADMIN_AUTHORIZED_LEGACY_RATE" && bill.legacy_daily_rate != null) {
    ensureSpace(34);
    y += 6;
    ctx.fillStyle = "#475569";
    ctx.font = `400 12px ${fontStack}`;
    const note =
      `Historical rate authorized: ₹${money(bill.legacy_daily_rate)} per day.` +
      (bill.legacy_authorization_reason ? ` Authorization basis: ${bill.legacy_authorization_reason}` : "");
    for (const part of wrapText(ctx, note, contentW)) {
      ctx.fillText(part, marginX, y);
      y += 17;
    }
  }

  if (bill.show_signatures) {
    ensureSpace(78);
    y += 42;
    const labels = ["Guest Signature", "Prepared By", "Authorized Signature"];
    const segW = contentW / labels.length;
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 1;
    ctx.font = `600 12px ${fontStack}`;
    ctx.fillStyle = "#475569";
    ctx.textAlign = "center";
    labels.forEach((label, idx) => {
      const cx = marginX + segW * idx + segW / 2;
      ctx.beginPath();
      ctx.moveTo(cx - 80, y);
      ctx.lineTo(cx + 80, y);
      ctx.stroke();
      ctx.fillText(label, cx, y + 8);
    });
  }

  // Stamp page footers
  const totalPages = canvases.length;
  canvases.forEach((canvas, idx) => {
    const pCtx = canvas.getContext("2d");
    if (!pCtx) return;
    pCtx.fillStyle = "#94a3b8";
    pCtx.font = `400 10.5px ${fontStack}`;
    pCtx.textAlign = "left";
    pCtx.fillText(`Bill No: ${bill.bill_number}`, marginX, pageH - 26);
    pCtx.textAlign = "right";
    pCtx.fillText(`Page ${idx + 1} of ${totalPages}`, marginX + contentW, pageH - 26);
  });

  const jpegPages = await Promise.all(canvases.map(canvasToJpeg));
  const pdfBytes = buildPdfFromJpegPages(jpegPages);
  return { fileName, pdfBytes };
}

/**
 * Generates and downloads a clean A4 Final Bill PDF directly in standard web browsers.
 */
export async function downloadFinalBillPdf(bill: FinalBillPdfData): Promise<string> {
  const { fileName, pdfBytes } = await generateFinalBillPdfBytes(bill);
  const blob = new Blob([pdfBytes.slice().buffer as ArrayBuffer], { type: "application/pdf" });
  downloadBlob(blob, fileName);
  return fileName;
}

/**
 * Generates a clean multi-page A4 branded PDF for invoices, applications, memos, cancellations,
 * settlements, and reports (zero external dependencies).
 */
export async function generateStructuredPdfBytes(
  docData: StructuredPdfData,
): Promise<{ fileName: string; pdfBytes: Uint8Array }> {
  const fileName = sanitizePdfFileName(docData.fileName);
  const pageW = 794;
  const pageH = 1123;
  const scale = 2;
  const marginX = 48;
  const marginTop = 44;
  const marginBottom = 56;
  const contentW = pageW - marginX * 2;
  const fontStack = '"Segoe UI", system-ui, -apple-system, Arial, sans-serif';

  const canvases: HTMLCanvasElement[] = [];
  let ctx!: CanvasRenderingContext2D;
  let y = marginTop;

  const newPage = () => {
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(pageW * scale);
    canvas.height = Math.round(pageH * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Unable to initialize PDF canvas.");
    context.scale(scale, scale);
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, pageW, pageH);
    context.textBaseline = "top";
    canvases.push(canvas);
    ctx = context;
    y = marginTop;
  };

  const ensureSpace = (needed: number) => {
    if (y + needed > pageH - marginBottom) newPage();
  };

  newPage();

  // Header
  ctx.fillStyle = "#162f23";
  ctx.font = `800 18px ${fontStack}`;
  ctx.textAlign = "left";
  ctx.fillText("ESM REST HOUSE", marginX, y);
  ctx.fillStyle = "#475569";
  ctx.font = `400 11.5px ${fontStack}`;
  ctx.fillText("Government Rest House", marginX, y + 23);

  ctx.textAlign = "right";
  ctx.fillStyle = "#0f172a";
  ctx.font = `800 20px ${fontStack}`;
  ctx.fillText(docData.title.toUpperCase(), marginX + contentW, y);
  if (docData.subtitle) {
    ctx.fillStyle = "#475569";
    ctx.font = `500 11.5px ${fontStack}`;
    ctx.fillText(docData.subtitle, marginX + contentW, y + 25);
  }
  y += 50;
  ctx.strokeStyle = "#162f23";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(marginX, y);
  ctx.lineTo(marginX + contentW, y);
  ctx.stroke();
  y += 16;

  // Meta key-value grid (2 columns)
  if (docData.meta?.length) {
    const colW = (contentW - 20) / 2;
    ctx.textAlign = "left";
    for (let i = 0; i < docData.meta.length; i += 2) {
      ensureSpace(34);
      const row = docData.meta.slice(i, i + 2);
      row.forEach(([label, value], colIdx) => {
        const x = marginX + colIdx * (colW + 20);
        ctx.fillStyle = "#64748b";
        ctx.font = `700 10px ${fontStack}`;
        ctx.fillText(label.toUpperCase(), x, y);
        ctx.fillStyle = "#0f172a";
        ctx.font = `600 12.5px ${fontStack}`;
        const lines = wrapText(ctx, String(value || "—"), colW);
        ctx.fillText(lines[0] || "—", x, y + 13);
      });
      y += 34;
    }
    y += 8;
  }

  // Sections
  for (const section of docData.sections) {
    if (section.heading) {
      ensureSpace(30);
      ctx.textAlign = "left";
      ctx.fillStyle = "#162f23";
      ctx.font = `700 12.5px ${fontStack}`;
      ctx.fillText(section.heading.toUpperCase(), marginX, y);
      y += 18;
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(marginX, y);
      ctx.lineTo(marginX + contentW, y);
      ctx.stroke();
      y += 8;
    }

    if (section.pairs?.length) {
      const labelW = 190;
      const valueW = contentW - labelW - 12;
      ctx.textAlign = "left";
      for (const [label, value] of section.pairs) {
        ctx.font = `400 12px ${fontStack}`;
        const lines = wrapText(ctx, String(value ?? "—"), valueW);
        const rowH = Math.max(19, lines.length * 16 + 4);
        ensureSpace(rowH);
        ctx.fillStyle = "#475569";
        ctx.font = `600 11.5px ${fontStack}`;
        ctx.fillText(label, marginX, y);
        ctx.fillStyle = "#0f172a";
        ctx.font = `400 12px ${fontStack}`;
        lines.forEach((lineText, idx) => {
          ctx.fillText(lineText, marginX + labelW + 12, y + idx * 16);
        });
        y += rowH;
      }
      y += 8;
    }

    if (section.table && section.table.headers.length > 0) {
      const colCount = section.table.headers.length;
      const colW = contentW / colCount;
      const rightCols = new Set(section.table.alignRightCols ?? []);
      ensureSpace(28);
      ctx.fillStyle = "#f1f5f9";
      ctx.fillRect(marginX, y, contentW, 24);
      ctx.fillStyle = "#1e293b";
      ctx.font = `700 10.5px ${fontStack}`;
      section.table.headers.forEach((header, idx) => {
        ctx.textAlign = rightCols.has(idx) ? "right" : "left";
        const x = rightCols.has(idx)
          ? marginX + (idx + 1) * colW - 8
          : marginX + idx * colW + 8;
        ctx.fillText(header, x, y + 6);
      });
      y += 26;

      for (const row of section.table.rows) {
        ctx.font = `400 10.5px ${fontStack}`;
        const wrappedCols = row.map((cell) => wrapText(ctx, String(cell ?? ""), colW - 14));
        const maxLines = Math.max(1, ...wrappedCols.map((c) => c.length));
        const rowH = Math.max(20, maxLines * 14 + 6);
        ensureSpace(rowH);
        wrappedCols.forEach((lines, idx) => {
          ctx.fillStyle = "#0f172a";
          ctx.textAlign = rightCols.has(idx) ? "right" : "left";
          const x = rightCols.has(idx)
            ? marginX + (idx + 1) * colW - 8
            : marginX + idx * colW + 8;
          lines.forEach((lineText, li) => {
            ctx.fillText(lineText, x, y + 3 + li * 14);
          });
        });
        y += rowH;
        ctx.strokeStyle = "#e2e8f0";
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(marginX, y);
        ctx.lineTo(marginX + contentW, y);
        ctx.stroke();
      }
      y += 10;
    }

    if (section.note) {
      ctx.font = `400 11.5px ${fontStack}`;
      const lines = wrapText(ctx, section.note, contentW);
      ensureSpace(lines.length * 16 + 10);
      ctx.textAlign = "left";
      ctx.fillStyle = "#334155";
      for (const lineText of lines) {
        ctx.fillText(lineText, marginX, y);
        y += 16;
      }
      y += 8;
    }
  }

  // Page footers
  const totalPages = canvases.length;
  canvases.forEach((canvas, idx) => {
    const pCtx = canvas.getContext("2d");
    if (!pCtx) return;
    pCtx.fillStyle = "#94a3b8";
    pCtx.font = `400 10px ${fontStack}`;
    pCtx.textAlign = "left";
    pCtx.fillText(docData.footerLabel || fileName, marginX, pageH - 26);
    pCtx.textAlign = "right";
    pCtx.fillText(`Page ${idx + 1} of ${totalPages}`, marginX + contentW, pageH - 26);
  });

  const jpegPages = await Promise.all(canvases.map(canvasToJpeg));
  const pdfBytes = buildPdfFromJpegPages(jpegPages);
  return { fileName, pdfBytes };
}

/**
 * Prints only the provided element inside a clean hidden iframe with no modal overlays,
 * scrollbars, or dashboard background, defaulting Save-as-PDF filename to `<title>.pdf`.
 */
export async function printElementCleanly(
  element: HTMLElement | null,
  title: string,
): Promise<void> {
  if (!element) {
    triggerBrowserPrintWithTitle(title);
    return;
  }

  const cleanTitle = sanitizePdfBaseName(title);
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  document.body.appendChild(iframe);

  const cleanup = () => {
    iframe.remove();
  };

  try {
    const doc = iframe.contentDocument;
    const win = iframe.contentWindow;
    if (!doc || !win) {
      cleanup();
      triggerBrowserPrintWithTitle(cleanTitle);
      return;
    }

    const styles = Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))
      .map((node) => node.outerHTML)
      .join("\n");

    doc.open();
    doc.write(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <base href="${window.location.href}" />
    <title>${cleanTitle.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</title>
    ${styles}
    <style>
      @page { size: A4 portrait; margin: 10mm; }
      html, body {
        margin: 0 !important;
        padding: 0 !important;
        background: #fff !important;
        overflow: visible !important;
        height: auto !important;
        width: auto !important;
      }
      body * { visibility: visible !important; }
      .print-isolated-root {
        position: static !important;
        margin: 0 !important;
        padding: 0 !important;
        border: 0 !important;
        box-shadow: none !important;
        max-width: none !important;
        width: 100% !important;
        height: auto !important;
        max-height: none !important;
        overflow: visible !important;
      }
    </style>
  </head>
  <body></body>
</html>`);
    doc.close();

    const clone = element.cloneNode(true) as HTMLElement;
    clone.classList.add("print-isolated-root");
    doc.body.appendChild(clone);

    const images = Array.from(doc.images);
    await Promise.all(
      images.map((img) =>
        img.complete
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              img.addEventListener("load", () => resolve(), { once: true });
              img.addEventListener("error", () => resolve(), { once: true });
            }),
      ),
    );
    if (doc.fonts?.ready) {
      await doc.fonts.ready;
    }

    const previousTitle = document.title;
    document.title = cleanTitle;
    const restoreTitle = () => {
      document.title = previousTitle;
      window.setTimeout(cleanup, 250);
    };
    win.addEventListener("afterprint", restoreTitle, { once: true });
    win.focus();
    win.print();
    // Safety fallback if afterprint does not fire in a browser.
    window.setTimeout(restoreTitle, 30_000);
  } catch {
    cleanup();
    triggerBrowserPrintWithTitle(cleanTitle);
  }
}

export function triggerBrowserPrintWithTitle(
  title: string,
  printFn: () => void = () => window.print(),
): void {
  const cleanTitle = sanitizePdfBaseName(title);
  const previousTitle = document.title;
  document.title = cleanTitle;
  const restore = () => {
    document.title = previousTitle;
  };
  window.addEventListener("afterprint", restore, { once: true });
  printFn();
  window.setTimeout(restore, 30_000);
}
