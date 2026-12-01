export type Role = "ADMIN" | "MEMBER";

export type CaseStatus =
  | "SUBMITTED"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "REVISION_REQUESTED";

export type PublicUser = {
  id: string;
  loginId: string;
  displayName: string;
  role: Role;
};

export type AttachmentView = {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

export type MessageView = {
  id: string;
  author: "MEMBER" | "SIFRA";
  body: string;
  createdAt: string;
  attachments: AttachmentView[];
};

export type CaseSummary = {
  id: string;
  caseName: string;
  party: string;
  court: string;
  status: CaseStatus;
  memberUnread: boolean;
  createdAt: string;
  updatedAt: string;
};

export type CaseDetail = CaseSummary & {
  messages: MessageView[];
};

export type MemberView = {
  id: string;
  loginId: string;
  displayName: string;
  role: Role;
  disabled: boolean;
  createdAt: string;
};

export const STATUS_LABEL: Record<CaseStatus, string> = {
  SUBMITTED: "Submitted",
  IN_PROGRESS: "In progress",
  COMPLETED: "Ready",
  REVISION_REQUESTED: "Revision requested",
};

export function formatBytes(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatWhen(iso: string) {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}
