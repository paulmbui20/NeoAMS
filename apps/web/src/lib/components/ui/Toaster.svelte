<!--
  src/lib/components/ui/Toaster.svelte
  Where the notices appear.

  The notices sit above every other layer, wrap their text instead of
  clipping it, and keep a solid surface behind them so they stay legible
  over the content underneath.
-->
<script lang="ts">
  import {
    AlertCircle,
    AlertTriangle,
    CheckCircle2,
    Info,
    X,
  } from "lucide-svelte";
  import { toast, type ToastTone } from "./toast.svelte";

  const tones: Record<
    ToastTone,
    { icon: typeof CheckCircle2; iconClass: string; barClass: string }
  > = {
    success: {
      icon: CheckCircle2,
      iconClass: "bg-success-soft text-success",
      barClass: "border-l-success",
    },
    error: {
      icon: AlertCircle,
      iconClass: "bg-error-soft text-error",
      barClass: "border-l-error",
    },
    warning: {
      icon: AlertTriangle,
      iconClass: "bg-warning-soft text-warning",
      barClass: "border-l-warning",
    },
    info: {
      icon: Info,
      iconClass: "bg-info-soft text-info",
      barClass: "border-l-info",
    },
  };
</script>

<div
  class="pointer-events-none fixed inset-x-0 top-[4.5rem] z-[100] flex max-h-[calc(100dvh-5.5rem)] flex-col items-center gap-2 overflow-y-auto px-3 py-1 sm:inset-x-auto sm:right-4 sm:top-20 sm:items-end sm:px-0"
  role="region"
  aria-label="Notifications"
>
  {#each toast.items as item (item.id)}
    {@const tone = tones[item.tone]}
    {@const Icon = tone.icon}
    <div
      role={item.tone === "error" ? "alert" : "status"}
      class="pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-lg border border-line border-l-[3px] bg-surface p-3.5 shadow-lg animate-slide-up {tone.barClass}"
    >
      <span
        class="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full {tone.iconClass}"
        aria-hidden="true"
      >
        <Icon class="size-4" strokeWidth={2} />
      </span>
      <div class="min-w-0 flex-1">
        <p class="text-sm font-semibold leading-5 text-ink break-words">
          {item.title}
        </p>
        {#if item.description}
          <p class="mt-1 text-xs leading-5 text-ink-muted break-words">
            {item.description}
          </p>
        {/if}
      </div>
      <button
        type="button"
        class="-mr-1 -mt-1 shrink-0 rounded-md p-1 text-ink-faint transition-colors hover:bg-surface-muted hover:text-ink cursor-pointer"
        onclick={() => toast.dismiss(item.id)}
        aria-label="Dismiss notification"
      >
        <X class="size-4" />
      </button>
    </div>
  {/each}
</div>
