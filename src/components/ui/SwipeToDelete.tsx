import { useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { Trash2 } from 'lucide-react';
import { cn } from '../../lib/cn';

const ACTION_WIDTH = 92;
const SNAP_THRESHOLD = 46;

export function SwipeToDelete({
  open,
  onOpenChange,
  onDelete,
  deleteLabel = 'Eliminar',
  className,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete: () => void;
  deleteLabel?: string;
  className?: string;
  children: ReactNode;
}) {
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  const startRef = useRef<{
    id: number;
    x: number;
    y: number;
    base: number;
    axis: 'x' | 'y' | null;
  } | null>(null);

  const offset = dragOffset !== null ? dragOffset : open ? ACTION_WIDTH : 0;

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    startRef.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      base: open ? ACTION_WIDTH : 0,
      axis: null,
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = startRef.current;
    if (!start || start.id !== event.pointerId) return;

    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;

    if (start.axis === null) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dy) >= Math.abs(dx)) {
        start.axis = 'y';
        startRef.current = null;
        return;
      }
      if (start.base === 0 && dx <= 0) {
        start.axis = 'y';
        startRef.current = null;
        return;
      }
      start.axis = 'x';
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        /* noop */
      }
    }

    if (start.axis !== 'x') return;

    const raw = start.base + dx;
    const clamped =
      raw <= 0
        ? 0
        : raw <= ACTION_WIDTH
          ? raw
          : ACTION_WIDTH + (raw - ACTION_WIDTH) * 0.25;
    setDragOffset(Math.min(ACTION_WIDTH + 24, clamped));
  };

  const finishDrag = (event: PointerEvent<HTMLDivElement>) => {
    const start = startRef.current;
    if (!start || start.id !== event.pointerId) return;
    startRef.current = null;

    if (start.axis === 'x') {
      const current = dragOffset ?? (open ? ACTION_WIDTH : 0);
      const shouldOpen = current >= SNAP_THRESHOLD;
      setDragOffset(null);
      onOpenChange(shouldOpen);
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        /* noop */
      }
    } else {
      setDragOffset(null);
    }
  };

  return (
    <div className={cn('relative overflow-hidden', className)}>
      {/* Fondo rojo integrado con basurero revelado al deslizar hacia la derecha */}
      <div
        className={cn(
          'absolute inset-y-0 left-0 flex w-[92px] items-stretch transition-opacity duration-150',
          offset > 2 ? 'opacity-100' : 'pointer-events-none opacity-0',
        )}
      >
        <button
          type="button"
          onClick={() => {
            onOpenChange(false);
            onDelete();
          }}
          aria-label={deleteLabel}
          className="flex w-full flex-col items-center justify-center gap-1 bg-rose-600 px-2 text-white transition active:bg-rose-700 hover:bg-rose-700"
        >
          <Trash2 className="h-4.5 w-4.5" />
          <span className="text-[11px] font-bold leading-none">{deleteLabel}</span>
        </button>
      </div>

      {/* Contenido deslizable */}
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onClickCapture={(event) => {
          if (open) {
            event.preventDefault();
            event.stopPropagation();
            onOpenChange(false);
          }
        }}
        style={{
          transform: `translate3d(${offset}px, 0, 0)`,
        }}
        className={cn(
          'relative touch-pan-y select-none bg-surface',
          dragOffset === null ? 'transition-transform duration-200 ease-out' : 'transition-none',
        )}
      >
        {children}
      </div>
    </div>
  );
}
