export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

export async function api<T>(
  path: string,
  options: {
    method?: string;
    csrf?: string | null;
    body?: unknown;
    form?: FormData;
  } = {},
): Promise<T> {
  const method = options.method ?? (options.body !== undefined || options.form ? "POST" : "GET");
  const headers = new Headers();
  if (options.body !== undefined) headers.set("content-type", "application/json");
  if (method !== "GET" && method !== "HEAD" && options.csrf) {
    headers.set("x-csrf-token", options.csrf);
  }
  const response = await fetch(path, {
    method,
    headers,
    body: options.form ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
    credentials: "same-origin",
  });
  if (response.status === 401 && path !== "/api/auth/login") {
    unauthorizedHandler?.();
    throw new ApiError(401, "Sign in required.");
  }
  const text = await response.text();
  let data: { error?: string } = {};
  if (text) {
    try {
      data = JSON.parse(text) as { error?: string };
    } catch {
      data = {};
    }
  }
  if (!response.ok) throw new ApiError(response.status, data.error ?? "Request failed.");
  return data as T;
}
