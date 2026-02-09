"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";

export function NewConversationButton() {
  const router = useRouter();
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  return (
    <div className="flex items-center gap-3">
      <Button
        variant="default"
        disabled={loading}
        onClick={async () => {
          setLoading(true);
          setError(null);
          try {
            const res = await fetch("/api/conversations", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({}),
            });
            if (!res.ok) {
              const text = await res.text().catch(() => "");
              throw new Error(text || `Failed (${res.status})`);
            }
            const json = (await res.json()) as { conversation: { id: string } };
            router.push(`/chat/${json.conversation.id}`);
          } catch (e) {
            setError(e instanceof Error ? e.message : "Failed to create");
          } finally {
            setLoading(false);
          }
        }}
      >
        {loading ? "Creating…" : "New conversation"}
      </Button>
      <Button variant="secondary" disabled={loading} onClick={() => router.push("/chats")}>
        History
      </Button>
      {error ? <span className="text-xs text-red-200">{error}</span> : null}
    </div>
  );
}


