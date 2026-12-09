export type ToastKind = 'success' | 'error' | 'info' | 'warning';

export interface ToastItem {
  id: number;
  kind: ToastKind;
  title: string;
  message?: string;
  duration: number;
}

type Listener = () => void;

let items: ToastItem[] = [];
let counter = 0;
const listeners = new Set<Listener>();
const timers = new Map<number, number>();

function emit(): void {
  for (const listener of listeners) listener();
}

function show(kind: ToastKind, title: string, message?: string, duration = 4_500): number {
  counter += 1;
  const id = counter;
  items = [...items, { id, kind, title, message, duration }];
  emit();
  if (duration > 0) {
    const timer = window.setTimeout(() => dismiss(id), duration);
    timers.set(id, timer);
  }
  return id;
}

export function dismiss(id: number): void {
  const timer = timers.get(id);
  if (timer) window.clearTimeout(timer);
  timers.delete(id);
  items = items.filter((item) => item.id !== id);
  emit();
}

export const toast = {
  success: (title: string, message?: string) => show('success', title, message),
  error: (title: string, message?: string) => show('error', title, message, 7_000),
  info: (title: string, message?: string) => show('info', title, message),
  warning: (title: string, message?: string) => show('warning', title, message, 6_000),
};

export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getToasts(): ToastItem[] {
  return items;
}
