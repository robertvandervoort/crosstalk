"use client";

import { toggleTheme } from "@/lib/theme";

// Both labels are rendered and CSS shows the right one, so the server HTML is
// correct for either theme and there is nothing to mismatch on hydration.
export function ThemeToggle() {
  return (
    <button
      type="button"
      onClick={toggleTheme}
      title="Switch between light and dark mode"
      className="inline-flex cursor-pointer items-center rounded-md border border-ink/20 px-3 py-1.5 text-ink/80 transition-colors hover:bg-ink/10 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/40"
    >
      <span className="inline-flex items-center gap-2 dark:hidden">
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="h-4 w-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
        </svg>
        <span className="sr-only sm:not-sr-only">Dark mode</span>
      </span>
      <span className="hidden items-center gap-2 dark:inline-flex">
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="h-4 w-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
        <span className="sr-only sm:not-sr-only">Light mode</span>
      </span>
    </button>
  );
}
