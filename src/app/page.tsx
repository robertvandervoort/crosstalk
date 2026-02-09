import Link from "next/link";
import { NewConversationButton } from "./new-conversation-button";

export default function Home() {
  return (
    <div className="space-y-10">
      <section className="space-y-3">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          Crosstalk
          </h1>
        <p className="max-w-2xl text-white/70">
          Connect multiple LLM endpoints and let them take turns responding in a
          shared conversation—with optional user interaction.
        </p>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-white/10 bg-white/5 p-5">
          <h2 className="text-base font-semibold">1) Add endpoints</h2>
          <p className="mt-2 text-sm text-white/70">
            Add OpenAI, Claude/Anthropic, vLLM, LM Studio, Ollama, or any
            OpenAI-compatible server. Test connectivity and pick a model.
          </p>
          <div className="mt-4">
            <Link
              href="/settings"
              className="inline-flex items-center justify-center rounded-md bg-white px-3 py-2 text-sm font-medium text-neutral-950 hover:bg-white/90"
            >
              Open Settings
            </Link>
          </div>
        </div>

        <div className="rounded-xl border border-white/10 bg-white/5 p-5">
          <h2 className="text-base font-semibold">2) Start chatting</h2>
          <p className="mt-2 text-sm text-white/70">
            Create a conversation, send a message, and endpoints will respond in
            order. You’ll also be able to Stop generation or run in Autopilot.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <NewConversationButton />
            <span className="text-sm text-white/50">
              You’ll be taken to the chatroom view.
            </span>
        </div>
        </div>
      </section>
    </div>
  );
}
