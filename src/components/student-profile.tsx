"use client";

import { ArrowLeft, Pencil, RefreshCw, UserRound } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { formatAuditEvent } from "@/lib/audit-formatter";
import { StudentForm } from "./student-form";
import type { StudentDetail, StudentOptions } from "@/lib/student-types";

function formatDate(value: string) {
  return new Date(value).toLocaleString();
}

export function StudentProfile({
  studentId,
  canManage,
}: {
  studentId: string;
  canManage: boolean;
}) {
  const [student, setStudent] = useState<StudentDetail>();
  const [options, setOptions] = useState<StudentOptions>({
    campuses: [],
    departments: [],
    programs: [],
    batches: [],
    academicYears: [],
  });
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    setError(undefined);
    try {
      const response = await fetch(`/api/students/${encodeURIComponent(studentId)}`, {
        cache: "no-store",
      });
      const data = (await response.json()) as StudentDetail & { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Student record not found.");
      setStudent(data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load this student.");
    }
  }, [studentId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    fetch("/api/students/options")
      .then((response) => response.json())
      .then((data: StudentOptions) => setOptions(data))
      .catch(() => undefined);
    return () => window.clearTimeout(timer);
  }, [load]);

  return (
    <section className="module-page user-management" aria-labelledby="student-profile-title">
      <div className="dashboard-welcome user-management-heading">
        <div>
          <h1 id="student-profile-title">{student?.fullName ?? "Member profile"}</h1>
          <p>{student ? `${student.studentId} · ${student.campus.name}` : "Registered student record"}</p>
        </div>
        <div className="user-management-heading-actions">
          <Link className="user-secondary-button" href="/dashboard/students">
            <ArrowLeft aria-hidden="true" size={14} /> Back to Peace Forum Members
          </Link>
          <button className="user-secondary-button" type="button" onClick={() => void load()}>
            <RefreshCw aria-hidden="true" size={14} /> Refresh
          </button>
          {canManage && student ? (
            <button className="user-primary-button" type="button" onClick={() => setEditing(true)}>
              <Pencil aria-hidden="true" size={14} /> Edit record
            </button>
          ) : null}
        </div>
      </div>

      {error ? <p className="user-alert is-error">{error}</p> : null}
      {notice ? <p className="user-alert is-success">{notice}</p> : null}

      {student ? (
        <div className="detail-split-layout">
          <aside className="detail-summary-card" aria-label="Student summary">
            <div className="detail-summary-avatar">
              <UserRound size={42} aria-hidden="true" />
            </div>
            <h2 className="detail-summary-name">{student.fullName}</h2>
            <p className="detail-summary-subtitle">{student.studentId}</p>

            <dl className="detail-summary-rows">
              <div><dt>Sex</dt><dd>{student.sex}</dd></div>
              <div><dt>Phone number</dt><dd>{student.phoneNumber ?? "Not provided"}</dd></div>
              <div><dt>Campus</dt><dd>{student.campus.name} ({student.campus.code})</dd></div>
              <div><dt>Department</dt><dd>{student.department}</dd></div>
              <div><dt>Program</dt><dd>{student.program}</dd></div>
              <div><dt>Academic year</dt><dd>{student.academicYear}</dd></div>
              <div><dt>Account</dt><dd>{student.accountUsername ? `@${student.accountUsername}` : "Not provisioned"}</dd></div>
            </dl>
          </aside>

          <div className="detail-main-stack">
            <div className="user-list-card">
              <div className="user-section-header">
                <h2>Registration details</h2>
                <span>{formatDate(student.createdAt)}</span>
              </div>
              <dl className="user-detail-grid student-detail-grid">
                <div><dt>Student ID</dt><dd>{student.studentId}</dd></div>
                <div><dt>Full name</dt><dd>{student.fullName}</dd></div>
                <div><dt>Sex</dt><dd>{student.sex}</dd></div>
                <div><dt>Phone number</dt><dd>{student.phoneNumber ?? "Not provided"}</dd></div>
                <div><dt>Campus</dt><dd>{student.campus.name} ({student.campus.code})</dd></div>
                <div><dt>Department</dt><dd>{student.department}</dd></div>
                <div><dt>Program</dt><dd>{student.program}</dd></div>
                <div><dt>Batch</dt><dd>{student.batch ?? "Not provided"}</dd></div>
                <div><dt>Academic year</dt><dd>{student.academicYear}</dd></div>
                <div><dt>Year of study</dt><dd>{student.yearOfStudy ?? "Not provided"}</dd></div>
                <div><dt>Block</dt><dd>{student.block ?? "Not provided"}</dd></div>
                <div><dt>Dormitory</dt><dd>{student.dormitory ?? "Not provided"}</dd></div>
                <div><dt>Room</dt><dd>{student.room ?? "Not provided"}</dd></div>
                <div><dt>Account</dt><dd>{student.accountUsername ? `@${student.accountUsername}` : "Not provisioned"}</dd></div>
                <div><dt>Registered by</dt><dd>{student.createdBy?.fullName ?? "System"}</dd></div>
                <div><dt>Last updated</dt><dd>{formatDate(student.updatedAt)}</dd></div>
              </dl>
            </div>

            <div className="user-list-card">
              <div className="user-section-header">
                <h2>Change history</h2>
                <span>{student.history.length} most recent entries</span>
              </div>
              <div className="user-table-wrap">
                <table className="user-table">
                  <thead>
                    <tr><th>When</th><th>Event</th><th>Actor</th><th>Details</th></tr>
                  </thead>
                  <tbody>
                    {student.history.length === 0 ? (
                      <tr><td className="user-table-message" colSpan={4}>No history recorded.</td></tr>
                    ) : (
                      student.history.map((entry) => {
                        const formatted = formatAuditEvent({
                          action: entry.action,
                          entityType: "Student",
                          detail: entry.detail,
                          actorName: entry.actor,
                        });
                        return (
                          <tr key={entry.id}>
                            <td>{formatDate(entry.createdAt)}</td>
                            <td>
                              <span className="audit-category-badge">{formatted.category}</span>
                              <span className="user-table-secondary" style={{ color: "#20372c", fontWeight: 600 }}>
                                {formatted.title}
                              </span>
                            </td>
                            <td>{entry.actor ?? "System"}</td>
                            <td>
                              <div className="audit-detail-formatted">
                                <p className="audit-detail-summary">{formatted.summary}</p>
                                {formatted.changes.length > 0 ? (
                                  <div className="audit-changes-list">
                                    {formatted.changes.map((c, idx) => (
                                      <span key={`${c.field}-${idx}`} className="audit-change-pill">
                                        <strong>{c.field}:</strong>{" "}
                                        {c.from !== undefined && c.to !== undefined
                                          ? `${c.from} → ${c.to}`
                                          : c.to ?? c.from ?? "Updated"}
                                      </span>
                                    ))}
                                  </div>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="user-list-card">
              <div className="user-section-header">
                <h2>Linked disciplinary cases</h2>
                <span>{student.cases.length} case(s)</span>
              </div>
              <div className="user-table-wrap">
                <table className="user-table">
                  <thead>
                    <tr><th>Case number</th><th>Status</th><th>Summary</th><th>Opened</th></tr>
                  </thead>
                  <tbody>
                    {student.cases.length === 0 ? (
                      <tr><td className="user-table-message" colSpan={4}>No disciplinary cases linked to this student.</td></tr>
                    ) : (
                      student.cases.map((item) => (
                        <tr key={item.id}>
                          <td><strong>{item.caseNumber}</strong></td>
                          <td>{item.status.replaceAll("_", " ")}</td>
                          <td>{item.summary}</td>
                          <td>{formatDate(item.createdAt)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {editing && student ? (
        <div className="user-dialog-backdrop">
          <div className="user-dialog" role="dialog" aria-modal="true" aria-label="Edit student">
            <div className="user-dialog-header">
              <h2>Edit {student.fullName}</h2>
              <button className="user-icon-button" type="button" onClick={() => setEditing(false)} aria-label="Close">×</button>
            </div>
            <StudentForm
              options={options}
              student={student}
              onCancel={() => setEditing(false)}
              onSaved={() => {
                setEditing(false);
                setNotice("Student record updated.");
                void load();
              }}
            />
          </div>
        </div>
      ) : null}
    </section>
  );
}
