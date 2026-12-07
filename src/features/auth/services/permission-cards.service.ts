import { getPool, sql } from "@/lib/db";
import { isValidPermission } from "@/features/auth/permissions-schema";
import type {
  PageKey,
  PageOperation,
  PermissionCard,
  PermissionCardInput,
  PermissionDepartment,
} from "@/features/auth/types";

const NAME_MAX = 100;
const DESCRIPTION_MAX = 300;

/** A request-level problem (bad input, duplicate name) — maps to HTTP 400. */
export class PermissionCardInputError extends Error {}

/** Validates and normalises an untrusted request body. */
export function parsePermissionCardInput(body: unknown): PermissionCardInput {
  if (!body || typeof body !== "object") {
    throw new PermissionCardInputError("Invalid request body.");
  }
  const raw = body as Record<string, unknown>;

  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name) throw new PermissionCardInputError("Card name is required.");
  if (name.length > NAME_MAX) {
    throw new PermissionCardInputError(`Card name must be ${NAME_MAX} characters or fewer.`);
  }

  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  if (description.length > DESCRIPTION_MAX) {
    throw new PermissionCardInputError(`Description must be ${DESCRIPTION_MAX} characters or fewer.`);
  }

  if (!Array.isArray(raw.permissions) || !raw.permissions.every(isValidPermission)) {
    throw new PermissionCardInputError("One or more permissions are invalid.");
  }
  if (
    !Array.isArray(raw.userIds) ||
    !raw.userIds.every((id) => Number.isSafeInteger(id) && (id as number) > 0)
  ) {
    throw new PermissionCardInputError("Assigned users are invalid.");
  }

  // Dedupe so a repeated row can't trip the primary keys.
  const permissions = [
    ...new Map(
      raw.permissions.map((p) => [`${p.department}:${p.pageKey}:${p.operation}`, p]),
    ).values(),
  ].map(({ department, pageKey, operation }) => ({ department, pageKey, operation }));
  const userIds = [...new Set(raw.userIds as number[])];

  return { name, description, permissions, userIds };
}

type CardRow = { CardId: number; Name: string; Description: string; UpdatedAt: Date };
type CardPermissionRow = { CardId: number; Department: string; PageKey: string; Operation: string };
type CardUserRow = { CardId: number; UserId: number };

export async function listPermissionCards(): Promise<PermissionCard[]> {
  const pool = await getPool("pitSystem");
  // Three flat reads grouped in memory: one round-trip each, no N+1.
  const [cards, permissions, users] = await Promise.all([
    pool.request().query<CardRow>(
      "SELECT CardId, Name, Description, UpdatedAt FROM dbo.PermissionCards ORDER BY Name",
    ),
    pool.request().query<CardPermissionRow>(
      "SELECT CardId, Department, PageKey, Operation FROM dbo.PermissionCardPermissions",
    ),
    pool.request().query<CardUserRow>("SELECT CardId, UserId FROM dbo.PermissionCardUsers"),
  ]);

  const byId = new Map<number, PermissionCard>(
    cards.recordset.map((row) => [
      row.CardId,
      {
        id: row.CardId,
        name: row.Name,
        description: row.Description,
        permissions: [],
        userIds: [],
        updatedAt: row.UpdatedAt.toISOString(),
      },
    ]),
  );
  for (const row of permissions.recordset) {
    byId.get(row.CardId)?.permissions.push({
      department: row.Department as PermissionDepartment,
      pageKey: row.PageKey as PageKey,
      operation: row.Operation as PageOperation,
    });
  }
  for (const row of users.recordset) byId.get(row.CardId)?.userIds.push(row.UserId);
  return [...byId.values()];
}

function isUniqueViolation(err: unknown): boolean {
  const number = (err as { number?: number })?.number;
  return number === 2627 || number === 2601;
}

