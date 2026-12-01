import { describe, expect, it } from "vitest";

import { checkFile, isSafeMemberPath, isSafeResultPath } from "@/lib/files";
import { HttpError } from "@/lib/errors";

const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n");

describe("file checks", () => {
  it("accepts a PDF and rejects a mislabeled one", () => {
    const ok = checkFile({
      fileName: "exhibit.pdf",
      declaredType: "application/pdf",
      bytes: pdf,
      kind: "member",
    });
    expect(ok.mimeType).toBe("application/pdf");
    expect(() =>
      checkFile({
        fileName: "exhibit.pdf",
        declaredType: "application/pdf",
        bytes: Buffer.from("not a pdf"),
        kind: "member",
      }),
    ).toThrow(HttpError);
  });

  it("rejects result files that are images", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    expect(() =>
      checkFile({
        fileName: "photo.png",
        declaredType: "image/png",
        bytes: png,
        kind: "result",
      }),
    ).toThrow(/PDF or DOCX/);
  });

  it("keeps storage paths inside the owner prefix", () => {
    const userId = "11111111-2222-3333-4444-555555555555";
    expect(isSafeMemberPath(userId, `members/${userId}/file.pdf`)).toBe(true);
    expect(isSafeMemberPath(userId, `members/someone-else/file.pdf`)).toBe(false);
    expect(isSafeMemberPath(userId, `members/${userId}/../secret.pdf`)).toBe(false);
    expect(isSafeResultPath("case-1", "sifra-results/case-1/draft.docx")).toBe(true);
    expect(isSafeResultPath("case-1", "members/case-1/draft.docx")).toBe(false);
  });
});
