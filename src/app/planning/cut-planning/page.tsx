import { RequirePermission } from "@/features/auth/components/RequirePermission";
import CutPlanningPage from "@/features/cut-planning/components/CutPlanningPage";

export default function Page() {
  return (
    <RequirePermission pageKey="cut-planning">
      <CutPlanningPage />
    </RequirePermission>
  );
}
