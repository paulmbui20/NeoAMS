<!--
  src/routes/admin/legacy-desk-guests/+page.svelte
  Global-admin recovery for desk guests left unassigned by the tenancy migration.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { goto } from "$app/navigation";
  import { api, ApiError } from "$lib/api/client";
  import { session } from "$lib/api/session.svelte";
  import PageHeader from "$lib/components/shell/PageHeader.svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import Card from "$lib/components/ui/Card.svelte";
  import Empty from "$lib/components/ui/Empty.svelte";
  import Select from "$lib/components/ui/Select.svelte";
  import { toast } from "$lib/components/ui/toast.svelte";
  import { formatDate } from "$lib/ui/status";
  import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-svelte";

  type LegacyDeskGuest = {
    id: number;
    firstName: string;
    middleName: string | null;
    lastName: string;
    email: string | null;
    phone: string;
    idType: string | null;
    idNumber: string | null;
    createdAt: string;
  };

  type Property = {
    id: number;
    name: string;
  };

  type Page<T> = {
    data: T[];
    meta: { total: number; limit: number; offset: number };
  };

  const LIMIT = 50;

  let guests = $state<LegacyDeskGuest[]>([]);
  let properties = $state<Property[]>([]);
  let selectedProperties = $state<Record<number, string>>({});
  let total = $state(0);
  let offset = $state(0);
  let loading = $state(false);
  let assigningId = $state<number | null>(null);
  let error = $state<string | null>(null);

  const propertyOptions = $derived(
    properties.map((property) => ({
      value: String(property.id),
      label: property.name,
    })),
  );

  async function load() {
    loading = true;
    error = null;
    try {
      const [guestPage, propertyPage] = await Promise.all([
        api.get<Page<LegacyDeskGuest>>("/admin/legacy-desk-guests", {
          query: { limit: LIMIT, offset },
        }),
        api.get<Page<Property>>("/admin/properties", {
          query: { limit: 100, offset: 0 },
        }),
      ]);
      guests = guestPage.data;
      properties = propertyPage.data;
      total = guestPage.meta.total;
      const nextSelections = { ...selectedProperties };
      for (const guest of guests) {
        nextSelections[guest.id] ??= "";
      }
      selectedProperties = nextSelections;
    } catch (err) {
      error =
        err instanceof ApiError && err.status === 403
          ? "This area is for system administrators."
          : err instanceof ApiError
            ? err.message
            : "Unassigned legacy guests could not be loaded.";
      guests = [];
      properties = [];
      total = 0;
    } finally {
      loading = false;
    }
  }

  async function assign(guest: LegacyDeskGuest) {
    const propertyId = Number(selectedProperties[guest.id]);
    if (!propertyId) {
      toast.error("Choose a property first");
      return;
    }

    assigningId = guest.id;
    try {
      await api.post(`/admin/legacy-desk-guests/${guest.id}/assign`, {
        propertyId,
      });
      toast.success("Guest assigned", `${guest.firstName} ${guest.lastName}`);
      if (offset > 0 && offset >= total - 1) {
        offset = Math.max(0, offset - LIMIT);
      }
      await load();
    } catch (err) {
      toast.error(
        "Guest could not be assigned",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      assigningId = null;
    }
  }

  onMount(async () => {
    if (!session.loading && !session.isSignedIn) {
      await goto("/login", { replaceState: true });
      return;
    }
    if (session.isSignedIn && !session.isAdmin) {
      await goto("/", { replaceState: true });
      return;
    }
    await load();
  });
</script>

<PageHeader
  title="Legacy desk guests"
  description="Review guests that could not be assigned automatically, then choose the property that owns each record."
>
  {#snippet actions()}
    <Button variant="secondary" onclick={() => void load()} disabled={loading}>
      <RefreshCw class="mr-1.5 size-4" />
      Refresh
    </Button>
  {/snippet}
</PageHeader>

{#if error}
  <div class="panel flex items-center justify-between gap-4 p-6">
    <p class="text-sm text-error">{error}</p>
    <Button variant="secondary" onclick={() => void load()} disabled={loading}>
      Retry
    </Button>
  </div>
{:else if loading && guests.length === 0}
  <div class="panel p-6 text-center text-sm text-ink-muted">
    Loading unassigned guests…
  </div>
{:else if guests.length === 0}
  <div class="panel">
    <Empty
      title="No unresolved legacy guests"
      description="Every desk guest is assigned to a property."
    />
  </div>
{:else}
  <Card
    title="Unassigned records"
    description="These records have no property and are not linked to a booking. Assignments are explicit; no property is inferred."
    padded={false}
  >
    {#if properties.length === 0}
      <div
        class="border-b border-line bg-surface-muted px-4 py-3 text-sm text-ink-muted"
      >
        No properties are available. Create a property before assigning these
        guest records.
      </div>
    {/if}
    <div class="overflow-x-auto">
      <table class="w-full border-collapse text-sm">
        <thead class="border-b border-line bg-surface-muted">
          <tr class="text-left">
            <th class="px-4 py-2.5 font-medium text-ink-700">Guest</th>
            <th class="px-4 py-2.5 font-medium text-ink-700">Contact</th>
            <th class="px-4 py-2.5 font-medium text-ink-700">ID document</th>
            <th class="px-4 py-2.5 font-medium text-ink-700">Created</th>
            <th class="px-4 py-2.5 font-medium text-ink-700">Assign property</th
            >
          </tr>
        </thead>
        <tbody class="divide-y divide-line">
          {#each guests as guest (guest.id)}
            <tr class="hover:bg-surface-muted">
              <td class="px-4 py-3 font-medium text-ink">
                {guest.firstName}
                {#if guest.middleName}{guest.middleName}
                {/if}
                {guest.lastName}
              </td>
              <td class="px-4 py-3 text-ink-muted">
                <div>{guest.phone}</div>
                {#if guest.email}
                  <div class="text-xs">{guest.email}</div>
                {/if}
              </td>
              <td class="px-4 py-3 text-ink-muted">
                {#if guest.idType && guest.idNumber}
                  {guest.idType.replaceAll("_", " ")} · {guest.idNumber}
                {:else}
                  —
                {/if}
              </td>
              <td class="whitespace-nowrap px-4 py-3 text-xs text-ink-muted">
                {formatDate(guest.createdAt)}
              </td>
              <td class="px-4 py-3">
                <div class="flex min-w-64 items-center gap-2">
                  <label
                    class="sr-only"
                    for={`legacy-guest-property-${guest.id}`}
                  >
                    Property for {guest.firstName}
                    {guest.lastName}
                  </label>
                  <Select
                    id={`legacy-guest-property-${guest.id}`}
                    value={selectedProperties[guest.id] ?? ""}
                    options={propertyOptions}
                    placeholder="Choose property"
                    disabled={assigningId === guest.id}
                    onchange={(value) => (selectedProperties[guest.id] = value)}
                  />
                  <Button
                    size="sm"
                    loading={assigningId === guest.id}
                    disabled={!selectedProperties[guest.id]}
                    onclick={() => void assign(guest)}
                  >
                    Assign
                  </Button>
                </div>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </Card>

  {#if total > LIMIT}
    <div class="mt-4 flex items-center justify-between text-sm text-ink-muted">
      <span
        >Showing {offset + 1}–{Math.min(offset + LIMIT, total)} of {total}</span
      >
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
          <ChevronLeft class="mr-1 size-3.5" />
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
          <ChevronRight class="ml-1 size-3.5" />
        </Button>
      </div>
    </div>
  {/if}
{/if}
