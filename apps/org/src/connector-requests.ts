import { z } from "zod";
import type { Sql } from "@polen/service";
import type { AskedCompanyConnector, CompanyConnectorRequest } from "@polen/shared";
import { OrgFailure, newOrgId } from "./directory.ts";
import { connectorsView } from "./policies.ts";

const RequestRow = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  person_id: z.string(),
  person_name: z.string().nullable(),
  person_email: z.string(),
  created_at: z.coerce.date(),
});

const OpenRow = z.object({ id: z.string(), name: z.string(), url: z.string() });

function toRequest(row: z.infer<typeof RequestRow>): CompanyConnectorRequest {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    person: { id: row.person_id, name: row.person_name, email: row.person_email },
    createdAt: row.created_at.toISOString(),
  };
}

export async function askForConnector(
  sql: Sql,
  personId: string,
  input: { name: string; url: string },
): Promise<{ request: AskedCompanyConnector; created: boolean }> {
  const url = new URL(input.url).toString();
  const listed = (await connectorsView(sql)).connectors.some((connector) => connector.url === url);
  if (listed) throw new OrgFailure("already_allowed", 409);
  const inserted = await sql.query(
    `INSERT INTO org_connector_requests (id, person_id, name, url) VALUES ($1, $2, $3, $4)
     ON CONFLICT (person_id, url) WHERE status = 'pending' DO NOTHING RETURNING id, name, url`,
    [newOrgId(), personId, input.name, url],
  );
  if (inserted.rows[0]) return { request: OpenRow.parse(inserted.rows[0]), created: true };
  const open = await sql.query(
    "SELECT id, name, url FROM org_connector_requests WHERE person_id = $1 AND url = $2 AND status = 'pending'",
    [personId, url],
  );
  if (!open.rows[0]) throw new OrgFailure("not_found", 404);
  return { request: OpenRow.parse(open.rows[0]), created: false };
}

const selectRequests = `SELECT r.id, r.name, r.url, r.person_id, p.name AS person_name, p.email AS person_email, r.created_at
  FROM org_connector_requests r JOIN org_people p ON p.id = r.person_id`;

export async function openRequests(sql: Sql): Promise<CompanyConnectorRequest[]> {
  const result = await sql.query(`${selectRequests} WHERE r.status = 'pending' ORDER BY r.created_at DESC, r.id`);
  return result.rows.map((row) => toRequest(RequestRow.parse(row)));
}

export async function decideRequest(
  sql: Sql,
  id: string,
  decision: "approved" | "declined",
  decidedBy: string,
): Promise<CompanyConnectorRequest> {
  const found = await sql.query(`${selectRequests} WHERE r.id = $1 AND r.status = 'pending'`, [id]);
  if (!found.rows[0]) throw new OrgFailure("not_found", 404);
  const request = toRequest(RequestRow.parse(found.rows[0]));
  if (decision === "approved") {
    await sql.query(
      `UPDATE org_connector_requests SET status = 'approved', decided_by = $1, decided_at = now()
       WHERE url = $2 AND status = 'pending'`,
      [decidedBy, request.url],
    );
  } else {
    await sql.query(
      `UPDATE org_connector_requests SET status = 'declined', decided_by = $1, decided_at = now()
       WHERE id = $2 AND status = 'pending'`,
      [decidedBy, id],
    );
  }
  return request;
}
