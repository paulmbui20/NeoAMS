<!-- The brand mark is decorative because the adjacent text names the product. -->
<script lang="ts">
  type Props = {
    size?: "sm" | "md" | "lg";
    showName?: boolean;
  };

  let { size = "md", showName = true }: Props = $props();

  const sizes = $derived(
    {
      sm: { mark: "h-6 w-9", text: "text-sm" },
      md: { mark: "h-7 w-10", text: "text-base" },
      lg: { mark: "h-9 w-14", text: "text-lg" },
    }[size],
  );
</script>

<span class="inline-flex items-center gap-2">
  <span
    class="flex {sizes.mark} shrink-0 items-center justify-center overflow-hidden rounded-md bg-white ring-1 ring-black/5"
    aria-hidden={showName ? "true" : undefined}
  >
    <img
      src="/brand/neoams-logo.png"
      alt={showName ? "" : "NeoAMS"}
      class="h-full w-full object-contain"
      draggable="false"
    />
  </span>
  {#if showName}
    <span
      class="{sizes.text} whitespace-nowrap font-semibold tracking-tight text-ink"
    >
      Neo<span class="font-normal text-ink-muted">AMS</span>
    </span>
  {/if}
</span>
