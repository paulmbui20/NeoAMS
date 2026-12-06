<!--
  src/lib/components/ui/Modal.svelte
  A focused modal dialog that traps focus and closes on Escape or backdrop click.
  Supports optional step indicator for multi-step forms.

  Accessibility: each dialog gets a unique title id, focus moves into the
  dialog when it opens, Tab/Shift+Tab stay inside it, Escape only closes the
  top-most dialog, and focus returns to the element that opened it.
-->
<script module lang="ts">
  let titleIdCounter = 0;
  const openModals: symbol[] = [];

  function nextTitleId() {
    titleIdCounter += 1;
    return `modal-title-${titleIdCounter}`;
  }

  function registerModal(key: symbol) {
    openModals.push(key);
  }

  function unregisterModal(key: symbol) {
    const index = openModals.indexOf(key);
    if (index !== -1) openModals.splice(index, 1);
  }

  function isTopModal(key: symbol) {
    return openModals[openModals.length - 1] === key;
  }
</script>

<script lang="ts">
  import { onMount, onDestroy, tick } from "svelte";
  import { X } from "lucide-svelte";
  import type { Snippet } from "svelte";

  type Props = {
    title: string;
    open: boolean;
    onclose: () => void;
    /** Total number of steps (omit for single-step modals). */
    totalSteps?: number;
    /** Current step, 1-based. */
    currentStep?: number;
    children: Snippet;
    /** Optional footer rendered inside the modal. */
    footer?: Snippet;
    /** Width class — defaults to max-w-xl. */
    width?: string;
  };

  let {
    title,
    open,
    onclose,
    totalSteps,
    currentStep = 1,
    children,
    footer,
    width = "max-w-xl",
  }: Props = $props();

  const modalKey = Symbol("modal");
  const titleId = nextTitleId();

  const focusableSelector = [
    "a[href]",
    "button:not([disabled])",
    "input:not([disabled]):not([type='hidden'])",
    "select:not([disabled])",
    "textarea:not([disabled])",
    "[tabindex]:not([tabindex='-1'])",
  ].join(",");

  let panel = $state<HTMLDivElement | null>(null);
  let previouslyFocused: HTMLElement | null = null;

  function focusableElements(): HTMLElement[] {
    if (!panel) return [];
    return Array.from(
      panel.querySelectorAll<HTMLElement>(focusableSelector),
    ).filter(
      (element) =>
        element.getAttribute("aria-hidden") !== "true" &&
        element.tabIndex !== -1 &&
        (element.offsetWidth > 0 ||
          element.offsetHeight > 0 ||
          element === document.activeElement),
    );
  }

  function focusFirst() {
    if (!panel) return;
    const autofocus = panel.querySelector<HTMLElement>(
      "[data-autofocus], [autofocus]",
    );
    const target =
      autofocus && !autofocus.hasAttribute("disabled")
        ? autofocus
        : (focusableElements()[0] ?? panel);
    target.focus();
  }

  function handleEscape(e: KeyboardEvent) {
    if (!open || !isTopModal(modalKey)) return;
    if (e.key === "Escape") {
      e.preventDefault();
      onclose();
    }
  }

  function handlePanelKeydown(e: KeyboardEvent) {
    if (e.key !== "Tab") return;
    const focusables = focusableElements();
    if (focusables.length === 0) {
      e.preventDefault();
      panel?.focus();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (e.shiftKey) {
      if (active === first || active === panel) {
        e.preventDefault();
        last.focus();
      }
    } else if (active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  $effect(() => {
    if (!open) return;
    previouslyFocused = document.activeElement as HTMLElement | null;
    registerModal(modalKey);
    void tick().then(() => {
      if (open) focusFirst();
    });
    return () => {
      unregisterModal(modalKey);
      const target = previouslyFocused;
      previouslyFocused = null;
      if (target && document.contains(target)) {
        target.focus();
      }
    };
  });

  onMount(() => {
    document.addEventListener("keydown", handleEscape);
  });

  onDestroy(() => {
    if (typeof document !== "undefined") {
      document.removeEventListener("keydown", handleEscape);
    }
  });
</script>

{#if open}
  <!-- Backdrop -->
  <div
    class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink-950/60 backdrop-blur-sm animate-fade-in"
    role="presentation"
    onclick={onclose}
  >
    <!-- Modal panel -->
    <div
      bind:this={panel}
      class="relative w-full {width} max-h-[90dvh] flex flex-col bg-surface rounded-xl shadow-lg border border-line overflow-hidden animate-slide-up"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabindex="-1"
      onclick={(e) => e.stopPropagation()}
      onkeydown={handlePanelKeydown}
    >
      <!-- Header -->
      <div
        class="flex items-center justify-between gap-3 px-5 py-4 border-b border-line shrink-0"
      >
        <div class="min-w-0">
          <h2 id={titleId} class="text-base font-semibold text-ink truncate">
            {title}
          </h2>
          {#if totalSteps && totalSteps > 1}
            <p class="mt-0.5 text-xs text-ink-muted">
              Step {currentStep} of {totalSteps}
            </p>
          {/if}
        </div>
        <button
          type="button"
          class="shrink-0 rounded-md p-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink transition-colors cursor-pointer"
          onclick={onclose}
          aria-label="Close"
        >
          <X class="size-4" />
        </button>
      </div>

      <!-- Step indicator bar -->
      {#if totalSteps && totalSteps > 1}
        <div class="flex gap-1.5 px-5 pt-3 shrink-0">
          {#each Array(totalSteps) as _, i}
            <div
              class="h-1 flex-1 rounded-full transition-colors {i + 1 <=
              currentStep
                ? 'bg-ink'
                : 'bg-line'}"
            ></div>
          {/each}
        </div>
      {/if}

      <!-- Body -->
      <div class="flex-1 overflow-y-auto px-5 py-4">
        {@render children()}
      </div>

      <!-- Footer -->
      {#if footer}
        <div class="shrink-0 border-t border-line px-5 py-3.5 bg-surface-muted">
          {@render footer()}
        </div>
      {/if}
    </div>
  </div>
{/if}
