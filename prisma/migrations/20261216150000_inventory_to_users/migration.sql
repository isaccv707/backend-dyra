-- Inventory and safeguards point to User instead of Employee.
-- Employee columns stay (nullable) until production is validated.

-- Every employee needs an account first (Employee.userId). Aborting here leaves
-- the previous version running with nothing changed.
DO $$
DECLARE
  unlinked INTEGER;
BEGIN
  SELECT count(*) INTO unlinked FROM "employees" WHERE "user_id" IS NULL;
  IF unlinked > 0 THEN
    RAISE EXCEPTION '% employee(s) without a user: link or remove them before this migration', unlinked;
  END IF;
END $$;

-- AlterTable
ALTER TABLE "User" ADD COLUMN "has_signed_responsibility" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "has_signed_vehicle_responsibility" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "device_items" ADD COLUMN "user_id" TEXT;
ALTER TABLE "vehicle_items" ADD COLUMN "user_id" TEXT;
ALTER TABLE "safeguards" ADD COLUMN "user_id" TEXT, ALTER COLUMN "employee_id" DROP NOT NULL;
ALTER TABLE "vehicle_safeguards" ADD COLUMN "user_id" TEXT, ALTER COLUMN "employee_id" DROP NOT NULL;

-- Data
UPDATE "device_items" d SET "user_id" = e."user_id" FROM "employees" e WHERE e."id" = d."employee_id";
UPDATE "vehicle_items" v SET "user_id" = e."user_id" FROM "employees" e WHERE e."id" = v."employee_id";
UPDATE "safeguards" s SET "user_id" = e."user_id" FROM "employees" e WHERE e."id" = s."employee_id";
UPDATE "vehicle_safeguards" s SET "user_id" = e."user_id" FROM "employees" e WHERE e."id" = s."employee_id";

-- The signature counts only from the employee that has the current safeguard.
UPDATE "User" u SET "has_signed_responsibility" = true
WHERE EXISTS (
  SELECT 1 FROM "employees" e JOIN "safeguards" s ON s."employee_id" = e."id" AND s."superseded_at" IS NULL
  WHERE e."user_id" = u."id" AND e."has_signed_responsibility"
);
UPDATE "User" u SET "has_signed_vehicle_responsibility" = true
WHERE EXISTS (
  SELECT 1 FROM "employees" e JOIN "vehicle_safeguards" s ON s."employee_id" = e."id" AND s."superseded_at" IS NULL
  WHERE e."user_id" = u."id" AND e."has_signed_vehicle_responsibility"
);

ALTER TABLE "safeguards" ALTER COLUMN "user_id" SET NOT NULL;
ALTER TABLE "vehicle_safeguards" ALTER COLUMN "user_id" SET NOT NULL;

-- Roles: reading employees becomes reading the org chart. Not converted:
-- employees:update (org-chart:update decides who reviews requests) nor
-- employees:create/delete (accounts are more sensitive); grant those by hand.
INSERT INTO "Permission" ("id", "action", "description")
VALUES (gen_random_uuid()::text, 'org-chart:read', 'Ver el organigrama de sus sucursales')
ON CONFLICT ("action") DO NOTHING;
INSERT INTO "_PermissionToRole" ("A", "B")
SELECT target."id", link."B"
FROM "_PermissionToRole" link
JOIN "Permission" old ON old."id" = link."A" AND old."action" = 'employees:read'
CROSS JOIN "Permission" target
WHERE target."action" = 'org-chart:read'
ON CONFLICT DO NOTHING;
DELETE FROM "Permission" WHERE "action" IN ('employees:create', 'employees:read', 'employees:update', 'employees:delete');

-- Indexes
DROP INDEX "safeguards_employee_id_superseded_at_idx";
DROP INDEX "vehicle_safeguards_employee_id_superseded_at_idx";
CREATE INDEX "device_items_user_id_idx" ON "device_items"("user_id");
CREATE INDEX "vehicle_items_user_id_idx" ON "vehicle_items"("user_id");
CREATE INDEX "safeguards_user_id_superseded_at_idx" ON "safeguards"("user_id", "superseded_at");
CREATE INDEX "vehicle_safeguards_user_id_superseded_at_idx" ON "vehicle_safeguards"("user_id", "superseded_at");

-- AddForeignKey
ALTER TABLE "device_items" ADD CONSTRAINT "device_items_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vehicle_items" ADD CONSTRAINT "vehicle_items_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "safeguards" ADD CONSTRAINT "safeguards_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vehicle_safeguards" ADD CONSTRAINT "vehicle_safeguards_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
