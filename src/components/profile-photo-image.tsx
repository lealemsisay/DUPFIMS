"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

export function ProfileImageLightbox({
  src,
  alt,
  caption,
  onClose,
}: {
  src: string;
  alt: string;
  caption?: string;
  onClose: () => void;
}) {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="profile-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={alt || "Profile picture preview"}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="profile-lightbox-dialog">
        <div className="profile-lightbox-header">
          <span className="profile-lightbox-caption">
            {caption || alt || "Profile picture"}
          </span>
          <button
            type="button"
            className="profile-lightbox-close"
            aria-label="Close image preview"
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
            <span>Close</span>
          </button>
        </div>
        <div className="profile-lightbox-body">
          {/* eslint-disable-next-line @next/next/no-img-element -- authenticated full-proportion preview */}
          <img
            src={src}
            alt={alt || "Profile picture"}
            className="profile-lightbox-image"
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function ProfilePhotoImage({
  userId,
  hasPhoto,
  name,
  version,
  fallback,
  size = 36,
  previewable = true,
  srcOverride,
}: {
  userId: string;
  hasPhoto?: boolean;
  name?: string;
  version?: string | null;
  fallback?: React.ReactNode;
  size?: number;
  previewable?: boolean;
  srcOverride?: string | null;
}) {
  const [open, setOpen] = useState(false);

  if (!hasPhoto && !srcOverride) return <>{fallback ?? null}</>;

  const src =
    srcOverride ||
    `/api/profile/photo/${encodeURIComponent(userId)}${
      version ? `?v=${encodeURIComponent(version)}` : ""
    }`;
  const alt = name ? `${name} profile picture` : "Profile picture";

  if (!previewable) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- authenticated, permission-checked stream
      <img
        src={src}
        alt={alt}
        width={size}
        height={size}
        style={{ objectFit: "cover", borderRadius: "50%" }}
        loading="lazy"
      />
    );
  }

  return (
    <>
      <button
        type="button"
        className="profile-photo-trigger"
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
        aria-label={`View larger profile picture${name ? ` for ${name}` : ""}`}
        title="Click to view larger image"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- authenticated, permission-checked stream */}
        <img
          src={src}
          alt={alt}
          width={size}
          height={size}
          style={{ objectFit: "cover", borderRadius: "50%", display: "block" }}
          loading="lazy"
        />
      </button>
      {open ? (
        <ProfileImageLightbox
          src={src}
          alt={alt}
          caption={name}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
