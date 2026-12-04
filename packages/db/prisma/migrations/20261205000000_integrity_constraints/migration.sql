-- Integrity constraints + FK/reverse-junction indexes + ExportJob.storagePath.
-- No new tables → no RLS changes (20261204000000_rls_and_realtime still covers everything).

-- ── Data fix-ups so the new constraints can be added without a reset ──
-- CrewCall rows orphaned by the old ON DELETE SET NULL (person deleted, no
-- department) or with both/neither target set.
DELETE FROM "CrewCall" WHERE ("personId" IS NULL) = ("department" IS NULL);

-- Duplicate talent calls for the same person on the same day: keep one.
DELETE FROM "TalentCall" t
USING "TalentCall" d
WHERE t."productionDayId" = d."productionDayId"
  AND t."personId" = d."personId"
  AND t."id" > d."id";

-- Boards attached to both or neither of project/scene.
DELETE FROM "MoodboardBoard" WHERE ("projectId" IS NULL) = ("sceneId" IS NULL);

-- DropForeignKey
ALTER TABLE "CrewCall" DROP CONSTRAINT "CrewCall_personId_fkey";

-- AlterTable
ALTER TABLE "ExportJob" ADD COLUMN     "storagePath" TEXT;

-- CreateIndex
CREATE INDEX "Asset_stylingId_idx" ON "Asset"("stylingId");

-- CreateIndex
CREATE INDEX "Asset_propId_idx" ON "Asset"("propId");

-- CreateIndex
CREATE INDEX "ChangeEntry_projectId_timestamp_idx" ON "ChangeEntry"("projectId", "timestamp" DESC);

-- CreateIndex
CREATE INDEX "CrewCall_personId_idx" ON "CrewCall"("personId");

-- CreateIndex
CREATE INDEX "MoodboardItem_assetId_idx" ON "MoodboardItem"("assetId");

-- CreateIndex
CREATE INDEX "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "PersonEquipment_equipmentId_idx" ON "PersonEquipment"("equipmentId");

-- CreateIndex
CREATE INDEX "ProductionDayLocation_locationId_idx" ON "ProductionDayLocation"("locationId");

-- CreateIndex
CREATE INDEX "Scene_scriptId_idx" ON "Scene"("scriptId");

-- CreateIndex
CREATE INDEX "SceneProp_propId_idx" ON "SceneProp"("propId");

-- CreateIndex
CREATE INDEX "ScheduleBlock_locationId_idx" ON "ScheduleBlock"("locationId");

-- CreateIndex
CREATE INDEX "ScheduleBlockShot_shotId_idx" ON "ScheduleBlockShot"("shotId");

-- CreateIndex
CREATE INDEX "ShotEquipment_equipmentId_idx" ON "ShotEquipment"("equipmentId");

-- CreateIndex
CREATE INDEX "ShotProp_propId_idx" ON "ShotProp"("propId");

-- CreateIndex
CREATE INDEX "ShotStyling_stylingId_idx" ON "ShotStyling"("stylingId");

-- CreateIndex
CREATE INDEX "TalentCall_personId_idx" ON "TalentCall"("personId");

-- CreateIndex
CREATE UNIQUE INDEX "TalentCall_productionDayId_personId_key" ON "TalentCall"("productionDayId", "personId");

-- CreateIndex
CREATE INDEX "Task_propId_idx" ON "Task"("propId");

-- CreateIndex
CREATE INDEX "Task_locationId_idx" ON "Task"("locationId");

-- CreateIndex
CREATE INDEX "Task_createdById_idx" ON "Task"("createdById");

-- AddForeignKey
ALTER TABLE "CrewCall" ADD CONSTRAINT "CrewCall_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ── CHECK constraints (not modelled by Prisma → invisible to migrate diff, no drift) ──
-- A crew call targets exactly one of: a person, or a whole department.
ALTER TABLE "CrewCall" ADD CONSTRAINT "CrewCall_person_xor_department_check"
  CHECK (("personId" IS NULL) <> ("department" IS NULL));

-- A moodboard belongs to exactly one of: a project, or a scene.
ALTER TABLE "MoodboardBoard" ADD CONSTRAINT "MoodboardBoard_project_xor_scene_check"
  CHECK (("projectId" IS NULL) <> ("sceneId" IS NULL));
