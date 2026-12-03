/*
 * The signed document as a PDF (3 Dec 2026): the letterhead, the text as sent, the attached file's name and fingerprint,
 * the drawn signature with the signer's name, time, IP address and device, and a last page with the signature
 * certificate and the full audit trail. Built in the browser of whoever downloads it, from the database rows, in the
 * delivery note's house style (jsPDF). A document that is not signed says so across every page. Kannada and other
 * scripts are drawn by the browser as images, as on the delivery notes. No app imports, so the node tests load it.
 */
import type { jsPDF as JsPdf } from "jspdf";
import { pdfSafe, type TextImageRenderer } from "./delivery-note-pdf.ts";
import { eventWords, shortDevice, signKindLabel, signPdfFileName, statusWords, whenIst, type SignDocument, type SignEvent } from "./sign-documents.ts";

type Rgb = [number, number, number];
const NAVY: Rgb = [32, 72, 58];
const GOLD: Rgb = [196, 150, 52];
const INK: Rgb = [28, 37, 46];
const MUTED: Rgb = [102, 112, 124];
const RULE: Rgb = [222, 226, 230];
const CARD: Rgb = [246, 248, 251];
const RED: Rgb = [185, 28, 28];
const GREEN: Rgb = [21, 128, 61];
const PT = 0.3528; // millimetres per point
const latin = (text: string) => /^[\x20-\x7e\xa0-\xff\n]*$/.test(text);

export type SignPdfCompany = { name: string; address: string; phone: string; gstin: string };
export type SignPdfInput = { doc: SignDocument; events: SignEvent[]; company: SignPdfCompany; origin: string };
export type SignPdfDeps = { jspdf: typeof import("jspdf"); logo: string | null; textImage: TextImageRenderer | null };

