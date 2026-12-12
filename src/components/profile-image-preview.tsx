"use client";

import { Expand, UserRound, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";

export type ProfileImageTarget = {
  src: string;
  alt: string;
  title?: string;
  subtitle?: string;
};

type PreviewContextValue = {
  openPreview: (target: ProfileImageTarget) => void;
  closePreview: () => void;
};

const ProfileImagePreviewContext = createContext<PreviewContextValue | null>(null);

export function ProfileImageModal({
  image,
  onClose,
}: {
  image: ProfileImageTarget | null;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!image) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [image, onClose]);

  if (!image) return null;

  return (
    <div
      className="profile-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${image.title ?? image.alt} profile photo`}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="profile-lightbox-dialog">
        <div className="profile-lightbox-header">
          <div className="profile-lightbox-meta">
            <strong>{image.title ?? image.alt}</strong>
            {image.subtitle ? <span>{image.subtitle}</span> : null}
          </div>
          <button
            type="button"
            className="profile-lightbox-close"
            onClick={onClose}
            aria-label="Close image preview"
          >
            <X size={18} aria-hidden="true" />
            <span>Close</span>
          </button>
        </div>
        <div className="profile-lightbox-stage">
          {/* eslint-disable-next-line @next/next/no-img-element -- authenticated user photo preview at natural proportions */}
          <img
            src={image.src}
            alt={image.alt}
            className="profile-lightbox-img"
          />
        </div>
      </div>
    </div>
  );
}

export function ProfileImagePreviewProvider({ children }: { children: ReactNode }) {
  const [activeImage, setActiveImage] = useState<ProfileImageTarget | null>(null);

  const openPreview = useCallback((target: ProfileImageTarget) => {
    setActiveImage(target);
  }, []);

  const closePreview = useCallback(() => {
    setActiveImage(null);
  }, []);

  return (
    <ProfileImagePreviewContext.Provider value={{ openPreview, closePreview }}>
      {children}
      <ProfileImageModal image={activeImage} onClose={closePreview} />
    </ProfileImagePreviewContext.Provider>
  );
}

export function useProfileImagePreview() {
  const ctx = useContext(ProfileImagePreviewContext);
  const [fallbackImage, setFallbackImage] = useState<ProfileImageTarget | null>(null);

  if (ctx) return ctx;

  return {
    openPreview: (target: ProfileImageTarget) => setFallbackImage(target),
    closePreview: () => setFallbackImage(null),
    fallbackImage,
  };
}

export function ClickableProfileAvatar({
  src,
  name,
  subtitle,
  size = 40,
  className = "",
  fallbackText,
}: {
  src: string | null | undefined;
  name: string;
  subtitle?: string;
  size?: number;
  className?: string;
  fallbackText?: string;
}) {
  const { openPreview } = useProfileImagePreview();
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const activeSrc = src && src !== failedSrc ? src : null;

  if (!activeSrc) {
    return (
      <span
        className={`pf-avatar-fallback ${className}`.trim()}
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        {fallbackText ?? <UserRound size={Math.max(14, Math.round(size * 0.45))} />}
      </span>
    );
  }

  return (
    <button
      type="button"
      className={`pf-avatar-trigger ${className}`.trim()}
      style={{ width: size, height: size }}
      onClick={() =>
        openPreview({
          src: activeSrc,
          alt: `${name} profile photo`,
          title: name,
          subtitle,
        })
      }
      aria-label={`View larger profile photo for ${name}`}
      title="Click to enlarge photo"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- authenticated member photo thumbnail */}
      <img
        src={activeSrc}
        alt={`${name} profile photo`}
        onError={() => setFailedSrc(activeSrc)}
      />
      <span className="pf-avatar-zoom-hint" aria-hidden="true">
        <Expand size={10} />
      </span>
    </button>
  );
}
