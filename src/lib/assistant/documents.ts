const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export const VISION_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

export function isReadableDocument(mimeType: string, fileName: string) {
  const name = fileName.toLowerCase();
  return mimeType === "application/pdf" || mimeType === DOCX || name.endsWith(".pdf") || name.endsWith(".docx");
}

function tidy(text: string) {
  return text
    .replace(/\u0000/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Pulls plain text from a PDF or DOCX. Returns "" when the file has no text layer (e.g. a scan). */
export async function extractDocumentText(bytes: Buffer, mimeType: string, fileName: string): Promise<string> {
  const name = fileName.toLowerCase();
  if (mimeType === "application/pdf" || name.endsWith(".pdf")) {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    const { text } = await extractText(pdf, { mergePages: true });
    return tidy(text);
  }
  if (mimeType === DOCX || name.endsWith(".docx")) {
    const mammoth = await import("mammoth");
    const extract = mammoth.extractRawText ?? (mammoth as unknown as { default: typeof mammoth }).default.extractRawText;
    const { value } = await extract({ buffer: bytes });
    return tidy(value);
  }
  return "";
}
