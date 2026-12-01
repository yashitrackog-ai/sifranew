import { z } from "zod";

import { LOGIN_ID_MAX_LENGTH } from "@/lib/constants";
import { HttpError } from "@/lib/errors";

export function parseBody<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new HttpError(400, result.error.issues[0]?.message ?? "Check the form and try again.");
  }
  return result.data;
}

const text = (max: number, message: string) => z.string().max(max, message);

const loginIdText = text(
  LOGIN_ID_MAX_LENGTH,
  "Login ID must be 254 characters or fewer.",
);

export const loginSchema = z.object({
  loginId: loginIdText,
  password: text(200, "Enter your password."),
});

export const setupSchema = z.object({
  loginId: loginIdText,
  password: text(200, "Enter a password."),
  displayName: text(80, "Enter a name."),
});

export const caseSchema = z.object({
  caseName: text(200, "Enter a case name."),
  party: text(200, "Enter the party or defendant."),
  court: text(200, "Enter the court."),
  instructions: text(20_000, "Instructions are too long."),
  uploadIds: z.array(z.string()).max(10).optional().default([]),
});

export const messageSchema = z.object({
  body: text(20_000, "That note is too long."),
  uploadIds: z.array(z.string()).max(10).optional().default([]),
});

export const memberCreateSchema = z.object({
  loginId: loginIdText,
  password: text(200, "Enter a password."),
  displayName: text(80, "Enter a name."),
  role: z.enum(["ADMIN", "MEMBER"]).optional(),
});

export const memberPatchSchema = z
  .object({
    loginId: loginIdText.optional(),
    password: text(200, "Enter a password.").optional(),
    displayName: text(80, "Enter a name.").optional(),
    role: z.enum(["ADMIN", "MEMBER"]).optional(),
    disabled: z.boolean().optional(),
  })
  .refine((value) => Object.values(value).some((item) => item !== undefined), {
    message: "Nothing to update.",
  });

export const chatPostSchema = z.object({
  body: z.string().max(20_000, "That note is too long.").optional().default(""),
  uploadId: z.string().min(1).max(80).optional(),
  uploadIds: z.array(z.string().min(1).max(80)).max(10, "Attach up to 10 files.").optional(),
});

export const registerUploadSchema = z.object({
  pathname: z.string().min(1).max(300),
  fileName: z.string().min(1).max(200),
  mimeType: z.string().min(1).max(200),
  sizeBytes: z.number().int().positive(),
});

export const replyJsonSchema = z.object({
  body: text(20_000, "The reply is too long."),
  files: z
    .array(
      z.object({
        fileName: z.string().min(1).max(200),
        mimeType: z.string().min(1).max(200),
        contentBase64: z.string().min(1),
      }),
    )
    .max(10)
    .optional(),
  blobFiles: z
    .array(
      z.object({
        pathname: z.string().min(1).max(300),
        fileName: z.string().min(1).max(200),
        mimeType: z.string().min(1).max(200),
        sizeBytes: z.number().int().positive(),
      }),
    )
    .max(10)
    .optional(),
});

export const uploadGrantSchema = z.object({
  caseId: z.string().min(1).max(80),
  fileName: z.string().min(1).max(200),
  mimeType: z.string().min(1).max(200),
  sizeBytes: z.number().int().positive().max(25 * 1024 * 1024),
});

export const assistantSettingsSchema = z.object({
  apiKey: z.string().max(400, "That key is too long.").nullable().optional(),
  model: z.string().max(80, "Choose a valid model name.").nullable().optional(),
  systemPrompt: z.string().max(30_000, "Keep the instructions under 30,000 characters.").nullable().optional(),
  mode: z.enum(["grok", "webhook"]).optional(),
});

export const assistantTestSchema = z.object({
  apiKey: z.string().max(400, "That key is too long.").optional(),
  model: z.string().max(80, "Choose a valid model name.").optional(),
});
