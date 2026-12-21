-- Second class teacher
ALTER TABLE "classes" ADD COLUMN "assistantClassTeacherId" TEXT;
CREATE UNIQUE INDEX "classes_assistantClassTeacherId_key" ON "classes"("assistantClassTeacherId");
ALTER TABLE "classes" ADD CONSTRAINT "classes_assistantClassTeacherId_fkey" FOREIGN KEY ("assistantClassTeacherId") REFERENCES "teachers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Former students archive
ALTER TABLE "students" ADD COLUMN "leftAt" TIMESTAMP(3);
ALTER TABLE "students" ADD COLUMN "leftReason" TEXT;
ALTER TABLE "students" ADD COLUMN "lastClassName" TEXT;

-- School settings
CREATE TABLE "school_settings" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "school_settings_pkey" PRIMARY KEY ("key")
);

-- Default assessment seeding markers
CREATE TABLE "assessment_default_seeds" (
    "classId" TEXT NOT NULL,
    "termId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "assessment_default_seeds_pkey" PRIMARY KEY ("classId","termId","subjectId")
);
