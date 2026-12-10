/** Registro de operaciones (auditoría). Nunca se borra. */
export async function audit(q, { userId = null, action, entity = null, entityId = null, details = null, ip = null, at }) {
  await q.query(
    `INSERT INTO audit_log (user_id, action, entity, entity_id, details, ip, created_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
    [userId, action, entity, entityId == null ? null : String(entityId), details ? JSON.stringify(details) : null, ip, at],
  );
}
