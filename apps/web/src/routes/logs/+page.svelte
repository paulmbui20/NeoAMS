<!--
  src/routes/logs/+page.svelte
  The audit trail for the current property.
  Shows who did what and when. Owner-level and admin access only.
-->
<script lang="ts">
  import { untrack } from "svelte";
  import { onMount } from "svelte";
  import { goto } from "$app/navigation";
  import { api, ApiError } from "$lib/api/client";
  import { session } from "$lib/api/session.svelte";
  import { workspace } from "$lib/api/workspace.svelte";
  import PageHeader from "$lib/components/shell/PageHeader.svelte";
  import PropertyRequired from "$lib/components/shell/PropertyRequired.svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import Card from "$lib/components/ui/Card.svelte";
  import Empty from "$lib/components/ui/Empty.svelte";
  import Input from "$lib/components/ui/Input.svelte";
  import Modal from "$lib/components/ui/Modal.svelte";
  import { ChevronLeft, ChevronRight, Eye, RefreshCw } from "lucide-svelte";

  type LogEntry = {
    id: number;
    userId: string | null;
    actorName: string | null;
    actorEmail: string | null;
    action: string;
    entity: string;
    entityId: string | null;
    oldValues: unknown;
    newValues: unknown;
    ipAddress: string | null;
    createdAt: string;
  };

  type LogPage = {
    data: LogEntry[];
    meta: { total: number; limit: number; offset: number };
  };

  let entries = $state<LogEntry[]>([]);
  let total = $state(0);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let offset = $state(0);
  let actor = $state("");
  let entity = $state("");
  let from = $state(shiftDate(nairobiDate(), -6));
  let to = $state(nairobiDate());
  let datePreset = $state<"today" | "7d" | "30d" | "all" | "custom">("7d");
  let selectedLog = $state<LogEntry | null>(null);
  const LIMIT = 50;

  function nairobiDate(date = new Date()) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Nairobi",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const value = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((part) => part.type === type)?.value ?? "";
    return `${value("year")}-${value("month")}-${value("day")}`;
  }

  function shiftDate(date: string, days: number) {
    const shifted = new Date(`${date}T00:00:00Z`);
    shifted.setUTCDate(shifted.getUTCDate() + days);
    return shifted.toISOString().slice(0, 10);
  }

  function setDatePreset(preset: "today" | "7d" | "30d" | "all") {
    datePreset = preset;
    if (preset === "all") {
      from = "";
      to = "";
    } else {
      to = nairobiDate();
      from = shiftDate(to, preset === "today" ? 0 : preset === "7d" ? -6 : -29);
    }
    void load(true);
  }

  async function load(reset = false) {
    const propertyId = workspace.currentId;
    if (propertyId === null) {
      entries = [];
      return;
    }
    if (reset) offset = 0;
    if (from && to && from > to) {
      error = "The start date must be on or before the end date.";
      entries = [];
      total = 0;
      return;
    }
    loading = true;
    error = null;
    try {
      const result = await api.get<LogPage>(
        `/properties/${propertyId}/audit-logs`,
        {
          query: {
            limit: LIMIT,
            offset,
            actor: actor.trim() || undefined,
            entity: entity.trim() || undefined,
            from: from
              ? new Date(`${from}T00:00:00+03:00`).toISOString()
              : undefined,
            to: to
              ? new Date(`${to}T23:59:59.999+03:00`).toISOString()
              : undefined,
          },
        },
      );
      entries = result.data;
      total = result.meta.total;
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        error = "Audit logs are only visible to owners and administrators.";
      } else {
        error =
          err instanceof ApiError
            ? err.message
            : "The audit log could not be loaded.";
      }
      entries = [];
    } finally {
      loading = false;
    }
  }

  onMount(async () => {
    if (!session.loading && !session.isSignedIn) {
      await goto("/login", { replaceState: true });
      return;
    }
    await workspace.load();
  });

  $effect(() => {
    const id = workspace.currentId;
    if (id !== null && session.isSignedIn) {
      untrack(() => void load(true));
    }
  });

  function formatAction(action: string): string {
    return action
      .replace(/[._]/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function formatAuditValue(value: unknown): string {
    if (typeof value === "string") return value;
    return JSON.stringify(value, null, 2) ?? String(value);
  }

  function auditFields(value: unknown) {
    if (value === null || value === undefined) return [];
    if (typeof value === "object" && !Array.isArray(value)) {
      return Object.entries(value).map(([key, fieldValue]) => ({
        key,
        value: fieldValue,
      }));
    }
    return [{ key: "Value", value }];
  }

  function formatFieldName(name: string) {
    return name
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/[._-]/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function formatTimestamp(value: string) {
    return new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Africa/Nairobi",
    }).format(new Date(value));
  }
</script>

<PageHeader
  title="Audit Logs"
  description={total > 0
    ? `${total} event${total === 1 ? "" : "s"} recorded.`
    : "A trail of every action taken in this property."}
/>

{#if workspace.ready && workspace.currentId}
  <form
    class="panel mb-4 space-y-3 p-4"
    onsubmit={(event) => {
      event.preventDefault();
      void load(true);
    }}
  >
    <div class="flex flex-wrap gap-2" aria-label="Quick date filters">
      {#each [{ value: "today", label: "Today" }, { value: "7d", label: "Last 7 days" }, { value: "30d", label: "Last 30 days" }, { value: "all", label: "All time" }] as option (option.value)}
        <button
          type="button"
          class="rounded-md border px-3 py-1.5 text-xs font-medium transition-colors {datePreset ===
          option.value
            ? 'border-ink bg-ink text-white'
            : 'border-line text-ink-muted hover:bg-surface-muted'}"
          aria-pressed={datePreset === option.value}
          onclick={() =>
            setDatePreset(option.value as "today" | "7d" | "30d" | "all")}
        >
          {option.label}
        </button>
      {/each}
    </div>
    <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <label class="block">
        <span class="label">From</span>
        <Input
          type="date"
          bind:value={from}
          onchange={() => (datePreset = "custom")}
        />
      </label>
      <label class="block">
        <span class="label">To</span>
        <Input
          type="date"
          bind:value={to}
          onchange={() => (datePreset = "custom")}
        />
      </label>
      <label class="block">
        <span class="label">User</span>
        <Input bind:value={actor} placeholder="Name, email or user ID" />
      </label>
      <label class="block">
        <span class="label">Entity</span>
        <Input bind:value={entity} placeholder="e.g. booking, payment" />
      </label>
    </div>
    <div class="flex justify-end gap-2">
      <Button
        type="button"
        variant="secondary"
        onclick={() => {
          actor = "";
          entity = "";
          setDatePreset("7d");
        }}
      >
        <RefreshCw class="mr-1.5 size-3.5" />
        Reset
      </Button>
      <Button type="submit" {loading}>Apply filters</Button>
    </div>
  </form>
{/if}

{#if !workspace.ready}
  <div class="panel p-6 text-center text-sm text-ink-muted">Loading…</div>
{:else if !workspace.currentId}
  <PropertyRequired />
{:else if error}
  <div class="panel p-6">
    <p class="text-sm text-error">{error}</p>
  </div>
{:else if loading && entries.length === 0}
  <div class="panel p-6 text-center text-sm text-ink-muted">
    Loading the audit log…
  </div>
{:else if entries.length === 0}
  <div class="panel">
    <Empty
      title="No matching events"
      description="Try widening the date range or clearing one of the filters."
    />
  </div>
{:else}
  <Card padded={false}>
    <div class="overflow-x-auto">
      <table class="w-full border-collapse text-sm">
        <thead class="border-b border-line bg-surface-muted">
          <tr class="text-left">
            <th class="px-4 py-2.5 font-medium text-ink-700">When</th>
            <th class="px-4 py-2.5 font-medium text-ink-700">Actor</th>
            <th class="px-4 py-2.5 font-medium text-ink-700">Action</th>
            <th class="px-4 py-2.5 font-medium text-ink-700">Entity</th>
            <th class="px-4 py-2.5 text-right font-medium text-ink-700"
              >Details</th
            >
          </tr>
        </thead>
        <tbody class="divide-y divide-line">
          {#each entries as entry (entry.id)}
            <tr class="hover:bg-surface-muted">
              <td class="px-4 py-3 text-xs text-ink-muted whitespace-nowrap">
                {formatTimestamp(entry.createdAt)}
              </td>
              <td class="px-4 py-3">
                <span class="font-medium text-ink">
                  {entry.actorName ??
                    (entry.userId ? "Unknown user" : "System")}
                </span>
                {#if entry.actorEmail}
                  <span class="mt-0.5 block text-xs text-ink-muted">
                    {entry.actorEmail}
                  </span>
                {:else if entry.userId}
                  <span class="mt-0.5 block font-mono text-xs text-ink-faint">
                    {entry.userId}
                  </span>
                {/if}
              </td>
              <td class="px-4 py-3 text-ink">
                {formatAction(entry.action)}
              </td>
              <td class="px-4 py-3 text-ink-muted">
                {#if entry.entity}
                  <span class="capitalize">{entry.entity}</span>
                  {#if entry.entityId !== null}
                    <span class="ml-1 font-mono text-xs text-ink-faint">
                      #{entry.entityId}
                    </span>
                  {/if}
                {:else}
                  —
                {/if}
              </td>
              <td class="px-4 py-3 text-right">
                <Button
                  size="sm"
                  variant="secondary"
                  onclick={() => (selectedLog = entry)}
                >
                  <Eye class="mr-1 size-3.5" />
                  View details
                </Button>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </Card>

  {#if total > LIMIT}
    <div class="mt-4 flex items-center justify-between text-sm text-ink-muted">
      <span>
        Showing {offset + 1}–{Math.min(offset + LIMIT, total)} of {total}
      </span>
      <div class="flex gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={offset === 0 || loading}
          onclick={() => {
            offset = Math.max(0, offset - LIMIT);
            void load();
          }}
        >
          <ChevronLeft class="size-3.5 mr-1" />
          Previous
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={offset + LIMIT >= total || loading}
          onclick={() => {
            offset += LIMIT;
            void load();
          }}
        >
          Next
          <ChevronRight class="size-3.5 ml-1" />
        </Button>
      </div>
    </div>
  {/if}

  <Modal
    title={selectedLog
      ? `Audit event #${selectedLog.id}`
      : "Audit event details"}
    open={selectedLog !== null}
    onclose={() => (selectedLog = null)}
    width="max-w-3xl"
  >
    {#if selectedLog}
      <div class="space-y-4">
        <dl
          class="grid gap-3 rounded-lg border border-line bg-surface-muted p-4 sm:grid-cols-2"
        >
          <div>
            <dt class="text-xs font-medium text-ink-muted">When</dt>
            <dd class="mt-1 text-sm text-ink">
              {formatTimestamp(selectedLog.createdAt)}
            </dd>
          </div>
          <div>
            <dt class="text-xs font-medium text-ink-muted">Actor</dt>
            <dd class="mt-1 text-sm text-ink">
              {selectedLog.actorName ??
                (selectedLog.userId ? "Unknown user" : "System")}
              {#if selectedLog.actorEmail}
                <span class="block text-xs text-ink-muted">
                  {selectedLog.actorEmail}
                </span>
              {/if}
            </dd>
          </div>
          <div>
            <dt class="text-xs font-medium text-ink-muted">Action</dt>
            <dd class="mt-1 text-sm text-ink">
              {formatAction(selectedLog.action)}
            </dd>
          </div>
          <div>
            <dt class="text-xs font-medium text-ink-muted">Entity</dt>
            <dd class="mt-1 text-sm text-ink">
              {formatFieldName(selectedLog.entity)}
              {#if selectedLog.entityId !== null}
                <span class="font-mono text-xs text-ink-muted">
                  #{selectedLog.entityId}
                </span>
              {/if}
            </dd>
          </div>
          {#if selectedLog.userId}
            <div>
              <dt class="text-xs font-medium text-ink-muted">User ID</dt>
              <dd class="mt-1 break-all font-mono text-xs text-ink">
                {selectedLog.userId}
              </dd>
            </div>
          {/if}
          <div>
            <dt class="text-xs font-medium text-ink-muted">IP address</dt>
            <dd class="mt-1 text-sm text-ink">
              {selectedLog.ipAddress ?? "Not recorded"}
            </dd>
          </div>
        </dl>

        <div class="grid gap-4 md:grid-cols-2">
          <section class="min-w-0">
            <h3 class="mb-2 text-sm font-semibold text-ink">Before</h3>
            {#if auditFields(selectedLog.oldValues).length === 0}
              <p
                class="rounded-md border border-line p-3 text-sm text-ink-muted"
              >
                No previous values recorded.
              </p>
            {:else}
              <dl class="divide-y divide-line rounded-md border border-line">
                {#each auditFields(selectedLog.oldValues) as field (field.key)}
                  <div class="grid grid-cols-2 gap-3 p-3">
                    <dt class="text-xs font-medium text-ink-muted">
                      {formatFieldName(field.key)}
                    </dt>
                    <dd class="min-w-0 text-xs text-ink">
                      <pre
                        class="whitespace-pre-wrap wrap-break-word font-sans">{formatAuditValue(
                          field.value,
                        )}</pre>
                    </dd>
                  </div>
                {/each}
              </dl>
            {/if}
          </section>

          <section class="min-w-0">
            <h3 class="mb-2 text-sm font-semibold text-ink">After</h3>
            {#if auditFields(selectedLog.newValues).length === 0}
              <p
                class="rounded-md border border-line p-3 text-sm text-ink-muted"
              >
                No new values recorded.
              </p>
            {:else}
              <dl class="divide-y divide-line rounded-md border border-line">
                {#each auditFields(selectedLog.newValues) as field (field.key)}
                  <div class="grid grid-cols-2 gap-3 p-3">
                    <dt class="text-xs font-medium text-ink-muted">
                      {formatFieldName(field.key)}
                    </dt>
                    <dd class="min-w-0 text-xs text-ink">
                      <pre
                        class="whitespace-pre-wrap wrap-break-word font-sans">{formatAuditValue(
                          field.value,
                        )}</pre>
                    </dd>
                  </div>
                {/each}
              </dl>
            {/if}
          </section>
        </div>
      </div>
    {/if}

    {#snippet footer()}
      <div class="flex justify-end">
        <Button variant="secondary" onclick={() => (selectedLog = null)}>
          Close
        </Button>
      </div>
    {/snippet}
  </Modal>
{/if}
