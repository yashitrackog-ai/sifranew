export const LOGIN_ID_MIN_LENGTH = 3;
export const LOGIN_ID_MAX_LENGTH = 254;
export const SESSION_COOKIE = "sifra_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_FILES_PER_MESSAGE = 10;
export const LOGIN_FAILURE_LIMIT = 8;
export const IP_FAILURE_LIMIT = 40;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const DOWNLOAD_URL_TTL_SECONDS = 15 * 60;
export const POLL_INTERVAL_MS = 15_000;
export const CHAT_POLL_PENDING_MS = 2_000;
export const CHAT_POLL_IDLE_MS = 10_000;
export const CHAT_TYPING_MS = 90_000;
export const CHAT_POST_LIMIT = 20;
export const CHAT_GET_LIMIT = 90;
export const CHAT_RATE_WINDOW_MS = 60_000;
export const CHAT_ASSISTANT_NAME = "OG sir";

export const MEMBER_CONTENT_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "application/octet-stream",
] as const;

export const RESULT_CONTENT_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/octet-stream",
] as const;
