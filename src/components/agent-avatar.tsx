import { cn } from "@/lib/utils";

export function agentAvatarUrl(agentId: string, version: number | null | undefined): string | null {
  return version ? `/api/agents/${agentId}/avatar?v=${version}` : null;
}

/** An agent's portrait, or its initial when it has none. Decorative: the name is always nearby. */
export function AgentAvatar(props: { name: string; src: string | null; className?: string }) {
  const shape = cn("h-8 w-8 shrink-0 rounded-full border border-ink/10", props.className);
  if (props.src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- served by our own API at its original size
      <img src={props.src} alt="" className={cn(shape, "bg-well object-cover object-top")} />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        shape,
        "inline-flex items-center justify-center bg-ink/10 text-xs font-semibold text-ink/70",
      )}
    >
      {(Array.from(props.name.trim())[0] ?? "?").toUpperCase()}
    </span>
  );
}
