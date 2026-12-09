"use client";

export function ProfilePhotoImage({
  userId,
  hasPhoto,
  name,
  version,
  fallback,
  size = 36,
}: {
  userId: string;
  hasPhoto?: boolean;
  name?: string;
  version?: string | null;
  fallback?: React.ReactNode;
  size?: number;
}) {
  if (!hasPhoto) return <>{fallback ?? null}</>;
  const src = `/api/profile/photo/${encodeURIComponent(userId)}${
    version ? `?v=${encodeURIComponent(version)}` : ""
  }`;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- authenticated, permission-checked stream
    <img
      src={src}
      alt={name ? `${name} profile picture` : ""}
      width={size}
      height={size}
      style={{ objectFit: "cover", borderRadius: "50%" }}
      loading="lazy"
    />
  );
}
