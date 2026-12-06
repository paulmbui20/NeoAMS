<!--
  src/lib/components/ui/SearchField.svelte
  The one search box. It filters a list on the page and can be cleared
  without reaching for the keyboard.
-->
<script lang="ts">
  import { Search, X } from "lucide-svelte";

  type Props = {
    value?: string;
    placeholder?: string;
    label?: string;
    class?: string;
    /** Called when the term changes, for searches that run on the server. */
    oninput?: () => void;
    /** Maximum number of characters accepted, for bounded server queries. */
    maxlength?: number;
  };

  let {
    value = $bindable(""),
    placeholder = "Search…",
    label = "Search",
    class: className = "",
    oninput,
    maxlength,
  }: Props = $props();
</script>

<div class="relative {className}">
  <Search
    class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-muted"
    aria-hidden="true"
  />
  <input
    type="search"
    bind:value
    {placeholder}
    aria-label={label}
    {oninput}
    {maxlength}
    class="h-9 w-full rounded-md border border-line-strong bg-surface pr-9 pl-9 text-sm text-ink transition-colors duration-100 placeholder:text-ink-faint focus:border-accent [&::-webkit-search-cancel-button]:hidden"
  />
  {#if value}
    <button
      type="button"
      class="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-ink-muted transition-colors hover:text-ink cursor-pointer"
      onclick={() => {
        value = "";
        oninput?.();
      }}
      aria-label="Clear search"
    >
      <X class="size-3.5" />
    </button>
  {/if}
</div>
