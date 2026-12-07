import type { Metadata } from "next";
import { AuditLogView } from "@/features/audit-log/components/AuditLogView";

export const metadata: Metadata = { title: "Audit Log" };

// Admin only: the API routes behind it require an admin session.
export default function AuditLogPage() {
  return <AuditLogView />;
}
