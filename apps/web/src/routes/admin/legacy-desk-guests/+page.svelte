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
  import SearchField from "$lib/components/ui/SearchField.svelte";
  import Table from "$lib/components/ui/Table.svelte";
  import Empty from "$lib/components/ui/Empty.svelte";
  import SearchableSelect from "$lib/components/ui/SearchableSelect.svelte";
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
  let q = $state("");
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let loadSequence = 0;

  function searchGuests() {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      offset = 0;
      void load();
    }, 250);
  }

  const propertyOptions = $derived(
    properties.map((property) => ({
      value: String(property.id),
      label: property.name,
    })),
  );

  async function load() {
    const requestId = ++loadSequence;
    loading = true;
    error = null;
    try {
      const [guestPage, propertyPage] = await Promise.all([
        api.get<Page<LegacyDeskGuest>>("/admin/legacy-desk-guests", {
          query: {
            limit: LIMIT,
            offset,
            q: q.trim().slice(0, 60) || undefined,
          },
        }),
        api.get<Page<Property>>("/admin/properties", {
          query: { limit: 100, offset: 0 },
        }),
      ]);
      if (requestId !== loadSequence) return;
      guests = guestPage.data;
      properties = propertyPage.data;
      total = guestPage.meta.total;
      const nextSelections = { ...selectedProperties };
      for (const guest of guests) {
        nextSelections[guest.id] ??= "";
      }
      selectedProperties = nextSelections;
    } catch (err) {
      if (requestId !== loadSequence) return;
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
      if (requestId === loadSequence) loading = false;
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

<div class="mb-4">
  <SearchField
    bind:value={q}
    oninput={searchGuests}
    placeholder="Search by name, email or phone…"
    label="Search legacy desk guests"
    class="sm:max-w-xs"
    maxlength={60}
  />
</div>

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
      title={q ? "No guests match your search" : "No unresolved legacy guests"}
      description={q
        ? "Try a different name, email or phone number."
        : "Every desk guest is assigned to a property."}
    />
  </div>
{:else}
  <div class="mb-3">
    <h2 class="text-base font-semibold text-ink">Unassigned records</h2>
    <p class="mt-0.5 text-sm text-ink-muted">
      These records have no property and are not linked to a booking.
      Assignments are explicit; no property is inferred.
    </p>
  </div>
  {#if properties.length === 0}
    <div
      class="mb-3 rounded-lg border border-warning-line bg-warning-soft px-4 py-3 text-sm text-warning"
    >
      No properties are available. Create a property before assigning these
      guest records.
    </div>
  {/if}
  <Table
    label="Unassigned legacy guests"
    minWidth="64rem"
    columns={[
      { key: "guest", label: "Guest" },
      { key: "contact", label: "Contact" },
      { key: "id", label: "ID document" },
      { key: "created", label: "Created" },
      { key: "assign", label: "Assign property" },
    ]}
    rows={guests}
  >
    {#snippet row(guest)}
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
          <label class="sr-only" for={`legacy-guest-property-${guest.id}`}>
            Property for {guest.firstName}
            {guest.lastName}
          </label>
          <SearchableSelect
            id={`legacy-guest-property-${guest.id}`}
            value={selectedProperties[guest.id] ?? ""}
            options={propertyOptions}
            placeholder="Choose property"
            searchPlaceholder="Search properties…"
            disabled={assigningId === guest.id}
            class="flex-1"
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
    {/snippet}
  </Table>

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
