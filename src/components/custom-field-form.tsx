"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import type { CustomFieldAnswer } from "@/lib/student-types";

type UploadedFile = { fileName: string; mimeType: string; contentBase64: string };

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const acceptedFileTypes =
  "image/jpeg,image/png,image/gif,image/webp,application/pdf,text/plain,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function initialValue(field: CustomFieldAnswer) {
  if (Array.isArray(field.value)) return field.value.join(",");
  return field.value ?? "";
}

export function CustomFieldForm({ gate = false }: { gate?: boolean }) {
  const router = useRouter();
  const [fields, setFields] = useState<CustomFieldAnswer[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, UploadedFile>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    fetch("/api/custom-fields/me", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Unable to load registration fields.");
        return response.json() as Promise<{ fields: CustomFieldAnswer[] }>;
      })
      .then((result) => {
        setFields(result.fields);
        setValues(
          Object.fromEntries(result.fields.map((field) => [field.id, initialValue(field)])),
        );
      })
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : "Unable to load registration fields.");
      })
      .finally(() => setLoading(false));
  }, []);

  function setValue(fieldId: string, value: string) {
    setValues((current) => ({ ...current, [fieldId]: value }));
  }

  function toggleCheckbox(fieldId: string, option: string, checked: boolean) {
    setValues((current) => {
      const selected = new Set(
        (current[fieldId] ?? "").split(",").map((item) => item.trim()).filter(Boolean),
      );
      if (checked) selected.add(option);
      else selected.delete(option);
      return { ...current, [fieldId]: [...selected].join(",") };
    });
  }

  async function onFileChange(fieldId: string, event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setError(`"${file.name}" is larger than 5 MB.`);
      event.target.value = "";
      return;
    }
    const contentBase64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result ?? "");
        resolve(result.slice(result.indexOf(",") + 1));
      };
      reader.onerror = () => reject(new Error("Unable to read that file."));
      reader.readAsDataURL(file);
    }).catch(() => "");
    if (!contentBase64) {
      setError("Unable to read that file.");
      return;
    }
    setError(undefined);
    setFiles((current) => ({
      ...current,
      [fieldId]: {
        fileName: file.name,
        mimeType: file.type || "application/octet-stream",
        contentBase64,
      },
    }));
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      const response = await fetch("/api/custom-fields/me/answers", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: values, files }),
      });
      const result = (await response.json()) as { error?: string; redirectTo?: string };
      if (!response.ok) throw new Error(result.error ?? "Unable to save your answers.");
      router.replace(result.redirectTo ?? "/dashboard");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save your answers.");
      setBusy(false);
    }
  }

  return (
    <main className={gate ? "password-change-page" : "module-page"}>
      <section className={gate ? "login-card password-change-card" : "user-list-card"}>
        <div className="login-card-heading">
          <span className="login-eyebrow">DUPFIMS</span>
          <h1>{gate ? "Complete your registration" : "My registration fields"}</h1>
          <p>
            {gate
              ? "Fill in the required details below before using the dashboard."
              : "Keep your required registration details current."}
          </p>
        </div>
        <form className="user-form" onSubmit={onSubmit}>
          {loading ? <p className="user-field-hint">Loading registration fields…</p> : null}
          {!loading && fields.length === 0 ? (
            <p className="user-field-hint">No custom registration fields are configured.</p>
          ) : null}
          <div className="user-form-grid">
            {fields.map((field) => {
              const id = `custom-field-${field.id}`;
              const value = values[field.id] ?? "";
              return (
                <div className="user-form-field" key={field.id}>
                  <label htmlFor={id}>
                    {field.label}
                    {field.required ? " *" : ""}
                  </label>
                  {field.description ? (
                    <span className="user-field-hint">{field.description}</span>
                  ) : null}
                  {field.type === "LONG_TEXT" ? (
                    <textarea
                      id={id}
                      required={field.required}
                      rows={4}
                      maxLength={5000}
                      value={value}
                      onChange={(event) => setValue(field.id, event.target.value)}
                    />
                  ) : field.type === "SELECT" ? (
                    <select
                      id={id}
                      required={field.required}
                      value={value}
                      onChange={(event) => setValue(field.id, event.target.value)}
                    >
                      <option value="">Select an option</option>
                      {field.options.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  ) : field.type === "RADIO" ? (
                    <div className="custom-field-choices" role="radiogroup" aria-labelledby={id}>
                      {field.options.map((option) => (
                        <label key={option} className="custom-field-choice">
                          <input
                            type="radio"
                            name={id}
                            value={option}
                            required={field.required}
                            checked={value === option}
                            onChange={(event) => setValue(field.id, event.target.value)}
                          />
                          {option}
                        </label>
                      ))}
                    </div>
                  ) : field.type === "CHECKBOXES" ? (
                    <div className="custom-field-choices">
                      {field.options.map((option) => (
                        <label key={option} className="custom-field-choice">
                          <input
                            type="checkbox"
                            value={option}
                            checked={value.split(",").includes(option)}
                            onChange={(event) =>
                              toggleCheckbox(field.id, option, event.target.checked)
                            }
                          />
                          {option}
                        </label>
                      ))}
                    </div>
                  ) : field.type === "FILE_UPLOAD" ? (
                    <div className="custom-field-file">
                      <input
                        id={id}
                        type="file"
                        accept={acceptedFileTypes}
                        onChange={(event) => void onFileChange(field.id, event)}
                      />
                      {files[field.id] ? (
                        <span className="user-field-hint">
                          Selected: {files[field.id].fileName}
                        </span>
                      ) : field.file ? (
                        <span className="user-field-hint">
                          Current file:{" "}
                          <a href={`/api/custom-fields/me/answers/${field.id}/file`}>
                            {field.file.fileName}
                          </a>
                        </span>
                      ) : (
                        <span className="user-field-hint">PDF, image, or document up to 5 MB.</span>
                      )}
                    </div>
                  ) : (
                    <input
                      id={id}
                      type={
                        field.type === "NUMBER"
                          ? "number"
                          : field.type === "DATE"
                            ? "date"
                            : "text"
                      }
                      required={field.required}
                      maxLength={field.type === "TEXT" ? 1000 : undefined}
                      value={value}
                      onChange={(event) => setValue(field.id, event.target.value)}
                    />
                  )}
                </div>
              );
            })}
          </div>
          {error ? <p className="user-alert is-error">{error}</p> : null}
          <div className="user-dialog-actions">
            <button className="user-primary-button" type="submit" disabled={busy || loading}>
              {busy ? "Saving..." : "Save and continue"}
            </button>
          </div>
        </form>
      </section>
    </main>
  );
}
