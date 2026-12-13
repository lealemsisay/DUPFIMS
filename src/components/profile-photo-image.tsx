"use client";

import { useProfileImagePreview } from "./profile-image-preview";

export function ProfilePhotoImage({
  userId,
  hasPhoto,
  name,
  subtitle,
  version,
  fallback,
  size = 36,
  interactive = true,
}: {
  userId: string;
  hasPhoto?: boolean;
  name?: string;
  subtitle?: string | null;
  version?: string | null;
  fallback?: React.ReactNode;
  size?: number;
  interactive?: boolean;
}) {
  const { openPreview } = useProfileImagePreview();

  if (!hasPhoto) return <>{fallback ?? null}</>;
  const src = `/api/profile/photo/${encodeURIComponent(userId)}${
    version ? `?v=${encodeURIComponent(version)}` : ""
  }`;

  return (
    // eslint-disable-next-line @next/next/no-img-element -- authenticated, permission-checked stream
    <img
      src={src}
      alt={name ? `${name} profile picture` : "Profile picture"}
      width={size}
      height={size}
      style={{
        objectFit: "cover",
        borderRadius: "50%",
        cursor: interactive ? "zoom-in" : undefined,
      }}
      loading="lazy"
      title={interactive ? `Click to enlarge ${name ? name + "'s" : "this"} profile photo` : undefined}
      onClick={
        interactive
          ? (event) => {
              event.stopPropagation();
              openPreview({
                src,
                alt: name ? `${name} profile picture` : "Profile picture",
                title: name || "Profile picture",
                subtitle: subtitle ?? undefined,
              });
            }
          : undefined
      }
    />
  );
}
