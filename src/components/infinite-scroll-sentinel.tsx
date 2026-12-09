"use client";

import { useEffect, useRef } from "react";

/**
 * Continuous-scroll sentinel.
 *
 * Replaces per-page pagination. When this element scrolls near the viewport an
 * `IntersectionObserver` asks the parent to append the next *chunk* of already
 * matching records; nothing already rendered is removed. The visible "Load
 * more" button keeps keyboard/mouse users (and environments without
 * IntersectionObserver) able to advance explicitly. Rendering `hasMore=false`
 * keeps every record on screen with an "all loaded" marker instead of
 * truncating.
 */
export function InfiniteScrollSentinel({
  hasMore,
  loading,
  onLoadMore,
  loadedCount,
  totalCount,
}: {
  /** Whether additional matching records exist on the server. */
  hasMore: boolean;
  /** Whether a chunk is currently being fetched. */
  loading: boolean;
  /** Fetch and append the next chunk. */
  onLoadMore: () => void;
  /** Number of matching records currently rendered. */
  loadedCount?: number;
  /** Total matching records on the server. */
  totalCount?: number;
}) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const onLoadMoreRef = useRef(onLoadMore);
  const loadingRef = useRef(loading);
  const hasMoreRef = useRef(hasMore);

  useEffect(() => {
    onLoadMoreRef.current = onLoadMore;
  }, [onLoadMore]);
  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);
  useEffect(() => {
    hasMoreRef.current = hasMore;
  }, [hasMore]);

  function trigger() {
    if (!loadingRef.current && hasMoreRef.current) onLoadMoreRef.current();
  }

  // Re-check whenever a chunk finished loading: if the sentinel is still in
  // view the observer would not otherwise fire again, and short pages would
  // stop early. The parent guards against duplicate in-flight requests.
  useEffect(() => {
    if (!loading && hasMore) trigger();
  }, [loading, hasMore]);

  useEffect(() => {
    const target = sentinelRef.current;
    if (!target || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) trigger();
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={sentinelRef}
      className="infinite-scroll-sentinel"
      aria-live="polite"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        marginTop: 12,
        minHeight: 32,
        fontFamily: "Arial, Helvetica, sans-serif",
        fontSize: 12,
        color: "var(--muted, #5f6b62)",
      }}
    >
      {typeof loadedCount === "number" && typeof totalCount === "number" ? (
        <span>
          {totalCount === 0
            ? "No matching records"
            : `Showing ${loadedCount} of ${totalCount}`}
        </span>
      ) : null}
      {loading ? (
        <span>Loading more…</span>
      ) : hasMore ? (
        <button
          type="button"
          className="user-secondary-button"
          onClick={trigger}
          style={{ padding: "4px 10px", fontSize: 12 }}
        >
          Load more
        </button>
      ) : (
        <span>{totalCount === 0 ? "" : "All records loaded"}</span>
      )}
    </div>
  );
}
