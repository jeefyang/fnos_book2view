import { reactive } from "vue";

export interface ToastItem {
  id: number;
  message: string;
  tone: "info" | "success" | "error";
}

const state = reactive<{ items: ToastItem[] }>({ items: [] });
let counter = 0;

export function useToast() {
  function push(message: string, tone: ToastItem["tone"] = "info", duration = 3200): void {
    const id = ++counter;
    state.items.push({ id, message, tone });
    window.setTimeout(() => dismiss(id), duration);
  }

  function dismiss(id: number): void {
    const index = state.items.findIndex((item) => item.id === id);
    if (index >= 0) state.items.splice(index, 1);
  }

  return {
    toasts: state.items,
    push,
    success: (message: string) => push(message, "success"),
    error: (message: string) => push(message, "error", 4800),
    dismiss,
  };
}
