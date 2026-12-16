import type { Metadata } from "next";
import { RequirePermission } from "@/features/auth/components/RequirePermission";
import { AuditLogView } from "@/features/audit-log/components/AuditLogView";

export const metadata: Metadata = { title: "Audit Log" };

// Needs Administration > Audit Log > View (or admin). The API routes behind it
// check the same permission on the server.
export default function AuditLogPage() {
  return (
    <RequirePermission pageKey="audit-log">
      <AuditLogView />
    </RequirePermission>
  );
}
