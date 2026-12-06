<!--
  src/lib/components/ui/Table.svelte
  The one data table. Every list in the administration uses it, so the
  header, the row rhythm, the hover state and the responsive overflow are
  the same everywhere.

  Columns describe the header; the page supplies the row cells through the
  `row` snippet. On narrow screens the table scrolls horizontally instead of
  collapsing into unrelated cards.
-->
<script lang="ts" generics="Row extends { id: number | string }">
  import type { Snippet } from "svelte";
  import Empty from "./Empty.svelte";

  type TableColumn = {
    key: string;
    label: string;
    align?: "left" | "center" | "right";
    className?: string;
  };

  type Props = {
    columns: TableColumn[];
    rows: Row[];
    row: Snippet<[Row]>;
    loading?: boolean;
    loadingLabel?: string;
    emptyTitle?: string;
    emptyDescription?: string;
    empty?: Snippet;
    minWidth?: string;
    label?: string;
    class?: string;
  };

  let {
    columns,
    rows,
    row,
    loading = false,
    loadingLabel = "Loading…",
    emptyTitle,
    emptyDescription,
    empty,
    minWidth = "42rem",
    label = "Data table",
    class: className = "",
  }: Props = $props();

  const alignment: Record<string, string> = {
    left: "text-left",
    center: "text-center",
    right: "text-right",
  };
</script>

<div class="panel overflow-hidden {className}">
  <div class="w-full overflow-x-auto overscroll-x-contain">
    <table
      class="w-full border-collapse text-sm"
      style:min-width={minWidth}
      aria-label={label}
    >
      <thead class="border-b border-line bg-surface-muted">
        <tr>
          {#each columns as column (column.key)}
            <th
              scope="col"
              class="px-4 py-2.5 font-medium text-ink-700 {alignment[
                column.align ?? 'left'
              ]} {column.className ?? ''}"
            >
              {column.label}
            </th>
          {/each}
        </tr>
      </thead>
      <tbody class="divide-y divide-line">
        {#if loading && rows.length === 0}
          <tr>
            <td
              colspan={columns.length}
              class="px-4 py-10 text-center text-sm text-ink-muted"
            >
              {loadingLabel}
            </td>
          </tr>
        {:else}
          {#each rows as item (item.id)}
            <tr class="transition-colors hover:bg-surface-muted/75">
              {@render row(item)}
            </tr>
          {/each}
        {/if}
      </tbody>
    </table>
  </div>

  {#if !loading && rows.length === 0}
    {#if empty}
      {@render empty()}
    {:else if emptyTitle}
      <Empty title={emptyTitle} description={emptyDescription} />
    {/if}
  {/if}
</div>
