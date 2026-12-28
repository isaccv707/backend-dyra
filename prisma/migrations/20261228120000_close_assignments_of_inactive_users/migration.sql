-- Data only. Deactivating a user now closes their work assignment; users
-- deactivated before this kept an open one and piled up absences in reports.
-- Their exact leaving day wasn't stored: "updatedAt" is the closest (latest
-- possible) date, in the laboratory's time zone.
DELETE FROM "work_assignments" wa
USING "User" u
WHERE wa."user_id" = u."id"
  AND u."isActive" = false
  AND wa."effective_from" > (u."updatedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Mexico_City')::date;

UPDATE "work_assignments" wa
SET "effective_to" = (u."updatedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Mexico_City')::date,
    "updated_at" = CURRENT_TIMESTAMP
FROM "User" u
WHERE wa."user_id" = u."id"
  AND u."isActive" = false
  AND (wa."effective_to" IS NULL
    OR wa."effective_to" > (u."updatedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Mexico_City')::date);
