import React, { useRef, useState } from "react";

interface ResizeHandleProps {
  orientation: "vertical" | "horizontal";
  onDragDelta: (deltaPx: number) => void;
  onDragEnd?: () => void;
  onDoubleClick?: () => void;
  title?: string;
}

/**
 * High-precision pointer-captured split-pane resize handle.
 * Renders a crisp 1px structural hairline with a 7px invisible grab zone
 * that highlights in warm gold on hover/drag and supports double-click reset.
 */
export const ResizeHandle: React.FC<ResizeHandleProps> = ({
  orientation,
  onDragDelta,
  onDragEnd,
  onDoubleClick,
  title,
}) => {
  const [dragging, setDragging] = useState(false);
  const lastPosRef = useRef<number>(0);
  const isVertical = orientation === "vertical";

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    lastPosRef.current = isVertical ? e.clientX : e.clientY;
    setDragging(true);
    document.body.style.cursor = isVertical ? "col-resize" : "row-resize";
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const current = isVertical ? e.clientX : e.clientY;
    const delta = current - lastPosRef.current;
    if (delta !== 0) {
      lastPosRef.current = current;
      onDragDelta(delta);
    }
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(false);
    document.body.style.cursor = "";
    onDragEnd?.();
  };

  return (
    <div
      role="separator"
      aria-orientation={orientation}
      title={title ?? (isVertical ? "拖拽调整宽度 · 双击还原" : "拖拽调整高度 · 双击还原")}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onDoubleClick={onDoubleClick}
      className={`group relative shrink-0 select-none touch-none z-20 ${
        isVertical
          ? "w-px cursor-col-resize bg-[var(--border-hairline)]"
          : "h-px cursor-row-resize bg-[var(--border-hairline)]"
      }`}
    >
      {/* Generous invisible hit area for effortless grabbing */}
      <div
        className={`absolute ${
          isVertical ? "-inset-x-1.5 inset-y-0" : "inset-x-0 -inset-y-1.5"
        }`}
      />

      {/* Active / Hover Warm-Gold Highlight Rail */}
      <div
        className={`pointer-events-none absolute transition-colors ${
          isVertical ? "-inset-x-[1px] inset-y-0" : "inset-x-0 -inset-y-[1px]"
        } ${
          dragging
            ? "bg-[var(--color-gold)]"
            : "bg-transparent group-hover:bg-[var(--color-gold)]/75"
        }`}
      />

      {/* Subtle Centered Pill Grip Indicator */}
      <div
        className={`pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full transition-opacity ${
          isVertical ? "w-1 h-7" : "h-1 w-7"
        } ${
          dragging
            ? "bg-[var(--color-gold)] opacity-100"
            : "bg-[var(--color-gold)]/85 opacity-0 group-hover:opacity-100"
        }`}
      />
    </div>
  );
};
