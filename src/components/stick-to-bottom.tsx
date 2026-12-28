"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

/** Scrolling down to within this many pixels of the end resumes following. */
const RESUME_DISTANCE_PX = 24;

export type StickToBottomHandle = {
  /** Jump to the newest content and follow it again. */
  scrollToEnd: () => void;
  /** Bring the pane itself into the browser viewport. */
  revealPane: () => void;
};

/**
 * Scroll pane that follows new content until the reader scrolls up, then stays
 * put until they return to the end (by scrolling or with the arrow button).
 */
export function StickToBottom({
  ref,
  className,
  children,
}: {
  ref?: React.Ref<StickToBottomHandle>;
  className?: string;
  children: React.ReactNode;
}) {
  const paneRef = React.useRef<HTMLDivElement | null>(null);
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const followingRef = React.useRef(true);
  const lastTopRef = React.useRef(0);
  const [following, setFollowingState] = React.useState(true);

  const setFollowing = React.useCallback((next: boolean) => {
    followingRef.current = next;
    setFollowingState(next);
  }, []);

  React.useEffect(() => {
    const pane = paneRef.current;
    const content = contentRef.current;
    if (!pane || !content) return;

    let paneHeight = pane.offsetHeight;
    const observer = new ResizeObserver(() => {
      // With nothing to scroll there is no position to keep.
      if (pane.scrollHeight <= pane.clientHeight) setFollowing(true);
      if (!followingRef.current) {
        paneHeight = pane.offsetHeight;
        return;
      }

      pane.scrollTop = pane.scrollHeight;
      lastTopRef.current = pane.scrollTop;

      // A short chat's pane is still growing: keep its end on screen, but only
      // if this growth is what pushed it off (not the reader scrolling the page).
      const grewBy = pane.offsetHeight - paneHeight;
      paneHeight = pane.offsetHeight;
      const bottom = pane.getBoundingClientRect().bottom;
      if (grewBy > 0 && bottom > window.innerHeight && bottom - grewBy <= window.innerHeight + 1) {
        pane.scrollIntoView({ block: "nearest" });
      }
    });
    observer.observe(pane);
    observer.observe(content);
    return () => observer.disconnect();
  }, [setFollowing]);

  const scrollToEnd = React.useCallback(() => {
    const pane = paneRef.current;
    if (!pane) return;
    setFollowing(true);
    pane.scrollTo({ top: pane.scrollHeight, behavior: "smooth" });
  }, [setFollowing]);

  React.useImperativeHandle(
    ref,
    () => ({
      scrollToEnd,
      revealPane: () => paneRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }),
    }),
    [scrollToEnd],
  );

  function onScroll(e: React.UIEvent<HTMLDivElement>) {
    const pane = e.currentTarget;
    const top = pane.scrollTop;
    const distance = pane.scrollHeight - pane.clientHeight - top;
    // Direction matters: text arriving mid-scroll also increases the distance,
    // and that must not count as the reader leaving the end.
    if (top < lastTopRef.current && distance > 2) setFollowing(false);
    else if (top > lastTopRef.current && distance <= RESUME_DISTANCE_PX) setFollowing(true);
    lastTopRef.current = top;
  }

  function onWheel(e: React.WheelEvent<HTMLDivElement>) {
    // Let go on the first upward tick, before the next word can pull it back.
    if (e.deltaY < 0 && !e.ctrlKey && e.currentTarget.scrollTop > 0) setFollowing(false);
  }

  return (
    <div className="relative">
      <div
        ref={paneRef}
        data-testid="chat-scroll"
        className={cn("overflow-y-auto", className)}
        onScroll={onScroll}
        onWheel={onWheel}
      >
        <div ref={contentRef}>{children}</div>
      </div>

      {following ? null : (
        <button
          type="button"
          onClick={scrollToEnd}
          aria-label="Scroll to latest"
          title="Scroll to latest"
          className="absolute bottom-4 right-6 z-10 inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-ink/20 bg-background text-ink/80 shadow-lg transition-colors hover:border-ink/40 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/40"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 5v14M6 13l6 6 6-6" />
          </svg>
        </button>
      )}
    </div>
  );
}
