import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";

import { MAX_FILE_BYTES, MEMBER_CONTENT_TYPES } from "@/lib/constants";
import { HttpError } from "@/lib/errors";
import { isSafeMemberPath } from "@/lib/files";
import { json, requireMutation, route } from "@/lib/http";

export const POST = route(async (req) => {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    throw new HttpError(400, "Blob storage is not configured.");
  }
  const body = (await req.json()) as HandleUploadBody;
  const auth = body.type === "blob.generate-client-token" ? await requireMutation(req) : null;
  try {
    const result = await handleUpload({
      body,
      request: req,
      token: process.env.BLOB_READ_WRITE_TOKEN,
      onBeforeGenerateToken: async (pathname) => {
        if (!auth || !isSafeMemberPath(auth.user.id, pathname)) {
          throw new Error("Invalid upload path.");
        }
        return {
          maximumSizeInBytes: MAX_FILE_BYTES,
          addRandomSuffix: true,
          allowedContentTypes: [...MEMBER_CONTENT_TYPES],
        };
      },
    });
    return json(result);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Upload was rejected.");
  }
});
