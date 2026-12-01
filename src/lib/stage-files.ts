import { api } from "@/lib/client-api";

type Mode = { mode: "blob" | "direct"; maxBytes: number };

export async function stageFiles(
  files: File[],
  csrf: string,
  userId: string,
  onProgress?: (done: number, total: number, current: string) => void,
) {
  if (files.length === 0) return [];
  const mode = await api<Mode>("/api/uploads/mode");
  const ids: string[] = [];
  try {
    for (const file of files) {
      if (file.size > mode.maxBytes) {
        throw new Error(`${file.name} is larger than 25 MB.`);
      }
    }
    for (const file of files) {
      onProgress?.(ids.length, files.length, file.name);
      ids.push(mode.mode === "blob" ? await stageBlob(file, csrf, userId) : await stageDirect(file, csrf));
    }
    onProgress?.(ids.length, files.length, "");
    return ids;
  } catch (error) {
    await Promise.all(ids.map((id) => api(`/api/uploads/${id}`, { method: "DELETE", csrf }).catch(() => undefined)));
    throw error;
  }
}

async function stageDirect(file: File, csrf: string) {
  const form = new FormData();
  form.set("file", file);
  const result = await api<{ upload: { id: string } }>("/api/uploads", { csrf, form });
  return result.upload.id;
}

async function stageBlob(file: File, csrf: string, userId: string) {
  const { upload } = await import("@vercel/blob/client");
  const safe = file.name.replace(/[^\w.\-]+/g, "_").slice(0, 80) || "file";
  const pathname = `members/${userId}/${crypto.randomUUID()}-${safe}`;
  const blob = await upload(pathname, file, {
    access: "private",
    handleUploadUrl: "/api/uploads/blob",
    headers: { "x-csrf-token": csrf },
    contentType: file.type || "application/octet-stream",
    multipart: file.size > 4 * 1024 * 1024,
  });
  const result = await api<{ upload: { id: string } }>("/api/uploads/register", {
    method: "POST",
    csrf,
    body: {
      pathname: blob.pathname,
      fileName: file.name,
      mimeType: file.type || "application/octet-stream",
      sizeBytes: file.size,
    },
  });
  return result.upload.id;
}
