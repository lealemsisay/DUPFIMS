"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import type { StudentOptions, StudentRecord } from "@/lib/student-types";

type FormState = {
  studentId: string;
  fullName: string;
  sex: "MALE" | "FEMALE" | "OTHER";
  phoneNumber: string;
  campusId: string;
  department: string;
  program: string;
  batch: string;
  academicYear: string;
  yearOfStudy: string;
  block: string;
  dormitory: string;
  room: string;
};

function initialState(options: StudentOptions, student?: StudentRecord): FormState {
  return {
    studentId: student?.studentId ?? "",
    fullName: student?.fullName ?? "",
    sex: student?.sex ?? "OTHER",
    phoneNumber: student?.phoneNumber ?? "",
    campusId: student?.campus.id ?? options.campuses[0]?.id ?? "",
    department: student?.department ?? "",
    program: student?.program ?? "",
    batch: student?.batch ?? "",
    academicYear: student?.academicYear ?? "",
    yearOfStudy: student?.yearOfStudy?.toString() ?? "",
    block: student?.block ?? "",
    dormitory: student?.dormitory ?? "",
    room: student?.room ?? "",
  };
}

export function StudentForm({
  options,
  student,
  onSaved,
  onCancel,
}: {
  options: StudentOptions;
  student?: StudentRecord;
  onSaved: (student: StudentRecord) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<FormState>(() => initialState(options, student));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  function setField<K extends keyof FormState>(field: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      const response = await fetch(
        student ? `/api/students/${encodeURIComponent(student.id)}` : "/api/students",
        {
          method: student ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...form,
            phoneNumber: form.phoneNumber || null,
            batch: form.batch || null,
            yearOfStudy: form.yearOfStudy ? Number(form.yearOfStudy) : null,
            block: form.block || null,
            dormitory: form.dormitory || null,
            room: form.room || null,
          }),
        },
      );
      const result = (await response.json()) as { error?: string; student?: StudentRecord };
      if (!response.ok || !result.student) {
        setError(result.error ?? "Unable to save this student record.");
        return;
      }
      onSaved(result.student);
    } catch {
      setError("Student service is temporarily unavailable. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="user-form" onSubmit={onSubmit}>
      <div className="user-form-grid">
        <label>
          Student ID
          <input
            required
            minLength={2}
            maxLength={64}
            value={form.studentId}
            onChange={(event) => setField("studentId", event.target.value)}
            placeholder="e.g. DU/2026/001"
          />
          <span className="user-field-hint">Used as the account username when an import creates one.</span>
        </label>
        <label>
          Full name
          <input
            required
            maxLength={160}
            value={form.fullName}
            onChange={(event) => setField("fullName", event.target.value)}
          />
        </label>
        <label>
          Sex
          <select value={form.sex} onChange={(event) => setField("sex", event.target.value as FormState["sex"])}>
            <option value="MALE">Male</option>
            <option value="FEMALE">Female</option>
            <option value="OTHER">Other</option>
          </select>
        </label>
        <label>
          Phone number
          <input
            maxLength={32}
            value={form.phoneNumber}
            onChange={(event) => setField("phoneNumber", event.target.value)}
          />
        </label>
        <label>
          Campus
          <select
            required
            value={form.campusId}
            onChange={(event) => setField("campusId", event.target.value)}
          >
            {options.campuses.map((campus) => (
              <option key={campus.id} value={campus.id}>
                {campus.name} ({campus.code})
              </option>
            ))}
          </select>
        </label>
        <label>
          Department
          <input
            required
            list="student-departments"
            maxLength={120}
            value={form.department}
            onChange={(event) => setField("department", event.target.value)}
          />
        </label>
        <label>
          Program
          <input
            required
            list="student-programs"
            maxLength={120}
            value={form.program}
            onChange={(event) => setField("program", event.target.value)}
          />
        </label>
        <label>
          Academic year
          <input
            required
            list="student-academic-years"
            maxLength={40}
            value={form.academicYear}
            onChange={(event) => setField("academicYear", event.target.value)}
            placeholder="e.g. 2025/2026"
          />
        </label>
        <label>
          Batch
          <input
            list="student-batches"
            maxLength={40}
            value={form.batch}
            onChange={(event) => setField("batch", event.target.value)}
          />
        </label>
        <label>
          Year of study
          <input
            type="number"
            min={1}
            max={10}
            value={form.yearOfStudy}
            onChange={(event) => setField("yearOfStudy", event.target.value)}
          />
        </label>
        <label>
          Block
          <input maxLength={60} value={form.block} onChange={(event) => setField("block", event.target.value)} />
        </label>
        <label>
          Dormitory
          <input
            maxLength={80}
            value={form.dormitory}
            onChange={(event) => setField("dormitory", event.target.value)}
          />
        </label>
        <label>
          Room
          <input maxLength={40} value={form.room} onChange={(event) => setField("room", event.target.value)} />
        </label>
      </div>
      <datalist id="student-departments">
        {options.departments.map((value) => <option key={value} value={value} />)}
      </datalist>
      <datalist id="student-programs">
        {options.programs.map((value) => <option key={value} value={value} />)}
      </datalist>
      <datalist id="student-academic-years">
        {options.academicYears.map((value) => <option key={value} value={value} />)}
      </datalist>
      <datalist id="student-batches">
        {options.batches.map((value) => <option key={value} value={value} />)}
      </datalist>
      {error ? <p className="user-alert is-error">{error}</p> : null}
      <div className="user-dialog-actions">
        <button className="user-secondary-button" type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button className="user-primary-button" type="submit" disabled={busy}>
          {busy ? "Saving..." : student ? "Save changes" : "Register student"}
        </button>
      </div>
    </form>
  );
}
