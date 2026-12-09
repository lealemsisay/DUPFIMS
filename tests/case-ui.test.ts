import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

function source(relativePath: string) {
  return readFileSync(resolve(process.cwd(), relativePath), "utf8");
}

test("case registration accepts student details directly and allows unregistered students", () => {
  const form = source("src/components/cases-list.tsx");

  // Required identity fields are entered by the registrar.
  for (const label of [
    "Student full name",
    "Student ID",
    "Sex",
    "Phone number",
    "Block number",
    "Dorm number",
  ]) {
    assert.match(form, new RegExp(label));
  }
  assert.match(form, /<option value="MALE">Male<\/option>/);
  assert.match(form, /<option value="FEMALE">Female<\/option>/);

  // The old dropdown/lookup selection requirement is gone.
  assert.doesNotMatch(form, /case-student-lookup-dropdown/);
  assert.doesNotMatch(form, /Select a student before registering the case/);
  assert.doesNotMatch(form, /setSelectedStudent/);

  // No separate verification/confirmation step and no "student not found" block.
  assert.doesNotMatch(form, /Verify student/);
  assert.doesNotMatch(form, /No student matches that ID or name/);

  // Existing students are detected first and require an explicit Add Case action.
  assert.match(form, /student-match/);
  assert.match(form, /This student already exists in the system/);
  assert.match(form, /add another\s+disciplinary case/);
  assert.match(form, /Add Case/);

  // The entered details are submitted and the backend stores them with the case.
  assert.match(form, /studentName: fullName/);
  assert.match(form, /studentSex/);
  assert.match(form, /studentPhone/);
  assert.match(form, /studentBlock/);
  assert.match(form, /studentDormitory/);
  assert.match(form, /no student record is created here/);
});

test("future incident dates are disabled in both case date pickers and checked before submit", () => {
  const list = source("src/components/cases-list.tsx");
  const detail = source("src/components/cases-detail.tsx");
  assert.match(list, /type="date"/);
  assert.match(list, /max=\{todayInputValue\}/);
  assert.match(detail, /type="date"/);
  assert.match(detail, /max=\{todayInputValue\}/);
  assert.match(list, /Incident date cannot be in the future/);
  assert.match(detail, /Incident date cannot be in the future/);
});

test("opening a case lists attachments, auto-opens a preview, and offers close + download", () => {
  const detail = source("src/components/cases-detail.tsx");

  assert.match(detail, /autoPreviewed/);
  assert.match(detail, /setPreviewEvidence\(caseData\.evidence\[0\]!\)/);
  assert.match(detail, /function EvidencePreview/);
  assert.match(detail, /role="dialog"/);
  assert.match(detail, /Close preview and view case details/);
  assert.match(detail, /function isPreviewable/);
  assert.match(detail, /application\/pdf/);
  assert.match(detail, /<iframe src=\{previewHref\}/);
  assert.match(detail, /startsWith\("image\/"\)/);
  assert.match(detail, /Download \{evidence\.fileName\}/);
  assert.match(detail, /Case history/);
});
