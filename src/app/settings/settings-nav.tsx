"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV_ITEMS: Array<{ label: string; href: string }> = [
  { label: "Endpoints", href: "/settings/endpoints" },
  { label: "Agents", href: "/settings/agents" },
  { label: "Scenarios", href: "/settings/scenarios" },
  { label: "Lorebooks", href: "/settings/lorebooks" },
  { label: "Tools", href: "/settings/tools" },
  { label: "Autopilot", href: "/settings/autopilot" },
  { label: "General", href: "/settings/general" },
];

export function SettingsNav() {
  const pathname = usePathname() ?? "";

  return (
    <nav className="grid gap-1 p-2" aria-label="Settings navigation">
      {NAV_ITEMS.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={[
              "rounded-lg px-3 py-2 text-sm transition",
              active ? "bg-ink/10 text-ink" : "text-ink/70 hover:bg-ink/10 hover:text-ink",
            ].join(" ")}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

