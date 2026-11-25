-- CreateEnum
CREATE TYPE "PublicReportStatus" AS ENUM ('PENDING', 'IN_REVIEW', 'RESOLVED', 'REOPENED', 'ARCHIVED');

-- CreateTable
CREATE TABLE "PublicReport" (
    "id" TEXT NOT NULL,
    "referenceNumber" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "phoneNumber" TEXT,
    "campusId" TEXT,
    "department" TEXT,
    "problemDescription" TEXT NOT NULL,
    "status" "PublicReportStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PublicReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportField" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT,
    "type" TEXT NOT NULL DEFAULT 'TEXT',
    "isRequired" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "orderNumber" INTEGER NOT NULL DEFAULT 0,
    "options" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportField_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportAnswer" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "fileUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportAttachment" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PublicReport_referenceNumber_key" ON "PublicReport"("referenceNumber");

-- CreateIndex
CREATE INDEX "PublicReport_status_idx" ON "PublicReport"("status");

-- CreateIndex
CREATE INDEX "PublicReport_createdAt_idx" ON "PublicReport"("createdAt");

-- CreateIndex
CREATE INDEX "ReportField_isActive_idx" ON "ReportField"("isActive");

-- CreateIndex
CREATE INDEX "ReportField_type_idx" ON "ReportField"("type");

-- CreateIndex
CREATE INDEX "ReportAnswer_fieldId_idx" ON "ReportAnswer"("fieldId");

-- CreateIndex
CREATE INDEX "ReportAnswer_studentId_idx" ON "ReportAnswer"("studentId");

-- CreateIndex
CREATE UNIQUE INDEX "ReportAnswer_reportId_fieldId_studentId_key" ON "ReportAnswer"("reportId", "fieldId", "studentId");

-- CreateIndex
CREATE INDEX "ReportAttachment_reportId_createdAt_idx" ON "ReportAttachment"("reportId", "createdAt");

-- AddForeignKey
ALTER TABLE "ReportAnswer" ADD CONSTRAINT "ReportAnswer_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "PublicReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportAnswer" ADD CONSTRAINT "ReportAnswer_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "ReportField"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportAttachment" ADD CONSTRAINT "ReportAttachment_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "PublicReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;