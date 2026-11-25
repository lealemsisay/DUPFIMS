"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { CustomFieldAnswer } from "@/lib/student-types";

export function CustomFieldForm({ gate = false }: { gate?: boolean }) {
  const router = useRouter();
  const [fields, setFields] = useState<CustomFieldAnswer[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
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
          Object.fromEntries(result.fields.map((field) => [field.id, field.value ?? ""])),
        );
      })
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : "Unable to load registration fields.");
      })
      .finally(() => setLoading(false));
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      const response = await fetch("/api/custom-fields/me/answers", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: values }),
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
            {fields.map((field) => (
              <label key={field.id}>
                {field.label}{field.required ? " *" : ""}
                {field.type === "SELECT" ? (
                  <select
                    required={field.required}
                    value={values[field.id] ?? ""}
                    onChange={(event) =>
                      setValues((current) => ({ ...current, [field.id]: event.target.value }))
                    }
                  >
                    <option value="">Select an option</option>
                    {field.options.map((option) => (
                      <option key={option} value={option}>{option}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type={field.type === "NUMBER" ? "number" : field.type === "DATE" ? "date" : "text"}
                    required={field.required}
                    maxLength={1000}
                    value={values[field.id] ?? ""}
                    onChange={(event) =>
                      setValues((current) => ({ ...current, [field.id]: event.target.value }))
                    }
                  />
                )}
                <span className="user-field-hint">{field.type.toLowerCase()} field</span>
              </label>
            ))}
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
