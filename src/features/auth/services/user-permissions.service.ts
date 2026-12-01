import { getPool, sql } from "@/lib/db";
import type { PageKey, PageOperation, PermissionDepartment, UserPermission } from "@/features/auth/types";

type PermissionRow = {
  Department: string;
  PageKey: string;
  Operation: string;
};

/**
 * What a user can do: the union of every permission card assigned to them.
 * Cards are the only source of access (individual grants were converted to
 * cards in migration 064). Admins bypass this entirely.
 */
export async function getEffectivePermissionsForUser(userId: number): Promise<UserPermission[]> {
  const pool = await getPool("pitSystem");
  const result = await pool
    .request()
    .input("userId", sql.Int, userId)
    .query<PermissionRow>(`
      SELECT DISTINCT cp.Department, cp.PageKey, cp.Operation
      FROM dbo.PermissionCardPermissions cp
      INNER JOIN dbo.PermissionCardUsers cu ON cu.CardId = cp.CardId
      WHERE cu.UserId = @userId
    `);
  return result.recordset.map((row) => ({
    department: row.Department as PermissionDepartment,
    pageKey: row.PageKey as PageKey,
    operation: row.Operation as PageOperation,
  }));
}
