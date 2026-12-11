import { nextTick, onBeforeUnmount, onMounted, type Ref } from "vue";

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

interface DialogEntry {
  container: Ref<HTMLElement | null>;
  onClose: () => void;
}

const dialogStack: DialogEntry[] = [];
let savedOverflow = "";
let savedPaddingRight = "";

function lockScroll(): void {
  savedOverflow = document.body.style.overflow;
  savedPaddingRight = document.body.style.paddingRight;
  const gap = window.innerWidth - document.documentElement.clientWidth;
  document.body.style.overflow = "hidden";
  if (gap > 0) document.body.style.paddingRight = `${gap}px`;
}

function unlockScroll(): void {
  document.body.style.overflow = savedOverflow;
  document.body.style.paddingRight = savedPaddingRight;
}

function focusable(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (element) => element.offsetParent !== null || element === document.activeElement,
  );
}

function onGlobalKeydown(event: KeyboardEvent): void {
  const top = dialogStack[dialogStack.length - 1];
  if (!top) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    top.onClose();
    return;
  }
  if (event.key !== "Tab") return;
  const container = top.container.value;
  if (!container) return;
  const items = focusable(container);
  if (items.length === 0) {
    event.preventDefault();
    container.focus();
    return;
  }
  const first = items[0]!;
  const last = items[items.length - 1]!;
  const active = document.activeElement as HTMLElement | null;
  if (event.shiftKey && (active === first || !container.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !container.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * Trap focus inside a teleported dialog, lock background scrolling, and
 * restore focus to the trigger on close. Nested dialogs share one stack so
 * Escape only closes the topmost one.
 */
export function useDialog(
  container: Ref<HTMLElement | null>,
  onClose: () => void,
  options: { initialFocus?: Ref<HTMLElement | null> } = {},
): void {
  let previous: HTMLElement | null = null;
  const entry: DialogEntry = { container, onClose };

  onMounted(() => {
    previous = document.activeElement as HTMLElement | null;
    dialogStack.push(entry);
    if (dialogStack.length === 1) {
      lockScroll();
      window.addEventListener("keydown", onGlobalKeydown, true);
    }
    void nextTick(() => {
      if (dialogStack[dialogStack.length - 1] !== entry) return;
      const target =
        options.initialFocus?.value ||
        (container.value ? focusable(container.value)[0] : null) ||
        container.value;
      target?.focus();
    });
  });

  onBeforeUnmount(() => {
    const index = dialogStack.indexOf(entry);
    if (index >= 0) dialogStack.splice(index, 1);
    if (dialogStack.length === 0) {
      window.removeEventListener("keydown", onGlobalKeydown, true);
      unlockScroll();
    }
    if (previous && typeof previous.focus === "function") previous.focus();
  });
}
