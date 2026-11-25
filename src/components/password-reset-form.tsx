"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FormEvent } from "react";
import { PasswordInput } from "./password-input";

export function PasswordResetForm() {
  const router = useRouter();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    setNotice(undefined);
    setIsSubmitting(true);

    const formData = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: String(formData.get("token") ?? "").trim(),
          password: formData.get("password"),
        }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(result.error ?? "Unable to reset your password.");
        return;
      }
      setNotice("Your password was reset. You can now sign in.");
      event.currentTarget.reset();
      router.refresh();
    } catch {
      setError("Password reset is temporarily unavailable. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form className="login-form" onSubmit={onSubmit}>
      <label className="password-change-field">
        <span>Reset token</span>
        <textarea
          className="field-control password-change-input"
          name="token"
          rows={3}
          required
          disabled={isSubmitting}
        />
      </label>
      <label className="password-change-field">
        <span>New password</span>
        <PasswordInput
          className="field-control password-change-input"
          name="password"
          autoComplete="new-password"
          minLength={6}
          maxLength={12}
          required
          disabled={isSubmitting}
        />
      </label>
      <p className="password-hint">
        Use 6 to 12 characters. Enter the one-time token issued by the System Administrator.
      </p>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {notice ? <p className="password-hint" role="status">{notice}</p> : null}
      <button className="submit-button" type="submit" disabled={isSubmitting}>
        {isSubmitting ? "Resetting password..." : "Reset password"}
      </button>
    </form>
  );
}
