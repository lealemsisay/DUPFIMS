"use client";

import { Plus, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { RowActionMenu } from "./row-action-menu";
import { customFieldTypeLabels, type CustomField, type CustomFieldType } from "@/lib/student-types";

type FieldForm = {
  name: string;
  label: string;
  description: string;
  type: CustomFieldType;
  options: string;
  required: boolean;
  isActive: boolean;
  orderNumber: number;
};

const emptyForm: FieldForm = {
  name: "",
  label: "",
  description: "",
  type: "TEXT",
  options: "",
  required: true,
  isActive: true,
  orderNumber: 0,
};

const choiceTypes: CustomFieldType[] = ["SELECT", "RADIO", "CHECKBOXES"];

export function CustomFieldManager() {
  const [fields, setFields] = useState<CustomField[]>([]);
  const [form, setForm] = useState<FieldForm>(emptyForm);
  const [editing, setEditing] = useState<CustomField>();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(undefined);
    try {
      const response = await fetch("/api/custom-fields", { cache: "no-store" });
      const result = (await response.json()) as { fields: CustomField[]; error?: string };
      if (!response.ok) throw new Error(result.error ?? "Unable to load registration fields.");
      setFields(result.fields);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load registration fields.");
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function openForm(field?: CustomField) {
    setEditing(field);
    setForm(
      field
        ? {
            name: field.name,
            label: field.label,
            description: field.description ?? "",
            type: field.type,
            options: field.options.join("\n"),
            required: field.required,
            isActive: field.isActive,
            orderNumber: field.orderNumber ?? 0,
          }
        : emptyForm,
    );
    setError(undefined);
    setDialogOpen(true);
  }

  async function saveField(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const options = form.options
      .split(/[\n,]/)
      .map((option) => option.trim())
      .filter(Boolean);
    try {
      const response = await fetch(
        editing ? `/api/custom-fields/${encodeURIComponent(editing.id)}` : "/api/custom-fields",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...form, options }),
        },
      );
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Unable to save this field.");
      setDialogOpen(false);
      setNotice(editing ? "Registration field updated." : "Registration field created.");
      void load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save this field.");
    } finally {
      setBusy(false);
    }
  }

  async function setActive(field: CustomField, isActive: boolean) {
    setError(undefined);
    try {
      const response = await fetch(`/api/custom-fields/${encodeURIComponent(field.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Unable to update this field.");
      setNotice(isActive ? "Field activated." : "Field archived.");
      void load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update this field.");
    }
  }

  async function removeField(field: CustomField) {
    setError(undefined);
    try {
      const response = await fetch(`/api/custom-fields/${encodeURIComponent(field.id)}`, {
        method: "DELETE",
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Unable to delete this field.");
      setNotice("Registration field deleted.");
      void load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to delete this field.");
    }
  }

  return (
    <div className="user-sections">
      <div className="dashboard-welcome user-management-heading">
        <div>
          <h1>Registration Fields</h1>
          <p>
            Configure the questions members answer during registration. Required fields are
            completed before dashboard access.
          </p>
        </div>
        <div className="user-management-heading-actions">
          <button className="user-secondary-button" type="button" onClick={() => void load()}>
            <RefreshCw aria-hidden="true" size={14} /> Refresh
          </button>
          <button className="user-primary-button" type="button" onClick={() => openForm()}>
            <Plus aria-hidden="true" size={14} /> Add field
          </button>
        </div>
      </div>

      {error ? <p className="user-alert is-error">{error}</p> : null}
      {notice ? <p className="user-alert is-success">{notice}</p> : null}

      <section className="user-list-card" aria-label="Registration fields">
        <div className="user-table-wrap">
          <table className="user-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Label</th>
                <th>Key</th>
                <th>Type</th>
                <th>Required</th>
                <th>Status</th>
                <th>Answers</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {fields.length === 0 ? (
                <tr>
                  <td className="user-table-message" colSpan={8}>
                    No registration fields are configured yet.
                  </td>
                </tr>
              ) : (
                fields.map((field) => (
                  <tr key={field.id}>
                    <td>{field.orderNumber ?? 0}</td>
                    <td>
                      <strong>{field.label}</strong>
                      {field.description ? (
                        <span className="user-table-secondary">{field.description}</span>
                      ) : null}
                    </td>
                    <td>{field.name}</td>
                    <td>{customFieldTypeLabels[field.type]}</td>
                    <td>{field.required ? "Yes" : "No"}</td>
                    <td>
                      <span
                        className={`user-status ${
                          field.isActive ? "user-status-active" : "user-status-inactive"
                        }`}
                      >
                        {field.isActive ? "Active" : "Archived"}
                      </span>
                    </td>
                    <td>{field._count?.answers ?? 0}</td>
                    <td>
                      <RowActionMenu
                        label={field.label}
                        actions={[
                          {
                            label: "Edit field",
                            onSelect: () => openForm(field),
                          },
                          {
                            label: field.isActive ? "Archive field" : "Activate field",
                            onSelect: () => void setActive(field, !field.isActive),
                          },
                          {
                            label: "Delete field",
                            destructive: true,
                            onSelect: () => void removeField(field),
                          },
                        ]}
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {dialogOpen ? (
        <div className="user-dialog-backdrop">
          <div className="user-dialog" role="dialog" aria-modal="true" aria-label="Registration field">
            <div className="user-dialog-header">
              <h2>{editing ? "Edit registration field" : "Add registration field"}</h2>
              <button
                className="user-icon-button"
                type="button"
                onClick={() => setDialogOpen(false)}
                aria-label="Close"
              >
                ×
              </button>
            </div>
            <form className="user-form" onSubmit={saveField}>
              <div className="user-form-grid">
                <label>
                  Display label
                  <input
                    required
                    maxLength={120}
                    value={form.label}
                    onChange={(event) => setForm({ ...form, label: event.target.value })}
                  />
                </label>
                <label>
                  Field key
                  <input
                    required
                    maxLength={64}
                    pattern="[a-zA-Z][a-zA-Z0-9_]*"
                    value={form.name}
                    onChange={(event) => setForm({ ...form, name: event.target.value })}
                  />
                  <span className="user-field-hint">
                    Letters, numbers, and underscores; must start with a letter.
                  </span>
                </label>
                <label className="user-form-span">
                  Description
                  <textarea
                    maxLength={500}
                    rows={2}
                    value={form.description}
                    onChange={(event) => setForm({ ...form, description: event.target.value })}
                    placeholder="Optional guidance shown under the field."
                  />
                </label>
                <label>
                  Type
                  <select
                    value={form.type}
                    onChange={(event) =>
                      setForm({ ...form, type: event.target.value as CustomFieldType })
                    }
                  >
                    {Object.entries(customFieldTypeLabels).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Order
                  <input
                    type="number"
                    min={0}
                    value={form.orderNumber}
                    onChange={(event) =>
                      setForm({ ...form, orderNumber: Number(event.target.value) })
                    }
                  />
                </label>
                {choiceTypes.includes(form.type) ? (
                  <label className="user-form-span">
                    Options (one per line)
                    <textarea
                      required
                      value={form.options}
                      onChange={(event) => setForm({ ...form, options: event.target.value })}
                    />
                  </label>
                ) : null}
                <label className="user-checkbox-field">
                  <input
                    type="checkbox"
                    checked={form.required}
                    onChange={(event) => setForm({ ...form, required: event.target.checked })}
                  />
                  Required before dashboard access
                </label>
                <label className="user-checkbox-field">
                  <input
                    type="checkbox"
                    checked={form.isActive}
                    onChange={(event) => setForm({ ...form, isActive: event.target.checked })}
                  />
                  Active
                </label>
              </div>
              {error ? <p className="user-alert is-error">{error}</p> : null}
              <div className="user-dialog-actions">
                <button
                  className="user-secondary-button"
                  type="button"
                  onClick={() => setDialogOpen(false)}
                  disabled={busy}
                >
                  Cancel
                </button>
                <button className="user-primary-button" type="submit" disabled={busy}>
                  {busy ? "Saving..." : "Save field"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
