"use client";

import {
  Building2,
  Camera,
  CheckCircle2,
  KeyRound,
  Mail,
  Phone,
  ShieldCheck,
  Trash2,
  UserRound,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { useProfileImagePreview } from "./profile-image-preview";
import { ReadableErrorAlert } from "./readable-error-alert";
import { apiError } from "@/lib/readable-errors";

type Profile = {
  id: string;
  username: string;
  email: string | null;
  fullName: string;
  phoneNumber: string | null;
  status: string;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  hasPhoto: boolean;
  photoUpdatedAt: string | null;
  roles: Array<{
    name: string;
    description: string | null;
    assignedAt: string;
    permissions: string[];
  }>;
  campuses: Array<{ id: string; name: string; code: string; isPrimary: boolean }>;
  organizationalUnits: Array<{ id: string; name: string }>;
  position: { id: string; positionNumber: number; title: string; description: string | null } | null;
};

const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const photoTypes = ["image/jpeg", "image/png", "image/gif", "image/webp"];

function formatDate(value: string) {
  return new Date(value).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: "include",
    cache: "no-store",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const result = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok) throw apiError(response.status, result, result?.error ?? "The request could not be completed.");
  if (!result) throw apiError(response.status, null, "The server returned an invalid response.", "Server Error");
  return result;
}

