"use client";

import * as React from "react";
import {
  type CollisionDetection,
  DndContext,
  DragEndEvent,
  DragOverlay,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

import { AgentAvatar, agentAvatarUrl } from "@/components/agent-avatar";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

export type Participant = {
  agentId: string;
  agent: {
    id: string;
    name: string;
    characterDescription: string;
    avatarVersion?: number | null;
    selectedModel: string | null;
    contextWindowTokens: number | null;
    temperature: number | null;
    maxResponseTokens: number | null;
    voice: string | null;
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

export type AvailableParticipantsPageInfo = {
  offset: number;
  limit: number;
  total: number;
  hasMore: boolean;
};

export function ParticipantsPanel(props: {
  data: ParticipantLists;
  saving: boolean;
  onChange: (next: ParticipantLists) => void;
  onSave: (next: ParticipantLists) => Promise<void>;
  availablePage?: AvailableParticipantsPageInfo | null;
  onAvailablePageChange?: (nextOffset: number) => void;
  collapseAvailableByDefault?: boolean;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const [activeDragId, setActiveDragId] = React.useState<string | null>(null);
  const [expandedByAgentId, setExpandedByAgentId] = React
    .useState<Record<string, boolean>>({});

  const [availableCollapsed, setAvailableCollapsed] = React.useState(
    Boolean(props.collapseAvailableByDefault),
  );
  const [availableCollapseTouched, setAvailableCollapseTouched] = React.useState(false);

  React.useEffect(() => {
    if (!props.collapseAvailableByDefault) return;
    if (availableCollapseTouched) return;
    setAvailableCollapsed(true);
  }, [props.collapseAvailableByDefault, availableCollapseTouched]);

  const toggleAvailableCollapsed = React.useCallback(() => {
    setAvailableCollapseTouched(true);
    setAvailableCollapsed((v) => !v);
  }, []);

  const activeIds = props.data.active.map((p) => p.agentId);
  const availableIds = props.data.available.map((p) => p.agentId);

  const allById = React.useMemo(() => {
    const map = new Map<string, Participant>();
    for (const p of props.data.active) map.set(p.agentId, p);
    for (const p of props.data.available) map.set(p.agentId, p);
    return map;
  }, [props.data.active, props.data.available]);

  const dragged = activeDragId ? allById.get(activeDragId) : undefined;
  const draggedExpanded = dragged ? Boolean(expandedByAgentId[dragged.agentId]) : false;

  const toggleExpanded = React.useCallback((agentId: string) => {
    setExpandedByAgentId((prev) => ({ ...prev, [agentId]: !prev[agentId] }));
  }, []);

  const collisionDetection: CollisionDetection = React.useCallback((args) => {
    // Prefer item collisions (agent ids) over the large container droppables.
    const pointerCollisions = pointerWithin(args);
    const itemPointer = pointerCollisions.filter(
      (c) => c.id !== "active" && c.id !== "available",
    );
    if (itemPointer.length > 0) return itemPointer;
    if (pointerCollisions.length > 0) return pointerCollisions;
    return closestCenter(args);
  }, []);

  function findContainer(id: string): "active" | "available" | null {
    if (activeIds.includes(id)) return "active";
    if (availableIds.includes(id)) return "available";
    return null;
  }

  async function commit(next: ParticipantLists) {
    props.onChange(next);
    await props.onSave(next);
  }

  const availablePage = props.availablePage ?? null;
  const availableShowing = props.data.available.length;
  const availableStart =
    availablePage && availablePage.total > 0 ? availablePage.offset + 1 : 0;
  const availableEnd = availablePage
    ? Math.min(availablePage.offset + availableShowing, availablePage.total)
    : availableShowing;
  const canPrev = Boolean(availablePage && availablePage.offset > 0);
  const canNext = Boolean(
    availablePage && availablePage.offset + availableShowing < availablePage.total,
  );

  const availableHeaderActions = availablePage ? (
    <div className="flex items-center gap-2">
      <span className="text-[11px] tabular-nums text-ink-faint">
        {availablePage.total === 0 ? "0" : `${availableStart}-${availableEnd}`} of{" "}
        {availablePage.total}
      </span>
      <Button
        variant="ghost"
        size="sm"
        disabled={props.saving || !canPrev}
        onClick={() => {
          if (!availablePage) return;
          props.onAvailablePageChange?.(
            Math.max(0, availablePage.offset - availablePage.limit),
          );
        }}
      >
        Prev
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={props.saving || !canNext}
        onClick={() => {
          if (!availablePage) return;
          props.onAvailablePageChange?.(availablePage.offset + availablePage.limit);
        }}
      >
        Next
      </Button>
    </div>
  ) : null;

  return (
    <div className="space-y-4">
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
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
            // Available is paginated, so reordering it doesn't make much sense (and can't be
            // persisted safely without the full list). Disable same-list reordering there.
            if (from === "available") return;
            const list = from === "active" ? next.active : next.available;
            const oldIndex = list.findIndex((p) => p.agentId === activeId);
            const newIndex = list.findIndex((p) => p.agentId === overId);
            if (oldIndex < 0) return;
            if (newIndex < 0) {
              // If the "over" target is the container (whitespace), treat it as "move to end".
              const moved = arrayMove(list, oldIndex, list.length - 1);
              if (from === "active") next.active = moved;
              else next.available = moved;
              await commit(next);
              return;
            }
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
          expandedByAgentId={expandedByAgentId}
          onToggleExpanded={toggleExpanded}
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
          expandedByAgentId={expandedByAgentId}
          onToggleExpanded={toggleExpanded}
          emptyHint="No available participants."
          saving={props.saving}
          collapsible
          collapsed={availableCollapsed}
          onCollapsedChange={toggleAvailableCollapsed}
          headerActions={availableHeaderActions}
        />

        <DragOverlay>
          {dragged ? (
            <ParticipantRow
              participant={dragged}
              dragging
              expanded={draggedExpanded}
            />
          ) : null}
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
  expandedByAgentId: Record<string, boolean>;
  onToggleExpanded: (agentId: string) => void;
  emptyHint: string;
  saving: boolean;
  onClear?: () => void | Promise<void>;
  headerActions?: React.ReactNode;
  collapsible?: boolean;
  collapsed?: boolean;
  onCollapsedChange?: () => void;
}) {
  const collapsed = Boolean(props.collapsible && props.collapsed);

  return (
    <div className="rounded-xl border border-ink/10 bg-ink/5 p-4">
      <div className="flex items-start justify-between gap-3">
        {props.collapsible ? (
          <button
            type="button"
            className="min-w-0 flex-1 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/40"
            aria-label={collapsed ? `Expand ${props.title}` : `Collapse ${props.title}`}
            aria-expanded={!collapsed}
            onClick={props.onCollapsedChange}
          >
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold">{props.title}</h2>
              <span className="text-xs text-ink/60">{collapsed ? "▸" : "▾"}</span>
            </div>
            <p className="mt-1 text-xs text-ink/60">{props.subtitle}</p>
          </button>
        ) : (
          <div>
            <h2 className="text-sm font-semibold">{props.title}</h2>
            <p className="mt-1 text-xs text-ink/60">{props.subtitle}</p>
          </div>
        )}
        <div className="flex items-center gap-2">
          {props.headerActions}
          {props.onClear ? (
            <Button variant="ghost" size="sm" disabled={props.saving} onClick={props.onClear}>
              Clear
            </Button>
          ) : null}
        </div>
      </div>

      {collapsed ? null : (
        <div className="mt-3">
          <SortableContext items={props.ids} strategy={verticalListSortingStrategy}>
            <DroppableContainer id={props.containerId}>
              {props.items.length ? (
                <div className="space-y-2">
                  {props.items.map((p) => (
                    <SortableParticipant
                      key={p.agentId}
                      participant={p}
                      expanded={Boolean(props.expandedByAgentId[p.agentId])}
                      onToggleExpanded={() => props.onToggleExpanded(p.agentId)}
                    />
                  ))}
                </div>
              ) : (
                <div className="rounded-lg border border-ink/10 bg-well p-3 text-xs text-ink-faint">
                  {props.emptyHint}
                </div>
              )}
            </DroppableContainer>
          </SortableContext>
        </div>
      )}
    </div>
  );
}

function DroppableContainer(props: { id: string; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: props.id });
  return (
    <div
      ref={setNodeRef}
      className={cn("rounded-lg p-1", isOver && "bg-ink/5")}
    >
      {props.children}
    </div>
  );
}

function SortableParticipant(props: {
  participant: Participant;
  expanded: boolean;
  onToggleExpanded: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: props.participant.agentId });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(isDragging && "opacity-50")}
    >
      <ParticipantRow
        participant={props.participant}
        expanded={props.expanded}
        onToggleExpanded={props.onToggleExpanded}
        dragHandle={{
          setActivatorNodeRef: setActivatorNodeRef as unknown as (
            node: HTMLButtonElement | null,
          ) => void,
          attributes: attributes as unknown as React.HTMLAttributes<HTMLButtonElement>,
          listeners: (listeners ?? {}) as unknown as Record<string, unknown>,
        }}
      />
    </div>
  );
}

