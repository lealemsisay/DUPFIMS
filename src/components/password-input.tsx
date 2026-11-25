"use client";

import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import type { ComponentPropsWithRef } from "react";

type PasswordInputProps = Omit<ComponentPropsWithRef<"input">, "type">;

export function PasswordInput({ ref, disabled, ...props }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  return (
    <span className="password-field">
      <input {...props} ref={ref} disabled={disabled} type={visible ? "text" : "password"} />
      <button
        type="button"
        className="password-toggle"
        disabled={disabled}
        onClick={(event) => {
          event.preventDefault();
          setVisible((value) => !value);
        }}
        aria-label={visible ? "Hide password" : "Show password"}
        aria-pressed={visible}
      >
        {visible ? (
          <EyeOff aria-hidden="true" size={18} />
        ) : (
          <Eye aria-hidden="true" size={18} />
        )}
      </button>
    </span>
  );
}
