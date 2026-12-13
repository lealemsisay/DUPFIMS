"use client";

import { MoreHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export type RowAction = {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
};

export function RowActionMenu({
  label,
  actions,
}: {
  label: string;
  actions: RowAction[];
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const summaryRef = useRef<HTMLElement>(null);
  const [menuPos, setMenuPos] = useState<{
    top: number;
    right: number;
    openUp: boolean;
  } | null>(null);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (
        detailsRef.current?.open &&
        !detailsRef.current.contains(event.target as Node)
      ) {
        detailsRef.current.removeAttribute("open");
        setMenuPos(null);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && detailsRef.current?.open) {
        detailsRef.current.removeAttribute("open");
        setMenuPos(null);
      }
    }

    function handleScrollOrResize() {
      if (detailsRef.current?.open) {
        detailsRef.current.removeAttribute("open");
        setMenuPos(null);
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
    };
  }, []);

  if (actions.length === 0) return null;

  function handleToggle() {
    const details = detailsRef.current;
    const summary = summaryRef.current;
    if (!details || !summary) return;
    if (!details.open) {
      setMenuPos(null);
      return;
    }
    const rect = summary.getBoundingClientRect();
    const estimatedHeight = Math.min(320, actions.length * 36 + 16);
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < estimatedHeight && rect.top > estimatedHeight;
    setMenuPos({
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      right: Math.max(12, window.innerWidth - rect.right),
      openUp,
    });
  }

  return (
    <details
      ref={detailsRef}
      className="row-action-menu"
      onToggle={handleToggle}
    >
      <summary
        ref={summaryRef}
        aria-label={`Actions for ${label}`}
        title="More actions"
      >
        <MoreHorizontal aria-hidden="true" size={18} />
      </summary>
      <div
        className={`row-action-menu-items${menuPos?.openUp ? " is-up" : ""}`}
        role="menu"
        aria-label={`${label} actions`}
        style={
          menuPos
            ? {
                position: "fixed",
                top: menuPos.top,
                right: menuPos.right,
                transform: menuPos.openUp ? "translateY(-100%)" : undefined,
              }
            : undefined
        }
      >
        {actions.map((action) => (
          <button
            type="button"
            role="menuitem"
            key={action.label}
            className={action.destructive ? "is-destructive" : undefined}
            disabled={action.disabled}
            onClick={() => {
              detailsRef.current?.removeAttribute("open");
              setMenuPos(null);
              action.onSelect();
            }}
          >
            {action.label}
          </button>
        ))}
      </div>
    </details>
  );
}
