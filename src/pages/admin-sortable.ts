import { useCallback, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";

export type DropPosition = "before" | "after";

type DragSession = {
  pointerId: number;
  sourceId: string;
  handle: HTMLElement;
};

export type SortableDragState = {
  sourceId: string;
  targetId?: string;
  position?: DropPosition;
};

export function sortableStateClass(
  drag: SortableDragState | undefined,
  id: string,
) {
  if (drag?.sourceId === id) return "dragging";
  if (drag?.targetId === id)
    return drag.position === "before" ? "drop-before" : "drop-after";
  return "";
}

// Reorder one item relative to another. Returns the original array for a
// missing target or a no-op move so callers can skip needless updates.
export function moveItem<T>(
  items: T[],
  sourceIndex: number,
  targetIndex: number,
  position: DropPosition,
) {
  if (
    sourceIndex < 0 ||
    targetIndex < 0 ||
    sourceIndex >= items.length ||
    targetIndex >= items.length ||
    sourceIndex === targetIndex
  )
    return items;
  const next = items.slice();
  const [moved] = next.splice(sourceIndex, 1);
  const targetAfterRemoval = targetIndex - (sourceIndex < targetIndex ? 1 : 0);
  next.splice(targetAfterRemoval + (position === "after" ? 1 : 0), 0, moved);
  return next;
}

// Reorder one item relative to another, resolving both by string id so lists
// with filtered views still update their full stored order.
export function reorderItems<T>(
  items: T[],
  getId: (item: T) => string,
  sourceId: string,
  targetId: string,
  position: DropPosition,
) {
  const sourceIndex = items.findIndex((item) => getId(item) === sourceId);
  const targetIndex = items.findIndex((item) => getId(item) === targetId);
  return moveItem(items, sourceIndex, targetIndex, position);
}

export function useSortableList({
  listRef,
  ids,
  onReorder,
  orientation = "vertical",
}: {
  listRef: RefObject<HTMLElement | null>;
  ids: string[];
  onReorder: (
    sourceId: string,
    targetId: string,
    position: DropPosition,
  ) => void;
  orientation?: "vertical" | "horizontal";
}) {
  const sessionRef = useRef<DragSession | undefined>(undefined);
  const [drag, setDrag] = useState<SortableDragState>();

  const targetAt = useCallback(
    (clientX: number, clientY: number, session: DragSession) => {
      const list = listRef.current;
      const order = ids;
      if (!list || !order.includes(session.sourceId)) return undefined;
      const remaining = order.filter((id) => id !== session.sourceId);
      if (!remaining.length) return undefined;
      const rows = new Map<string, HTMLElement>();
      for (const element of list.querySelectorAll<HTMLElement>(
        "[data-sortable-id]",
      )) {
        const id = element.dataset.sortableId;
        if (id !== undefined) rows.set(id, element);
      }
      let targetId: string;
      let position: DropPosition;
      let insertionIndex: number;
      if (orientation === "horizontal") {
        let nearest = remaining[0];
        let nearestDistance = Number.POSITIVE_INFINITY;
        let nearestCenterX = 0;
        for (const id of remaining) {
          const row = rows.get(id);
          if (!row) continue;
          const rect = row.getBoundingClientRect();
          const centerX = rect.left + rect.width / 2;
          const centerY = rect.top + rect.height / 2;
          const distance = (clientX - centerX) ** 2 + (clientY - centerY) ** 2;
          if (distance < nearestDistance) {
            nearestDistance = distance;
            nearest = id;
            nearestCenterX = centerX;
          }
        }
        targetId = nearest;
        position = clientX < nearestCenterX ? "before" : "after";
        insertionIndex =
          remaining.indexOf(targetId) + (position === "after" ? 1 : 0);
      } else {
        let insertion = remaining.length;
        for (const [index, id] of remaining.entries()) {
          const row = rows.get(id);
          if (!row) continue;
          const rect = row.getBoundingClientRect();
          if (clientY < rect.top + rect.height / 2) {
            insertion = index;
            break;
          }
        }
        insertionIndex = insertion;
        if (insertion < remaining.length) {
          targetId = remaining[insertion];
          position = "before";
        } else {
          targetId = remaining[remaining.length - 1];
          position = "after";
        }
      }
      const nextOrder = remaining.slice();
      nextOrder.splice(insertionIndex, 0, session.sourceId);
      if (nextOrder.every((id, index) => id === order[index]))
        return undefined;
      return { targetId, position };
    },
    [ids, listRef, orientation],
  );

  const start = useCallback(
    (event: ReactPointerEvent<HTMLElement>, sourceId: string) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if (!listRef.current) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      sessionRef.current = {
        pointerId: event.pointerId,
        sourceId,
        handle: event.currentTarget,
      };
      setDrag({ sourceId });
    },
    [listRef],
  );

  const update = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = sessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      const target = targetAt(event.clientX, event.clientY, session);
      setDrag((current) => {
        if (!current || current.sourceId !== session.sourceId) return current;
        if (
          current.targetId === target?.targetId &&
          current.position === target?.position
        )
          return current;
        return { sourceId: session.sourceId, ...target };
      });
    },
    [targetAt],
  );

  const finish = useCallback(
    (event: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
      const session = sessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      sessionRef.current = undefined;
      if (session.handle.hasPointerCapture(event.pointerId))
        session.handle.releasePointerCapture(event.pointerId);
      setDrag(undefined);
      if (cancelled) return;
      const target = targetAt(event.clientX, event.clientY, session);
      if (target)
        onReorder(session.sourceId, target.targetId, target.position);
    },
    [onReorder, targetAt],
  );

  const clear = useCallback(() => {
    if (!sessionRef.current) return;
    sessionRef.current = undefined;
    setDrag(undefined);
  }, []);

  return { drag, start, update, finish, clear };
}
