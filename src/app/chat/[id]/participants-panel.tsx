"use client";

import * as React from "react";
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

export type Participant = {
  agentId: string;
  agent: {
    id: string;
    name: string;
    characterDescription: string;
    selectedModel: string | null;
    endpoint: {
      id: string;
      name: string;
      providerType: string;
    };
  };
};

export type ParticipantLists = {
  active: Participant[];
  available: Participant[];
};

export function ParticipantsPanel(props: {
  data: ParticipantLists;
  saving: boolean;
  onChange: (next: ParticipantLists) => void;
  onSave: (next: ParticipantLists) => Promise<void>;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const [activeDragId, setActiveDragId] = React.useState<string | null>(null);

  const activeIds = props.data.active.map((p) => p.agentId);
  const availableIds = props.data.available.map((p) => p.agentId);

  const allById = React.useMemo(() => {
    const map = new Map<string, Participant>();
    for (const p of props.data.active) map.set(p.agentId, p);
    for (const p of props.data.available) map.set(p.agentId, p);
    return map;
  }, [props.data.active, props.data.available]);

  const dragged = activeDragId ? allById.get(activeDragId) : undefined;

  function findContainer(id: string): "active" | "available" | null {
    if (activeIds.includes(id)) return "active";
    if (availableIds.includes(id)) return "available";
    return null;
  }

  async function commit(next: ParticipantLists) {
    props.onChange(next);
    await props.onSave(next);
  }

  return (
    <div className="space-y-4">
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={(event) => setActiveDragId(String(event.active.id))}
        onDragCancel={() => setActiveDragId(null)}
        onDragEnd={async (event: DragEndEvent) => {
          setActiveDragId(null);
          const activeId = String(event.active.id);
          const overId = event.over ? String(event.over.id) : null;
          if (!overId) return;

          const from = findContainer(activeId);
          const to = findContainer(overId) ?? (overId === "active" ? "active" : overId === "available" ? "available" : null);
          if (!from || !to) return;

          const next = structuredClone(props.data) as ParticipantLists;

          if (from === to) {
            const list = from === "active" ? next.active : next.available;
            const oldIndex = list.findIndex((p) => p.agentId === activeId);
            const newIndex = list.findIndex((p) => p.agentId === overId);
            if (oldIndex < 0 || newIndex < 0) return;
            const moved = arrayMove(list, oldIndex, newIndex);
            if (from === "active") next.active = moved;
            else next.available = moved;
            await commit(next);
            return;
          }

          // Cross-list move.
          const fromList = from === "active" ? next.active : next.available;
          const toList = to === "active" ? next.active : next.available;
          const fromIndex = fromList.findIndex((p) => p.agentId === activeId);
          if (fromIndex < 0) return;
          const [item] = fromList.splice(fromIndex, 1);

          // Insert before the hovered item in the target list (or append).
          const toIndex = toList.findIndex((p) => p.agentId === overId);
          if (toIndex >= 0) toList.splice(toIndex, 0, item);
          else toList.push(item);

          await commit(next);
        }}
      >
        <ParticipantsCard
          title="Active participants"
          subtitle="These AIs will speak this turn, in this order."
          containerId="active"
          ids={activeIds}
          items={props.data.active}
          emptyHint="Drag AIs here to include them."
          saving={props.saving}
          onClear={props.data.active.length ? async () => await commit({ active: [], available: [...props.data.available, ...props.data.active] }) : undefined}
        />

        <ParticipantsCard
          title="Available participants"
          subtitle="Drag into Active to include them."
          containerId="available"
          ids={availableIds}
          items={props.data.available}
          emptyHint="No available participants."
          saving={props.saving}
        />

        <DragOverlay>
          {dragged ? <ParticipantRow participant={dragged} dragging /> : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}

function ParticipantsCard(props: {
  title: string;
  subtitle: string;
  containerId: "active" | "available";
  ids: string[];
  items: Participant[];
  emptyHint: string;
  saving: boolean;
  onClear?: () => void | Promise<void>;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">{props.title}</h2>
          <p className="mt-1 text-xs text-white/60">{props.subtitle}</p>
        </div>
        {props.onClear ? (
          <Button variant="ghost" size="sm" disabled={props.saving} onClick={props.onClear}>
            Clear
          </Button>
        ) : null}
      </div>

      <div className="mt-3">
        <SortableContext items={[props.containerId, ...props.ids]}>
          <DroppableContainer id={props.containerId}>
            {props.items.length ? (
              <div className="space-y-2">
                {props.items.map((p) => (
                  <SortableParticipant key={p.agentId} participant={p} />
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-white/10 bg-black/20 p-3 text-xs text-white/50">
                {props.emptyHint}
              </div>
            )}
          </DroppableContainer>
        </SortableContext>
      </div>
    </div>
  );
}

function DroppableContainer(props: { id: string; children: React.ReactNode }) {
  // dnd-kit requires droppable containers to exist in the SortableContext item list.
  const { setNodeRef, isOver } = useSortable({ id: props.id, disabled: true });
  return (
    <div
      ref={setNodeRef}
      className={cn("rounded-lg p-1", isOver && "bg-white/5")}
    >
      {props.children}
    </div>
  );
}

function SortableParticipant(props: { participant: Participant }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: props.participant.agentId });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(isDragging && "opacity-50")}
      {...attributes}
      {...listeners}
    >
      <ParticipantRow participant={props.participant} />
    </div>
  );
}

function ParticipantRow(props: { participant: Participant; dragging?: boolean }) {
  const agent = props.participant.agent;
  const title = agent.name?.trim() || "AI";
  const meta = [
    agent.selectedModel ? `Model: ${agent.selectedModel}` : null,
    agent.endpoint?.name ? `Endpoint: ${agent.endpoint.name}` : null,
    agent.endpoint?.providerType ? String(agent.endpoint.providerType) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const desc = agent.characterDescription?.trim();

  return (
    <div
      className={cn(
        "rounded-lg border border-white/10 bg-black/20 p-3",
        props.dragging && "border-white/20 bg-black/30",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-white/90">
            {title}
          </div>
          <div className="mt-0.5 truncate text-xs text-white/60">{meta}</div>
        </div>
      </div>
      {desc ? (
        <div className="mt-2 line-clamp-3 text-xs text-white/70">{desc}</div>
      ) : null}
    </div>
  );
}