type DragHandle = {
  setActivatorNodeRef: (node: HTMLButtonElement | null) => void;
  attributes: React.HTMLAttributes<HTMLButtonElement>;
  listeners: Record<string, unknown>;
};

function ParticipantRow(props: {
  participant: Participant;
  dragging?: boolean;
  expanded?: boolean;
  onToggleExpanded?: () => void;
  dragHandle?: DragHandle;
}) {
  const agent = props.participant.agent;
  const title = agent.name?.trim() || "AI";
  const desc = agent.characterDescription?.trim();
  const expanded = Boolean(props.expanded);

  const meta = [
    agent.selectedModel ? `Model: ${agent.selectedModel}` : "Model: (none)",
    agent.endpoint?.name
      ? `Endpoint: ${agent.endpoint.name} (${String(agent.endpoint.providerType)})`
      : null,
    typeof agent.contextWindowTokens === "number"
      ? `Context: ${agent.contextWindowTokens}`
      : "Context: (default)",
    typeof agent.maxResponseTokens === "number"
      ? `Response limit: ${agent.maxResponseTokens}`
      : "Response limit: (default)",
    typeof agent.temperature === "number"
      ? `Temperature: ${agent.temperature.toFixed(2)}`
      : "Temperature: (default)",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div
      className={cn(
        "rounded-lg border border-ink/10 bg-well px-3 py-2",
        props.dragging && "border-ink/20 bg-well-strong",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {props.dragHandle ? (
            <button
              type="button"
              ref={props.dragHandle.setActivatorNodeRef}
              className={cn(
                "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-fainter hover:bg-ink/10 hover:text-ink/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/40",
                props.dragging && "opacity-60",
              )}
              aria-label="Drag participant"
              {...props.dragHandle.attributes}
              {...props.dragHandle.listeners}
              onClick={(e) => e.preventDefault()}
            >
              <span className="text-sm leading-none">⋮⋮</span>
            </button>
          ) : null}

          <AgentAvatar name={title} src={agentAvatarUrl(agent.id, agent.avatarVersion)} />
          <div className="truncate text-sm font-semibold text-ink/90">
            {title}
          </div>
        </div>

        {props.onToggleExpanded ? (
          <button
            type="button"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-faint hover:bg-ink/10 hover:text-ink/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/40"
            aria-label={expanded ? "Collapse details" : "Expand details"}
            aria-expanded={expanded}
            onClick={props.onToggleExpanded}
          >
            <span className="text-sm leading-none">{expanded ? "▾" : "▸"}</span>
          </button>
        ) : null}
      </div>

      {!expanded && desc ? (
        <div className="mt-1 line-clamp-2 text-xs text-ink/60">{desc}</div>
      ) : null}

      {expanded ? (
        <div className="mt-2 space-y-2">
          {meta ? <div className="text-xs text-ink/60">{meta}</div> : null}
          {desc ? (
            <div className="line-clamp-4 text-xs text-ink/70">{desc}</div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}


