import { cn } from "cn";

import { STATUS_LABEL, type CaseStatus } from "@/lib/types";

const tones: Record<CaseStatus, string> = {
  SUBMITTED: "bg-[#efe6d6] text-[#6a5420]",
  IN_PROGRESS: "bg-[#f3e2c4] text-[#8a5a12]",
  COMPLETED: "bg-[#dceadf] text-[#1f6b4a]",
  REVISION_REQUESTED: "bg-[#f6ddd6] text-[#8c3a2a]",
};

export function StatusPill({ status, className }: { status: CaseStatus; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tracking-wide uppercase",
        tones[status],
        className,
      )}
    >
      {STATUS_LABEL[status]}
    </span>
  );
}
