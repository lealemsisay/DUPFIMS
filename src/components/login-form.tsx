"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Eye, EyeOff, KeyRound, LockKeyhole, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { loginSchema, type LoginInput } from "@/lib/validations/auth";

type UnclaimedAccount = {
  username: string;
  fullName: string;
  roleName: string;
};

export function LoginForm() {
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [authenticationError, setAuthenticationError] = useState<string>();
  const [cookieBlocked, setCookieBlocked] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [unclaimedAccounts, setUnclaimedAccounts] = useState<UnclaimedAccount[]>([]);
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupUsername, setSetupUsername] = useState("");
  const [setupPassword, setSetupPassword] = useState("");
  const [setupError, setSetupError] = useState<string>();
  const [setupSubmitting, setSetupSubmitting] = useState(false);

  useEffect(() => {
    if (window.location.search) {
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname,
      );
    }

    let cancelled = false;
    fetch("/api/auth/demo-setup", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as {
          mockMode?: boolean;
          unclaimedAccounts?: UnclaimedAccount[];
        };
      })
      .then((data) => {
        if (cancelled || !data?.mockMode || !data.unclaimedAccounts?.length) return;
        setUnclaimedAccounts(data.unclaimedAccounts);
        const preferred =
          data.unclaimedAccounts.find((a) => a.username === "president") ??
          data.unclaimedAccounts[0];
        if (preferred) {
          setSetupUsername(preferred.username);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, []);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { username: "", password: "" },
  });

  async function completeSignIn(username: string, password: string) {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const result = (await response.json()) as {
      error?: string;
      redirectTo?: string;
    };

    if (!response.ok) {
      return {
        ok: false as const,
        error: result.error ?? "The username or password is incorrect.",
      };
    }

    const sessionCheck = await fetch("/api/auth/session", {
      credentials: "include",
      cache: "no-store",
    });
    if (!sessionCheck.ok) {
      setCookieBlocked(true);
      return {
        ok: false as const,
        error:
          "Your browser blocked the login cookie inside the embedded preview. Allow third-party cookies or open DUPFIMS in a new tab to sign in.",
      };
    }

    window.location.assign(result.redirectTo ?? "/dashboard");
    return { ok: true as const };
  }

  async function onSubmit(values: LoginInput) {
    setAuthenticationError(undefined);
    setCookieBlocked(false);
    setIsSubmitting(true);

    try {
      const outcome = await completeSignIn(values.username, values.password);
      if (!outcome.ok) {
        setAuthenticationError(outcome.error);
      }
    } catch {
      setAuthenticationError(
        "Sign-in is temporarily unavailable. Please try again.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function onClaimActor(event: React.FormEvent) {
    event.preventDefault();
    setSetupError(undefined);
    setCookieBlocked(false);

    if (!setupUsername) {
      setSetupError("Choose an actor role to configure.");
      return;
    }
    if (setupPassword.length < 6 || setupPassword.length > 12) {
      setSetupError("Password must be 6 to 12 characters long.");
      return;
    }

    setSetupSubmitting(true);
    try {
      const claimRes = await fetch("/api/auth/demo-setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: setupUsername,
          password: setupPassword,
        }),
      });
      const claimBody = (await claimRes.json()) as {
        ok?: boolean;
        error?: string;
        username?: string;
      };
      if (!claimRes.ok) {
        setSetupError(claimBody.error ?? "Could not configure this actor account.");
        return;
      }

      const outcome = await completeSignIn(setupUsername, setupPassword);
      if (!outcome.ok) {
        setSetupError(outcome.error);
      }
    } catch {
      setSetupError("Setup is temporarily unavailable. Please try again.");
    } finally {
      setSetupSubmitting(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: "14px" }}>
      <form className="login-form" onSubmit={handleSubmit(onSubmit)} noValidate>
        <label className="field-row">
          <span className="field-icon">
            <UserRound aria-hidden="true" size={20} fill="currentColor" />
          </span>
          <input
            {...register("username")}
            className="field-control"
            type="text"
            autoComplete="username"
            placeholder="User name or email"
            aria-label="User name or email"
            aria-invalid={Boolean(errors.username)}
            aria-describedby={errors.username ? "username-error" : undefined}
            disabled={isSubmitting}
          />
        </label>
        {errors.username ? (
          <p className="form-error" id="username-error" role="alert">
            {errors.username.message}
          </p>
        ) : null}

        <label className="field-row">
          <span className="field-icon">
            <LockKeyhole aria-hidden="true" size={19} fill="currentColor" />
          </span>
          <span className="password-field">
            <input
              {...register("password")}
              className="field-control"
              type={passwordVisible ? "text" : "password"}
              autoComplete="current-password"
              placeholder="Password"
              aria-label="Password"
              aria-invalid={Boolean(errors.password)}
              aria-describedby={errors.password ? "password-error" : undefined}
              disabled={isSubmitting}
            />
            <button
              className="password-toggle"
              type="button"
              onClick={() => setPasswordVisible((visible) => !visible)}
              aria-label={passwordVisible ? "Hide password" : "Show password"}
              aria-pressed={passwordVisible}
              disabled={isSubmitting}
            >
              {passwordVisible ? (
                <EyeOff aria-hidden="true" size={18} />
              ) : (
                <Eye aria-hidden="true" size={18} />
              )}
            </button>
          </span>
        </label>
        {errors.password ? (
          <p className="form-error" id="password-error" role="alert">
            {errors.password.message}
          </p>
        ) : null}

        {authenticationError ? (
          <p className="form-error" role="alert">
            {authenticationError}
            {cookieBlocked ? (
              <>
                {" "}
                <a
                  href="/"
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ textDecoration: "underline", fontWeight: 600 }}
                >
                  Open in new tab
                </a>
              </>
            ) : null}
          </p>
        ) : null}

        <button className="submit-button" type="submit" disabled={isSubmitting}>
          {isSubmitting ? "Signing in..." : "Login"}
        </button>
      </form>

      {unclaimedAccounts.length > 0 ? (
        <div
          style={{
            borderTop: "1px solid #e6ece9",
            paddingTop: "12px",
            fontFamily: "Arial, Helvetica, sans-serif",
          }}
        >
          <button
            type="button"
            onClick={() => setSetupOpen((prev) => !prev)}
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "8px",
              padding: "6px 0",
              border: 0,
              background: "transparent",
              color: "#207d52",
              fontSize: "12px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
              <KeyRound aria-hidden="true" size={14} />
              First-time actor setup ({unclaimedAccounts.length} available)
            </span>
            <span>{setupOpen ? "Hide" : "Configure"}</span>
          </button>

          {setupOpen ? (
            <form
              onSubmit={onClaimActor}
              style={{ display: "grid", gap: "10px", marginTop: "8px" }}
            >
              <select
                aria-label="Choose actor role"
                value={setupUsername}
                onChange={(event) => setSetupUsername(event.target.value)}
                disabled={setupSubmitting}
                style={{
                  height: "38px",
                  border: "1px solid #d5dce0",
                  borderRadius: "5px",
                  padding: "0 10px",
                  fontSize: "13px",
                  color: "#26333a",
                  background: "#fff",
                }}
              >
                {unclaimedAccounts.map((account) => (
                  <option key={account.username} value={account.username}>
                    {account.roleName} ({account.username})
                  </option>
                ))}
              </select>

              <input
                type="password"
                value={setupPassword}
                onChange={(event) => setSetupPassword(event.target.value)}
                placeholder="Choose password (6–12 chars)"
                aria-label="Choose actor password"
                minLength={6}
                maxLength={12}
                disabled={setupSubmitting}
                style={{
                  height: "38px",
                  border: "1px solid #d5dce0",
                  borderRadius: "5px",
                  padding: "0 12px",
                  fontSize: "13px",
                  color: "#26333a",
                }}
              />

              {setupError ? (
                <p className="form-error" role="alert" style={{ marginTop: 0 }}>
                  {setupError}
                </p>
              ) : null}

              <button
                type="submit"
                disabled={setupSubmitting}
                style={{
                  height: "38px",
                  border: "1px solid #207d52",
                  borderRadius: "5px",
                  background: "#f3faf6",
                  color: "#176844",
                  fontSize: "13px",
                  fontWeight: 600,
                  cursor: setupSubmitting ? "wait" : "pointer",
                }}
              >
                {setupSubmitting ? "Configuring..." : "Set Password & Sign In"}
              </button>
            </form>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
