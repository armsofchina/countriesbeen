import { useSyncExternalStore } from 'react';

export interface Toast {
  id: number;
  message: string;
  action?: { label: string; run: () => void };
  ttl: number;
}

let toasts: Toast[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function showToast(message: string, action?: Toast['action'], ttl = 5000): number {
  const id = ++seq;
  toasts = [...toasts.filter((t) => !(action && t.action)), { id, message, action, ttl }].slice(-3);
  emit();
  window.setTimeout(() => dismissToast(id), ttl);
  return id;
}

export function dismissToast(id: number) {
  const before = toasts.length;
  toasts = toasts.filter((t) => t.id !== id);
  if (toasts.length !== before) emit();
}

export function useToasts(): Toast[] {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => toasts, () => toasts);
}
