import { describe, expect, it } from "vitest";

import { assertLoginId, normalizeLoginId } from "@/lib/auth";
import { HttpError } from "@/lib/errors";
import { memberCreateSchema, memberPatchSchema, setupSchema } from "@/lib/validators";

describe("login IDs", () => {
  it("accepts aarohi@dwicard.com and stores it lowercase", () => {
    expect(normalizeLoginId("  Aarohi@DWIcard.com ")).toBe("aarohi@dwicard.com");
    expect(assertLoginId("Aarohi@DWIcard.com")).toBe("aarohi@dwicard.com");
    expect(assertLoginId("ada+desk@dwicard.com")).toBe("ada+desk@dwicard.com");
  });

  it("rejects IDs outside 3–254 characters or with other symbols", () => {
    expect(() => assertLoginId("ab")).toThrow(HttpError);
    expect(() => assertLoginId(`${"a".repeat(255)}`)).toThrow(/254/);
    expect(() => assertLoginId("ada cole")).toThrow(HttpError);
  });

  it("lets setup and admin member schemas accept an email login ID", () => {
    const email = "aarohi@dwicard.com";
    expect(setupSchema.parse({ loginId: email, password: "long-password", displayName: "Aarohi" }).loginId).toBe(email);
    expect(
      memberCreateSchema.parse({
        loginId: email,
        password: "long-password",
        displayName: "Aarohi",
      }).loginId,
    ).toBe(email);
    expect(memberPatchSchema.parse({ loginId: "Ada+Desk@dwicard.com" }).loginId).toBe("Ada+Desk@dwicard.com");
    expect(setupSchema.safeParse({ loginId: "a".repeat(255), password: "long-password", displayName: "A" }).success).toBe(
      false,
    );
  });
});
