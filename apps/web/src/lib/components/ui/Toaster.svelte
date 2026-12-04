<!--
  src/lib/components/ui/Toaster.svelte
  Where the notices appear.
-->
<script lang="ts">
  import { toast, type ToastTone } from "./toast.svelte";

  const toneText: Record<ToastTone, string> = {
    success: "text-success",
    error: "text-error",
    warning: "text-warning",
    info: "text-info",
  };

  const icons: Record<ToastTone, string> = {
    success: "M5 8.5l2.5 2.5L11 6",
    error: "M8 4.5v4.5M8 11.5v.5",
    warning: "M8 4.5v4.5M8 11.5v.5",
    info: "M8 7.5v4M8 4.5v.5",
  };
</script>

<div
  class="pointer-events-none fixed top-16 right-0 z-50 flex flex-col items-end gap-2 px-4 sm:px-6"
  role="region"
  aria-label="Notifications"
>
  {#each toast.items as item (item.id)}
    <div
      role={item.tone === "error" ? "alert" : "status"}
      class="pointer-events-auto flex max-w-sm items-start gap-2 text-sm drop-shadow-[0_1px_2px_rgba(0,0,0,0.28)] dark:drop-shadow-[0_1px_3px_rgba(0,0,0,0.75)] animate-slide-up {toneText[
        item.tone
      ]}"
    >
      <svg
        class="mt-0.5 size-4 shrink-0"
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
      >
        <circle
          cx="8"
          cy="8"
          r="6.25"
          stroke="currentColor"
          stroke-width="1.5"
        />
        <path
          d={icons[item.tone]}
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
      <div class="min-w-0">
        <p class="font-medium leading-snug">{item.title}</p>
        {#if item.description}
          <p class="mt-0.5 text-xs opacity-90">{item.description}</p>
        {/if}
      </div>
      <button
        type="button"
        class="-mt-0.5 rounded p-0.5 opacity-70 transition-opacity hover:opacity-100 cursor-pointer"
        onclick={() => toast.dismiss(item.id)}
        aria-label="Dismiss"
      >
        <svg class="size-4" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M4 4l8 8M12 4l-8 8"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
          />
        </svg>
      </button>
    </div>
  {/each}
</div>