async function writeCardChildren(
  transaction: sql.Transaction,
  cardId: number,
  input: PermissionCardInput,
): Promise<void> {
  await transaction
    .request()
    .input("cardId", sql.Int, cardId)
    .query(`
      DELETE FROM dbo.PermissionCardPermissions WHERE CardId = @cardId;
      DELETE FROM dbo.PermissionCardUsers WHERE CardId = @cardId;
    `);

  for (const permission of input.permissions) {
    await transaction
      .request()
      .input("cardId", sql.Int, cardId)
      .input("department", sql.NVarChar(20), permission.department)
      .input("pageKey", sql.NVarChar(100), permission.pageKey)
      .input("operation", sql.NVarChar(20), permission.operation)
      .query(
        "INSERT INTO dbo.PermissionCardPermissions (CardId, Department, PageKey, Operation) VALUES (@cardId, @department, @pageKey, @operation)",
      );
  }
  for (const userId of input.userIds) {
    // A user holds one card at most: joining this card takes them off any
    // other. INSERT ... SELECT skips users deleted since the editor loaded,
    // instead of failing the whole save on a foreign-key error.
    await transaction
      .request()
      .input("cardId", sql.Int, cardId)
      .input("userId", sql.Int, userId)
      .query(`
        DELETE FROM dbo.PermissionCardUsers WHERE UserId = @userId AND CardId <> @cardId;
        INSERT INTO dbo.PermissionCardUsers (CardId, UserId) SELECT @cardId, UserId FROM dbo.Users WHERE UserId = @userId;
      `);
  }
}

/** Runs `work` in a transaction, translating a duplicate card name. */
async function inTransaction<T>(work: (transaction: sql.Transaction) => Promise<T>): Promise<T> {
  const pool = await getPool("pitSystem");
  const transaction = pool.transaction();
  await transaction.begin();
  try {
    const result = await work(transaction);
    await transaction.commit();
    return result;
  } catch (err) {
    await transaction.rollback();
    if (isUniqueViolation(err)) {
      throw new PermissionCardInputError("A permission card with this name already exists.");
    }
    throw err;
  }
}

export async function createPermissionCard(
  input: PermissionCardInput,
  createdBy: string,
): Promise<number> {
  return inTransaction(async (transaction) => {
    const result = await transaction
      .request()
      .input("name", sql.NVarChar(100), input.name)
      .input("description", sql.NVarChar(300), input.description)
      .input("createdBy", sql.NVarChar(255), createdBy)
      .query<{ CardId: number }>(`
        -- OUTPUT ... INTO: a bare OUTPUT fails on a table with an audit trigger.
        DECLARE @out TABLE (CardId INT);
        INSERT INTO dbo.PermissionCards (Name, Description, CreatedBy)
        OUTPUT INSERTED.CardId INTO @out (CardId)
        VALUES (@name, @description, @createdBy);
        SELECT CardId FROM @out;
      `);
    const cardId = result.recordset[0].CardId;
    await writeCardChildren(transaction, cardId, input);
    return cardId;
  });
}

/** Returns false when the card no longer exists. */
export async function updatePermissionCard(
  cardId: number,
  input: PermissionCardInput,
): Promise<boolean> {
  return inTransaction(async (transaction) => {
    const result = await transaction
      .request()
      .input("cardId", sql.Int, cardId)
      .input("name", sql.NVarChar(100), input.name)
      .input("description", sql.NVarChar(300), input.description)
      .query(`
        UPDATE dbo.PermissionCards
        SET Name = @name, Description = @description, UpdatedAt = SYSUTCDATETIME()
        WHERE CardId = @cardId
      `);
    if (result.rowsAffected[0] === 0) return false;
    await writeCardChildren(transaction, cardId, input);
    return true;
  });
}

/** Permissions and memberships go with it (ON DELETE CASCADE). */
export async function deletePermissionCard(cardId: number): Promise<boolean> {
  const pool = await getPool("pitSystem");
  const result = await pool
    .request()
    .input("cardId", sql.Int, cardId)
    .query("DELETE FROM dbo.PermissionCards WHERE CardId = @cardId");
  return result.rowsAffected[0] > 0;
}