export function ProfileWorkspace() {
  const router = useRouter();
  const { openPreview } = useProfileImagePreview();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const [editing, setEditing] = useState(false);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [saving, setSaving] = useState(false);

  const [photoBusy, setPhotoBusy] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string>();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiJson<{ profile: Profile }>("/api/profile");
      setProfile(data.profile);
      setFullName(data.profile.fullName);
      setEmail(data.profile.email ?? "");
      setPhoneNumber(data.profile.phoneNumber ?? "");
      setError(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load your profile.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function saveDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(undefined);
    try {
      const data = await apiJson<{ profile: Profile }>("/api/profile", {
        method: "PATCH",
        body: JSON.stringify({
          fullName: fullName.trim(),
          email: email.trim(),
          phoneNumber: phoneNumber.trim(),
        }),
      });
      setProfile(data.profile);
      setEditing(false);
      setNotice("Profile updated.");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update your profile.");
    } finally {
      setSaving(false);
    }
  }

  async function uploadPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!photoTypes.includes(file.type)) {
      setError("Choose a JPEG, PNG, GIF, or WebP image.");
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      setError("Choose an image smaller than 2 MB.");
      return;
    }
    setPhotoBusy(true);
    setError(undefined);
    try {
      const contentBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result ?? "");
          resolve(result.slice(result.indexOf(",") + 1));
        };
        reader.onerror = () => reject(new Error("Unable to read that image."));
        reader.readAsDataURL(file);
      });
      const data = await apiJson<{ profile: Profile }>("/api/profile/photo", {
        method: "PUT",
        body: JSON.stringify({ mimeType: file.type, contentBase64 }),
      });
      setProfile(data.profile);
      setNotice("Profile photo updated.");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to upload the photo.");
    } finally {
      setPhotoBusy(false);
      if (photoInputRef.current) photoInputRef.current.value = "";
    }
  }

  async function removePhoto() {
    setPhotoBusy(true);
    setError(undefined);
    try {
      const data = await apiJson<{ profile: Profile }>("/api/profile/photo", {
        method: "DELETE",
        body: JSON.stringify({}),
      });
      setProfile(data.profile);
      setNotice("Profile photo removed.");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to remove the photo.");
    } finally {
      setPhotoBusy(false);
    }
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPasswordError(undefined);
    if (newPassword !== confirmPassword) {
      setPasswordError("The new passwords do not match.");
      return;
    }
    setPasswordBusy(true);
    try {
      await apiJson("/api/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setNotice("Password changed.");
    } catch (cause) {
      setPasswordError(cause instanceof Error ? cause.message : "Unable to change your password.");
    } finally {
      setPasswordBusy(false);
    }
  }

  if (loading) return <p className="user-table-message">Loading your profile…</p>;
  if (!profile) {
    return <p className="user-alert is-error">{error ?? "Your profile could not be loaded."}</p>;
  }

  const photoUrl = profile.hasPhoto
    ? `/api/profile/photo?v=${encodeURIComponent(profile.photoUpdatedAt ?? "")}`
    : null;

  return (
    <div className="profile-workspace">
      {error ? <ReadableErrorAlert message={error} /> : null}
      {notice ? <p className="user-alert is-success">{notice}</p> : null}

      <div className="detail-split-layout">
        <aside className="detail-summary-card" aria-label="Account summary">
          {photoUrl ? (
            <button
              type="button"
              className="detail-summary-avatar detail-summary-avatar-btn"
              onClick={() =>
                openPreview({
                  src: photoUrl,
                  alt: `${profile.fullName} profile photo`,
                  title: profile.fullName,
                  subtitle: `@${profile.username}`,
                })
              }
              aria-label={`View larger profile photo for ${profile.fullName}`}
              title="Click to enlarge profile photo"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- authenticated profile photo stream */}
              <img src={photoUrl} alt={`${profile.fullName} profile photo`} />
            </button>
          ) : (
            <div className="detail-summary-avatar">
              <UserRound size={42} aria-hidden="true" />
            </div>
          )}
          <h1 className="detail-summary-name">{profile.fullName}</h1>
          <p className="detail-summary-subtitle">
            @{profile.username} · {profile.roles.map((role) => role.name).join(", ")}
          </p>

          <div className="detail-summary-actions">
            <input
              ref={photoInputRef}
              type="file"
              accept={photoTypes.join(",")}
              hidden
              onChange={(event) => void uploadPhoto(event)}
            />
            <button
              type="button"
              className="detail-summary-btn"
              onClick={() => photoInputRef.current?.click()}
              disabled={photoBusy}
            >
              <Camera size={14} /> {photoBusy ? "Working…" : "Change photo"}
            </button>
            {profile.hasPhoto ? (
              <button
                type="button"
                className="detail-summary-btn"
                onClick={() => void removePhoto()}
                disabled={photoBusy}
              >
                <Trash2 size={14} /> Remove
              </button>
            ) : null}
          </div>

          <dl className="detail-summary-rows">
            <div>
              <dt>Username</dt>
              <dd>{profile.username}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>{profile.status}</dd>
            </div>
            <div>
              <dt>Campus</dt>
              <dd>
                {profile.campuses.length
                  ? profile.campuses
                      .map((campus) => `${campus.name}${campus.isPrimary ? " (primary)" : ""}`)
                      .join(", ")
                  : "All campuses"}
              </dd>
            </div>
            <div>
              <dt>Member since</dt>
              <dd>{formatDate(profile.createdAt)}</dd>
            </div>
            <div>
              <dt>Last sign-in</dt>
              <dd>{profile.lastLoginAt ? formatDateTime(profile.lastLoginAt) : "Not recorded"}</dd>
            </div>
          </dl>
        </aside>

        <div className="detail-main-stack">
          <div className="profile-grid">
            <section className="profile-card" aria-labelledby="profile-details-heading">
              <div className="profile-card-header">
                <h2 id="profile-details-heading">
                  <UserRound size={16} /> Personal information
                </h2>
                {!editing ? (
                  <button
                    type="button"
                    className="user-secondary-button"
                    onClick={() => setEditing(true)}
                  >
                    Edit
                  </button>
                ) : null}
              </div>
              {editing ? (
                <form className="user-form" onSubmit={saveDetails}>
                  <div className="user-form-grid">
                    <label>
                      Full name
                      <input
                        value={fullName}
                        onChange={(event) => setFullName(event.target.value)}
                        required
                        maxLength={160}
                      />
                    </label>
                    <label>
                      Email
                      <input
                        type="email"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        maxLength={254}
                      />
                    </label>
                    <label>
                      Phone number
                      <input
                        type="tel"
                        value={phoneNumber}
                        onChange={(event) => setPhoneNumber(event.target.value)}
                        maxLength={32}
                      />
                    </label>
                    <label>
                      Username
                      <input value={profile.username} readOnly disabled />
                      <span className="user-field-hint">
                        Usernames are managed by the account administrator.
                      </span>
                    </label>
                  </div>
                  <div className="user-dialog-actions">
                    <button
                      type="button"
                      className="user-secondary-button"
                      onClick={() => {
                        setEditing(false);
                        setFullName(profile.fullName);
                        setEmail(profile.email ?? "");
                        setPhoneNumber(profile.phoneNumber ?? "");
                      }}
                      disabled={saving}
                    >
                      Cancel
                    </button>
                    <button type="submit" className="user-primary-button" disabled={saving}>
                      {saving ? "Saving…" : "Save changes"}
                    </button>
                  </div>
                </form>
              ) : (
                <dl className="profile-details">
                  <div>
                    <dt>
                      <UserRound size={14} /> Full name
                    </dt>
                    <dd>{profile.fullName}</dd>
                  </div>
                  <div>
                    <dt>
                      <Mail size={14} /> Email
                    </dt>
                    <dd>{profile.email ?? "Not set"}</dd>
                  </div>
                  <div>
                    <dt>
                      <Phone size={14} /> Phone
                    </dt>
                    <dd>{profile.phoneNumber ?? "Not set"}</dd>
                  </div>
                  <div>
                    <dt>
                      <ShieldCheck size={14} /> Status
                    </dt>
                    <dd>
                      <span
                        className={`user-status ${
                          profile.status === "ACTIVE" ? "user-status-active" : "user-status-inactive"
                        }`}
                      >
                        {profile.status}
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt>
                      <Building2 size={14} /> Campus
                    </dt>
                    <dd>
                      {profile.campuses.length
                        ? profile.campuses
                            .map((campus) => `${campus.name}${campus.isPrimary ? " (primary)" : ""}`)
                            .join(", ")
                        : "All campuses"}
                    </dd>
                  </div>
                  {profile.position ? (
                    <div>
                      <dt>
                        <ShieldCheck size={14} /> Position
                      </dt>
                      <dd>{profile.position.title}</dd>
                    </div>
                  ) : null}
                  {profile.organizationalUnits.length ? (
                    <div>
                      <dt>
                        <Building2 size={14} /> Unit
                      </dt>
                      <dd>{profile.organizationalUnits.map((unit) => unit.name).join(", ")}</dd>
                    </div>
                  ) : null}
                </dl>
              )}
            </section>

            <section className="profile-card" aria-labelledby="profile-account-heading">
              <div className="profile-card-header">
                <h2 id="profile-account-heading">
                  <CheckCircle2 size={16} /> Account information
                </h2>
              </div>
              <dl className="profile-details">
                <div>
                  <dt>Username</dt>
                  <dd>{profile.username}</dd>
                </div>
                <div>
                  <dt>Roles</dt>
                  <dd>
                    {profile.roles.map((role) => (
                      <span key={role.name} className="profile-role-chip">
                        {role.name}
                      </span>
                    ))}
                  </dd>
                </div>
                <div>
                  <dt>Member since</dt>
                  <dd>{formatDate(profile.createdAt)}</dd>
                </div>
                <div>
                  <dt>Last sign-in</dt>
                  <dd>{profile.lastLoginAt ? formatDateTime(profile.lastLoginAt) : "Not recorded"}</dd>
                </div>
                <div>
                  <dt>Permissions</dt>
                  <dd className="profile-permissions">
                    {[...new Set(profile.roles.flatMap((role) => role.permissions))]
                      .sort()
                      .map((permission) => (
                        <span key={permission} className="profile-permission-chip">
                          {permission}
                        </span>
                      ))}
                  </dd>
                </div>
              </dl>
            </section>
          </div>

          <section className="profile-card" aria-labelledby="profile-password-heading">
            <div className="profile-card-header">
              <h2 id="profile-password-heading">
                <KeyRound size={16} /> Change password
              </h2>
            </div>
            <form className="user-form" onSubmit={changePassword}>
              <div className="user-form-grid profile-password-grid">
                <label>
                  Current password
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(event) => setCurrentPassword(event.target.value)}
                    required
                    maxLength={128}
                  />
                </label>
                <label>
                  New password
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                    required
                    minLength={6}
                    maxLength={12}
                  />
                </label>
                <label>
                  Confirm new password
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    required
                    minLength={6}
                    maxLength={12}
                  />
                </label>
              </div>
              <p className="user-field-hint">Use 6 to 12 characters for the new password.</p>
              {passwordError ? <ReadableErrorAlert message={passwordError} category="Validation Error" /> : null}
              <div className="user-dialog-actions">
                <button type="submit" className="user-primary-button" disabled={passwordBusy}>
                  {passwordBusy ? "Changing…" : "Change password"}
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
