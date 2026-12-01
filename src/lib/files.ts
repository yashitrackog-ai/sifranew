import { MAX_FILE_BYTES } from "@/lib/constants";
import { HttpError } from "@/lib/errors";

const EXT_TO_MIME = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
} as const;

type AllowedMime = (typeof EXT_TO_MIME)[keyof typeof EXT_TO_MIME];

const MEMBER_EXTENSIONS = new Set(Object.keys(EXT_TO_MIME));
const RESULT_EXTENSIONS = new Set([".pdf", ".docx"]);

export type CheckedFile = {
  fileName: string;
  mimeType: AllowedMime;
  sizeBytes: number;
};

export function sanitizeFileName(name: string) {
  const base = name.split(/[/\\]/).pop() ?? "file";
  const cleaned = base.replace(/[^\w.\- ()]/g, "_").replace(/^\.+/, "").slice(0, 160);
  return cleaned || "file";
}

export function extensionOf(fileName: string) {
  const match = /\.[a-z0-9]+$/i.exec(fileName);
  return match ? match[0].toLowerCase() : "";
}

export function isSafeMemberPath(userId: string, pathname: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(userId)) return false;
  if (pathname.includes("..") || pathname.includes("\\") || pathname.startsWith("/")) return false;
  return new RegExp(`^members/${userId}/[A-Za-z0-9._-]{1,180}$`).test(pathname);
}

export function isSafeResultPath(caseId: string, pathname: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(caseId)) return false;
  if (pathname.includes("..") || pathname.includes("\\") || pathname.startsWith("/")) return false;
  return new RegExp(`^sifra-results/${caseId}/[A-Za-z0-9._-]{1,180}$`).test(pathname);
}

function magicMatches(bytes: Buffer, mime: AllowedMime) {
  if (bytes.length < 4) return false;
  if (mime === "application/pdf") return bytes.subarray(0, 5).toString("utf8") === "%PDF-";
  if (mime === "image/png") {
    return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (mime === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/gif") {
    const head = bytes.subarray(0, 6).toString("utf8");
    return head === "GIF87a" || head === "GIF89a";
  }
  if (mime === "image/webp") {
    return bytes.subarray(0, 4).toString("utf8") === "RIFF" && bytes.subarray(8, 12).toString("utf8") === "WEBP";
  }
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

function resolveMime(fileName: string, declared: string, allowed: Set<string>): AllowedMime {
  const safeName = sanitizeFileName(fileName);
  const ext = extensionOf(safeName);
  if (!allowed.has(ext) || !(ext in EXT_TO_MIME)) {
    throw new HttpError(
      400,
      allowed === RESULT_EXTENSIONS
        ? "Result files must be PDF or DOCX."
        : "Upload a PDF, DOCX, or image (PNG, JPEG, GIF, or WEBP).",
    );
  }
  const expected = EXT_TO_MIME[ext as keyof typeof EXT_TO_MIME];
  const normalized = declared.toLowerCase().split(";")[0]?.trim() ?? "";
  if (normalized && normalized !== "application/octet-stream" && normalized !== expected) {
    throw new HttpError(400, "That file extension does not match its type.");
  }
  return expected;
}

export function checkFile(input: {
  fileName: string;
  declaredType: string;
  bytes: Buffer;
  kind: "member" | "result";
}): CheckedFile {
  if (input.bytes.length === 0) throw new HttpError(400, "That file is empty.");
  if (input.bytes.length > MAX_FILE_BYTES) {
    throw new HttpError(400, "Each file must be 25 MB or smaller.");
  }
  const allowed = input.kind === "result" ? RESULT_EXTENSIONS : MEMBER_EXTENSIONS;
  const mimeType = resolveMime(input.fileName, input.declaredType, allowed);
  if (!magicMatches(input.bytes, mimeType)) {
    throw new HttpError(400, `${sanitizeFileName(input.fileName)} is not a valid ${labelFor(mimeType)} file.`);
  }
  return {
    fileName: sanitizeFileName(input.fileName),
    mimeType,
    sizeBytes: input.bytes.length,
  };
}

function labelFor(mime: AllowedMime) {
  if (mime === "application/pdf") return "PDF";
  if (mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "DOCX";
  return "image";
}

export function contentDisposition(fileName: string) {
  const safe = sanitizeFileName(fileName).replace(/["\r\n]/g, "_");
  return `attachment; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}
