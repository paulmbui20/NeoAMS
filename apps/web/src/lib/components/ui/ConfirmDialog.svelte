<!--
  src/lib/components/ui/ConfirmDialog.svelte
  A small dialog for a consequential action. It replaces the browser's
  confirm() and prompt(), so the message is styled, readable and can hold
  an extra field such as a ban reason.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { AlertTriangle, Info } from "lucide-svelte";
  import Button from "./Button.svelte";
  import Modal from "./Modal.svelte";

  type Props = {
    open: boolean;
    title: string;
    description?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    tone?: "danger" | "default";
    loading?: boolean;
    confirmDisabled?: boolean;
    onconfirm: () => void;
    oncancel: () => void;
    children?: Snippet;
  };

  let {
    open,
    title,
    description,
    confirmLabel = "Confirm",
    cancelLabel = "Cancel",
    tone = "danger",
    loading = false,
    confirmDisabled = false,
    onconfirm,
    oncancel,
    children,
  }: Props = $props();
</script>

<Modal
  {open}
  {title}
  onclose={() => {
    if (!loading) oncancel();
  }}
  width="max-w-md"
>
  <div class="flex items-start gap-3">
    <span
      class="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full {tone ===
      'danger'
        ? 'bg-error-soft text-error'
        : 'bg-surface-sunken text-ink-muted'}"
      aria-hidden="true"
    >
      {#if tone === "danger"}
        <AlertTriangle class="size-5" />
      {:else}
        <Info class="size-5" />
      {/if}
    </span>
    <div class="min-w-0 flex-1 space-y-3">
      {#if description}
        <p class="text-sm leading-6 text-ink-muted">{description}</p>
      {/if}
      {#if children}
        {@render children()}
      {/if}
    </div>
  </div>

  {#snippet footer()}
    <div class="flex justify-end gap-2">
      <Button
        variant="secondary"
        onclick={oncancel}
        disabled={loading}
        data-autofocus
      >
        {cancelLabel}
      </Button>
      <Button
        variant={tone === "danger" ? "danger" : "primary"}
        onclick={onconfirm}
        {loading}
        disabled={loading || confirmDisabled}
      >
        {confirmLabel}
      </Button>
    </div>
  {/snippet}
</Modal>
