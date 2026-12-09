"use client";

import { readableError } from "@/lib/readable-errors";

export function ReadableErrorAlert({
  message,
  fallback = "The request could not be completed.",
  category,
  className = "",
}: {
  message: unknown;
  fallback?: string;
  category?: Parameters<typeof readableError>[2];
  className?: string;
}) {
  if (!message) return null;
  const info = readableError(message, fallback, category);
  return (
    <section role="alert" className={`user-alert is-error readable-error ${className}`.trim()}>
      <strong>{info.title}</strong>
      <span className="readable-error-category">{info.category}</span>
      <p>{info.message}</p>
      <p><strong>What to do next:</strong> {info.recovery}</p>
    </section>
  );
}