/** Builds the PDF. Returns the document and its file name. */
export function buildSignedPdf(input: SignPdfInput, deps: SignPdfDeps): { pdf: JsPdf; fileName: string } {
  const { jsPDF, GState } = deps.jspdf;
  const pdf: JsPdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  const { doc, events, company } = input;
  const W = pdf.internal.pageSize.getWidth();
  const H = pdf.internal.pageSize.getHeight();
  const M = 16;
  const R = W - M;
  const usable = W - M * 2;
  const FOOT = H - 18;
  const signed = doc.status === "signed";
  let y = 0;

  const color = (rgb: Rgb) => pdf.setTextColor(rgb[0], rgb[1], rgb[2]);
  const font = (size: number, bold = false, rgb: Rgb = INK) => { pdf.setFont("helvetica", bold ? "bold" : "normal"); pdf.setFontSize(size); color(rgb); };
  const fill = (rgb: Rgb) => pdf.setFillColor(rgb[0], rgb[1], rgb[2]);
  const draw = (rgb: Rgb) => pdf.setDrawColor(rgb[0], rgb[1], rgb[2]);
  const lineHeight = (size: number) => size * PT * 1.35;

  /** Lines of plain text, wrapped, starting a new page whenever the next line would not fit. */
  const paragraph = (raw: string, options: { size?: number; bold?: boolean; rgb?: Rgb; x?: number; width?: number } = {}) => {
    const { size = 10.5, bold = false, rgb = INK, x = M, width = usable } = options;
    const text = pdfSafe(raw);
    if (!text.trim()) { y += lineHeight(size) * 0.6; return; }
    if (!latin(text) && deps.textImage) {
      // Other scripts: the browser draws ~40 words at a time, so no picture is taller than a page.
      const words = text.split(/\s+/);
      for (let start = 0; start < words.length; start += 40) {
        const image = deps.textImage(words.slice(start, start + 40).join(" "), { sizePt: size, bold, maxWidthMm: width, color: rgb });
        if (!image) continue;
        if (y + image.height > FOOT) newPage();
        pdf.addImage(image.dataUrl, "PNG", x, y, image.width, image.height, undefined, "FAST");
        y += image.height + 0.6;
      }
      return;
    }
    font(size, bold, rgb);
    const lines = pdf.splitTextToSize(latin(text) ? text : text.replace(/[^\x20-\x7e\xa0-\xff\n]/g, "?"), width) as string[];
    for (const line of lines) {
      if (y + lineHeight(size) > FOOT) { newPage(); font(size, bold, rgb); }
      pdf.text(line, x, y + size * PT * 0.85);
      y += lineHeight(size);
    }
  };
  /** A label and its value on one line (the value wraps under itself). */
  const fact = (label: string, value: string, labelWidth = 42) => {
    if (!value) return;
    const lines = pdf.splitTextToSize(pdfSafe(value).replace(/[^\x20-\x7e\xa0-\xff\n]/g, "?"), usable - labelWidth) as string[];
    if (y + lineHeight(9.5) * lines.length > FOOT) newPage();
    font(9.5, true, MUTED);
    pdf.text(label, M, y + 9.5 * PT * 0.85);
    font(9.5, false, INK);
    lines.forEach((line, index) => pdf.text(line, M + labelWidth, y + 9.5 * PT * 0.85 + index * lineHeight(9.5)));
    y += lineHeight(9.5) * lines.length + 1.2;
  };

  const letterhead = () => {
    y = 14;
    let textLeft = M;
    if (deps.logo) {
      try {
        const props = pdf.getImageProperties(deps.logo);
        const w = 34;
        const h = Math.min(18, (w * props.height) / props.width);
        pdf.addImage(deps.logo, "PNG", M, y, w, h, "logo", "FAST");
        textLeft = M + w + 5;
      } catch { /* no logo: name only */ }
    }
    font(12.5, true, NAVY);
    pdf.text(pdfSafe(company.name || "Shami Business Ventures Private Limited"), textLeft, y + 4.5);
    font(8.5, false, MUTED);
    const address = pdf.splitTextToSize(pdfSafe(company.address), R - textLeft) as string[];
    address.slice(0, 2).forEach((line, index) => pdf.text(line, textLeft, y + 9 + index * 3.6));
    const contact = [company.phone && `Phone ${company.phone}`, company.gstin && `GSTIN ${company.gstin}`].filter(Boolean).join("  ·  ");
    if (contact) pdf.text(pdfSafe(contact), textLeft, y + 9 + Math.min(address.length, 2) * 3.6);
    y += 22;
    draw(GOLD);
    pdf.setLineWidth(0.6);
    pdf.line(M, y, R, y);
    y += 6;
  };
  function newPage() {
    pdf.addPage();
    y = 16;
  }

  // ---- the document as sent
  letterhead();
  font(8.5, true, GOLD);
  pdf.text(signKindLabel(doc.kind).toUpperCase(), M, y + 3);
  font(8.5, true, MUTED);
  pdf.text(doc.doc_no, R, y + 3, { align: "right" });
  y += 6;
  paragraph(doc.title, { size: 15, bold: true, rgb: NAVY });
  y += 1;
  paragraph(`To ${doc.signer_name}, ${[doc.signer_role, doc.godown_name].filter(Boolean).join(", ")}. Sent by ${doc.sent_by_name || "head office"} on ${whenIst(doc.created_at)}.`, { size: 8.5, rgb: MUTED });
  y += 3;
  for (const line of doc.body.split("\n")) paragraph(line);

  if (doc.attachment_path) {
    y += 3;
    const opened = events.find((event) => event.event === "attachment_opened");
    const lines = [
      `Attached file: ${doc.attachment_name ?? "file"}`,
      `SHA-256 fingerprint: ${doc.attachment_sha256 ?? ""}`,
      opened ? `Opened by the signer on ${whenIst(opened.at)}.` : "Not opened by the signer.",
    ];
    const height = lines.length * lineHeight(9) + 6;
    if (y + height > FOOT) newPage();
    fill(CARD); draw(RULE); pdf.setLineWidth(0.2);
    pdf.roundedRect(M, y, usable, height, 1.5, 1.5, "FD");
    y += 3;
    lines.forEach((line, index) => paragraph(line, { size: 9, bold: index === 0, x: M + 3, width: usable - 6, rgb: index === 0 ? INK : MUTED }));
    y += 3;
  }

  // ---- the signature
  y += 6;
  if (y + 46 > FOOT) newPage();
  const boxTop = y;
  fill(CARD); draw(signed ? GREEN : doc.status === "sent" ? GOLD : RED); pdf.setLineWidth(0.4);
  pdf.roundedRect(M, boxTop, usable, 44, 2, 2, "FD");
  if (signed && doc.signature_png) {
    try {
      const props = pdf.getImageProperties(doc.signature_png);
      const scale = Math.min(70 / props.width, 24 / props.height);
      pdf.addImage(doc.signature_png, "PNG", M + 4, boxTop + 4, props.width * scale, props.height * scale, "signature", "FAST");
    } catch { /* the facts below still stand */ }
    draw(MUTED); pdf.setLineWidth(0.2);
    pdf.line(M + 4, boxTop + 30, M + 78, boxTop + 30);
    font(10, true, INK);
    pdf.text(pdfSafe(doc.signed_name ?? doc.signer_name), M + 4, boxTop + 35);
    font(8.5, false, MUTED);
    pdf.text(pdfSafe([doc.signer_role, doc.godown_name].filter(Boolean).join(", ")), M + 4, boxTop + 39.5);
    const right = M + 84;
    const lines: [string, string][] = [
      ["Signed electronically", ""],
      ["Date and time", whenIst(doc.signed_at)],
      ["IP address", doc.signed_ip || "not recorded"],
      ["Device", shortDevice(doc.signed_user_agent) || "not recorded"],
      ["Document fingerprint", `${doc.content_sha256.slice(0, 32)}...`],
    ];
    lines.forEach(([label, value], index) => {
      const top = boxTop + 7 + index * 7;
      if (index === 0) { font(10, true, GREEN); pdf.text(label, right, top); return; }
      font(7.5, true, MUTED); pdf.text(label.toUpperCase(), right, top - 2.6);
      font(9, false, INK); pdf.text(pdfSafe(value), right, top + 1);
    });
  } else {
    const word = statusWords(doc.status).label.toUpperCase();
    font(12, true, doc.status === "sent" ? GOLD : RED);
    pdf.text(word, M + 5, boxTop + 10);
    y = boxTop + 15;
    const detail = doc.status === "declined" ? `${doc.signer_name} declined on ${whenIst(doc.declined_at)}. Reason: ${doc.decline_reason ?? ""}`
      : doc.status === "cancelled" ? `Cancelled by ${doc.cancelled_by_name || "head office"} on ${whenIst(doc.cancelled_at)}. Reason: ${doc.cancel_reason ?? ""}`
      : `Sent to ${doc.signer_name} on ${whenIst(doc.created_at)}. Not signed yet${doc.due_on ? `; to be signed by ${doc.due_on}` : ""}.`;
    paragraph(detail, { size: 9.5, x: M + 5, width: usable - 10 });
  }
  y = boxTop + 50;

  // ---- the certificate and the audit trail
  newPage();
  font(14, true, NAVY);
  pdf.text("Signature certificate", M, y + 4);
  font(8.5, true, MUTED);
  pdf.text(doc.doc_no, R, y + 4, { align: "right" });
  y += 8;
  draw(GOLD); pdf.setLineWidth(0.6); pdf.line(M, y, R, y);
  y += 5;
  fact("Document", doc.title);
  fact("Kind", signKindLabel(doc.kind));
  fact("Status", statusWords(doc.status).label);
  fact("Fingerprint", `SHA-256 ${doc.content_sha256}`);
  if (doc.attachment_path) fact("Attached file", `${doc.attachment_name ?? "file"} (SHA-256 ${doc.attachment_sha256 ?? ""})`);
  fact("Sent by", `${doc.sent_by_name || "Head office"}, ${whenIst(doc.created_at)}${doc.sent_ip ? `, IP ${doc.sent_ip}` : ""}`);
  fact("Signer", `${doc.signer_name}, ${[doc.signer_role, doc.godown_name].filter(Boolean).join(", ")}`);
  fact("Signs in as", doc.signer_kind === "staff" ? "Grain Bazar staff login" : "Grain Bazar channel partner login");
  if (doc.first_viewed_at) fact("First opened", whenIst(doc.first_viewed_at));
  if (signed) {
    fact("Name typed", doc.signed_name ?? "");
    fact("Signed on", whenIst(doc.signed_at));
    fact("IP address", doc.signed_ip || "not recorded");
    fact("Device", doc.signed_user_agent || "not recorded");
    fact("Agreed to", doc.consent_text ?? "");
  }
  if (doc.status === "declined") fact("Declined", `${whenIst(doc.declined_at)}: ${doc.decline_reason ?? ""}`);
  if (doc.status === "cancelled") fact("Cancelled", `${whenIst(doc.cancelled_at)} by ${doc.cancelled_by_name ?? ""}: ${doc.cancel_reason ?? ""}`);

  y += 4;
  font(11, true, NAVY);
  if (y + 20 > FOOT) newPage();
  pdf.text("Audit trail", M, y + 4);
  y += 8;
  const columns = [{ label: "Date and time (IST)", x: M, w: 44 }, { label: "What happened", x: M + 45, w: 52 }, { label: "By", x: M + 98, w: 34 }, { label: "IP and device", x: M + 133, w: R - M - 133 }];
  const header = () => {
    fill(NAVY);
    pdf.rect(M, y, usable, 6.5, "F");
    font(8, true, [255, 255, 255]);
    columns.forEach((column) => pdf.text(column.label, column.x + 1.5, y + 4.4));
    y += 6.5;
  };
  header();
  events.forEach((event, index) => {
    const cells = [
      whenIst(event.at),
      [eventWords(event.event), event.note].filter(Boolean).join(": "),
      event.actor_name,
      [event.ip, shortDevice(event.user_agent)].filter(Boolean).join(", "),
    ].map((value, column) => pdf.splitTextToSize(pdfSafe(value).replace(/[^\x20-\x7e\xa0-\xff\n]/g, "?"), (columns[column]?.w ?? 30) - 3) as string[]);
    const height = Math.max(...cells.map((lines) => lines.length)) * lineHeight(8) + 3;
    if (y + height > FOOT) { newPage(); header(); }
    if (index % 2 === 1) { fill(CARD); pdf.rect(M, y, usable, height, "F"); }
    font(8, false, INK);
    cells.forEach((lines, column) => lines.forEach((line, row) => pdf.text(line, (columns[column]?.x ?? M) + 1.5, y + 3.6 + row * lineHeight(8))));
    y += height;
  });
  draw(RULE); pdf.setLineWidth(0.2); pdf.line(M, y, R, y);
  y += 6;
  paragraph(
    "How to check this paper: the fingerprint is the SHA-256 of the title, the text and the attached file's fingerprint, joined as on grainbazar.com. "
    + "Any change to the text or the file gives a different fingerprint. The audit trail is kept by Grain Bazar and cannot be changed or deleted.",
    { size: 8, rgb: MUTED },
  );

  // ---- on every page: NOT SIGNED across it when it is not, and the footer
  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    pdf.setPage(page);
    if (!signed) {
      pdf.saveGraphicsState();
      pdf.setGState(new GState({ opacity: 0.12 }));
      font(54, true, RED);
      pdf.text(doc.status === "sent" ? "NOT SIGNED" : statusWords(doc.status).label.toUpperCase(), W / 2, H / 2, { align: "center", angle: 35 });
      pdf.restoreGraphicsState();
    }
    draw(RULE); pdf.setLineWidth(0.2);
    pdf.line(M, H - 12, R, H - 12);
    font(7.5, false, MUTED);
    const title = doc.title.length > 60 ? `${doc.title.slice(0, 57)}...` : doc.title;
    pdf.text(pdfSafe(`${doc.doc_no}  ·  ${title}  ·  Page ${page} of ${pages}`).replace(/[^\x20-\x7e\xa0-\xff]/g, "?"), M, H - 7.5);
    pdf.text(signed ? "Signed electronically on grainbazar.com" : "grainbazar.com", R, H - 7.5, { align: "right" });
  }
  pdf.setProperties({ title: `${doc.doc_no} ${pdfSafe(doc.title)}`, subject: signKindLabel(doc.kind), author: company.name || "Grain Bazar", creator: "Grain Bazar" });
  return { pdf, fileName: signPdfFileName(doc) };
}
