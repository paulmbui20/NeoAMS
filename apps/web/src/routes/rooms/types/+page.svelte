<!--
  src/routes/rooms/types/+page.svelte
  Room categories, pricing, bed setup, and occupancy limits for the property.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { goto } from "$app/navigation";
  import { api, ApiError } from "$lib/api/client";
  import { session } from "$lib/api/session.svelte";
  import { workspace } from "$lib/api/workspace.svelte";
  import PageHeader from "$lib/components/shell/PageHeader.svelte";
  import PropertyRequired from "$lib/components/shell/PropertyRequired.svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import ConfirmDialog from "$lib/components/ui/ConfirmDialog.svelte";
  import Empty from "$lib/components/ui/Empty.svelte";
  import Field from "$lib/components/ui/Field.svelte";
  import Input from "$lib/components/ui/Input.svelte";
  import Modal from "$lib/components/ui/Modal.svelte";
  import SearchField from "$lib/components/ui/SearchField.svelte";
  import Table from "$lib/components/ui/Table.svelte";
  import { toast } from "$lib/components/ui/toast.svelte";
  import {
    centsToShillings,
    formatMoney,
    shillingsToCents,
  } from "$lib/ui/status";
  import { Plus, Pencil, RefreshCw, Trash2 } from "lucide-svelte";

  type RoomType = {
    id: number;
    name: string;
    description: string | null;
    pricePerNightCents: number;
    pricePerHourCents: number | null;
    maxOccupancy: number;
    bedConfiguration: string | null;
    isActive: boolean;
  };

  let roomTypes = $state<RoomType[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);

  let formOpen = $state(false);
  let editingRoomType = $state<RoomType | null>(null);
  let roomTypeForm = $state({
    name: "",
    description: "",
    pricePerNightShillings: 5000,
    pricePerHourShillings: 1000,
    maxOccupancy: 2,
    bedConfiguration: "",
    isActive: true,
  });
  let roomTypeBusy = $state(false);
  let roomTypeErrors = $state<Record<string, string>>({});

  let q = $state("");
  let confirmDelete = $state<RoomType | null>(null);
  let deleteBusy = $state(false);

  const filteredRoomTypes = $derived.by(() => {
    const term = q.trim().toLowerCase();
    if (!term) return roomTypes;
    return roomTypes.filter((type) =>
      [type.name, type.description ?? "", type.bedConfiguration ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(term),
    );
  });

  async function load() {
    const propertyId = workspace.currentId;
    if (propertyId === null) {
      roomTypes = [];
      return;
    }
    loading = true;
    error = null;
    try {
      const res = await api.get<{ data: RoomType[] }>(
        `/properties/${propertyId}/room-types`,
      );
      roomTypes = res.data;
    } catch (err) {
      error =
        err instanceof ApiError ? err.message : "Could not load room types.";
    } finally {
      loading = false;
    }
  }

  function openAddRoomType() {
    if (roomTypeBusy) return;
    editingRoomType = null;
    roomTypeForm = {
      name: "",
      description: "",
      pricePerNightShillings: 5000,
      pricePerHourShillings: 1000,
      maxOccupancy: 2,
      bedConfiguration: "1 King Bed",
      isActive: true,
    };
    roomTypeErrors = {};
    formOpen = true;
  }

  function openEditRoomType(type: RoomType) {
    if (roomTypeBusy) return;
    editingRoomType = type;
    roomTypeForm = {
      name: type.name,
      description: type.description ?? "",
      pricePerNightShillings: centsToShillings(type.pricePerNightCents),
      pricePerHourShillings: centsToShillings(type.pricePerHourCents ?? 0),
      maxOccupancy: type.maxOccupancy,
      bedConfiguration: type.bedConfiguration ?? "",
      isActive: type.isActive,
    };
    roomTypeErrors = {};
    formOpen = true;
  }

  function closeRoomTypeForm() {
    formOpen = false;
    editingRoomType = null;
    roomTypeErrors = {};
  }

  async function submitRoomType() {
    const pricePerHourShillings = roomTypeForm.pricePerHourShillings ?? 0;
    const pricePerNightCents = shillingsToCents(
      roomTypeForm.pricePerNightShillings,
    );
    const pricePerHourCents = shillingsToCents(pricePerHourShillings);
    const maxOccupancy = roomTypeForm.maxOccupancy ?? 2;
    const errors: Record<string, string> = {};
    if (!roomTypeForm.name.trim()) errors.name = "Name is required";
    if (
      !Number.isFinite(roomTypeForm.pricePerNightShillings) ||
      pricePerNightCents < 0 ||
      pricePerNightCents > 100_000_000
    ) {
      errors.pricePerNight = "Enter a valid nightly price";
    }
    if (
      !Number.isFinite(pricePerHourShillings) ||
      pricePerHourCents < 0 ||
      pricePerHourCents > 100_000_000
    ) {
      errors.pricePerHour = "Enter a valid hourly price";
    }
    if (
      !Number.isInteger(maxOccupancy) ||
      maxOccupancy < 1 ||
      maxOccupancy > 20
    ) {
      errors.maxOccupancy = "Occupancy must be between 1 and 20";
    }
    if (Object.keys(errors).length > 0) {
      roomTypeErrors = errors;
      return;
    }
    const propertyId = workspace.currentId;
    if (propertyId === null) return;

    roomTypeBusy = true;
    try {
      const payload = {
        name: roomTypeForm.name.trim(),
        description:
          roomTypeForm.description.trim() ||
          (editingRoomType ? null : undefined),
        pricePerNightCents,
        pricePerHourCents:
          pricePerHourCents > 0
            ? pricePerHourCents
            : editingRoomType
              ? null
              : undefined,
        maxOccupancy,
        bedConfiguration:
          roomTypeForm.bedConfiguration.trim() ||
          (editingRoomType ? null : undefined),
        isActive: roomTypeForm.isActive,
      };

      if (editingRoomType) {
        await api.patch(
          `/properties/${propertyId}/room-types/${editingRoomType.id}`,
          payload,
        );
        toast.success("Room type updated");
      } else {
        await api.post(`/properties/${propertyId}/room-types`, payload);
        toast.success("Room type created");
      }
      closeRoomTypeForm();
      await load();
    } catch (err) {
      toast.error(
        "Could not save room type",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      roomTypeBusy = false;
    }
  }

  function requestDeleteRoomType(type: RoomType) {
    confirmDelete = type;
  }

  async function deleteRoomType() {
    const type = confirmDelete;
    const propertyId = workspace.currentId;
    if (type === null || propertyId === null) return;
    deleteBusy = true;
    try {
      await api.delete(`/properties/${propertyId}/room-types/${type.id}`);
      toast.success("Room type deleted", type.name);
      confirmDelete = null;
      await load();
    } catch (err) {
      toast.error(
        "Could not delete room type",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      deleteBusy = false;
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
    if (id !== null && session.isSignedIn) void load();
  });
</script>

<PageHeader
  title="Room Types"
  description="Manage room categories, nightly and hourly pricing, bed setup, and occupancy."
>
  {#snippet actions()}
    {#if workspace.currentId}
      <div class="flex items-center gap-2">
        <Button
          variant="secondary"
          onclick={() => void load()}
          disabled={loading}
          title="Refresh room types"
        >
          <RefreshCw class="size-4 {loading ? 'animate-spin' : ''}" />
          <span class="sr-only">Refresh</span>
        </Button>
        <Button onclick={openAddRoomType}>
          <Plus class="size-4 mr-1.5" />
          New Room Type
        </Button>
      </div>
    {/if}
  {/snippet}
</PageHeader>

{#if !workspace.ready}
  <div class="panel p-6 text-center text-sm text-ink-muted">Loading…</div>
{:else if !workspace.currentId}
  <PropertyRequired />
{:else}
  <div class="space-y-4">
    <div
      class="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <SearchField
        bind:value={q}
        placeholder="Search room types…"
        label="Search room types"
        class="sm:max-w-xs"
      />
      {#if q}
        <p class="text-xs text-ink-muted">
          {filteredRoomTypes.length} of {roomTypes.length} shown
        </p>
      {/if}
    </div>

    {#if error}
      <div class="panel p-6">
        <p class="text-sm text-error">{error}</p>
      </div>
    {:else if loading && roomTypes.length === 0}
      <div class="panel p-6 text-center text-sm text-ink-muted">
        Loading room types…
      </div>
    {:else if roomTypes.length === 0}
      <div class="panel">
        <Empty
          title="No room types yet"
          description="Create your first room category to define pricing and bed configurations."
        />
      </div>
    {:else if filteredRoomTypes.length === 0}
      <div class="panel">
        <Empty
          title="No room types match your search"
          description="Try a different name or clear the search."
        />
      </div>
    {:else}
      <Table
        label="Room types"
        minWidth="56rem"
        columns={[
          { key: "name", label: "Category name" },
          { key: "beds", label: "Bed setup" },
          { key: "sleeps", label: "Sleeps" },
          { key: "nightly", label: "Per night", align: "right" },
          { key: "hourly", label: "Per hour", align: "right" },
          { key: "actions", label: "Actions", align: "right" },
        ]}
        rows={filteredRoomTypes}
      >
        {#snippet row(type)}
          <td class="px-4 py-3">
            <span class="font-medium text-ink">{type.name}</span>
            {#if type.description}
              <span
                class="mt-0.5 block max-w-xs truncate text-xs text-ink-muted"
              >
                {type.description}
              </span>
            {/if}
          </td>
          <td class="px-4 py-3 text-ink-muted">
            {type.bedConfiguration ?? "—"}
          </td>
          <td class="px-4 py-3 text-ink-muted tabular-nums">
            {type.maxOccupancy}
          </td>
          <td
            class="px-4 py-3 text-right font-medium text-ink tabular-nums"
            data-numeric
          >
            {formatMoney(type.pricePerNightCents)}
          </td>
          <td
            class="px-4 py-3 text-right text-ink-muted tabular-nums"
            data-numeric
          >
            {type.pricePerHourCents ? formatMoney(type.pricePerHourCents) : "—"}
          </td>
          <td class="px-4 py-3 text-right">
            <div class="flex justify-end gap-1.5 whitespace-nowrap">
              <Button
                size="sm"
                variant="secondary"
                onclick={() => openEditRoomType(type)}
                title="Edit room category"
              >
                <Pencil class="size-3.5" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onclick={() => requestDeleteRoomType(type)}
                title="Delete room type"
                aria-label={`Delete room type ${type.name}`}
              >
                <Trash2 class="size-3.5 text-error" />
              </Button>
            </div>
          </td>
        {/snippet}
      </Table>
    {/if}
  </div>
{/if}

<Modal
  open={formOpen}
  title={editingRoomType ? "Edit Room Category" : "New Room Category"}
  onclose={() => {
    if (!roomTypeBusy) closeRoomTypeForm();
  }}
  width="max-w-2xl"
>
  <form
    class="grid gap-3 sm:grid-cols-2"
    onsubmit={(e) => {
      e.preventDefault();
      void submitRoomType();
    }}
  >
    <div class="sm:col-span-2">
      <Field label="Category Name" error={roomTypeErrors.name} required>
        {#snippet children({ id, describedBy, invalid })}
          <Input
            {id}
            {describedBy}
            bind:value={roomTypeForm.name}
            placeholder="e.g. Deluxe Suite"
            error={invalid ? roomTypeErrors.name : null}
          />
        {/snippet}
      </Field>
    </div>

    <Field
      label="Price per Night (KES)"
      hint="Enter the nightly price in shillings."
      error={roomTypeErrors.pricePerNight}
      required
    >
      {#snippet children({ id, describedBy, invalid })}
        <Input
          {id}
          {describedBy}
          type="number"
          min="0"
          max="1000000"
          step="0.01"
          required
          bind:value={roomTypeForm.pricePerNightShillings}
          error={invalid ? roomTypeErrors.pricePerNight : null}
        />
      {/snippet}
    </Field>

    <Field
      label="Price per Hour (KES)"
      hint="Optional (e.g. day use). Enter the price in shillings."
      error={roomTypeErrors.pricePerHour}
    >
      {#snippet children({ id, describedBy, invalid })}
        <Input
          {id}
          {describedBy}
          type="number"
          min="0"
          max="1000000"
          step="0.01"
          bind:value={roomTypeForm.pricePerHourShillings}
          error={invalid ? roomTypeErrors.pricePerHour : null}
        />
      {/snippet}
    </Field>

    <Field label="Max Occupancy (Guests)" error={roomTypeErrors.maxOccupancy}>
      {#snippet children({ id, describedBy, invalid })}
        <Input
          {id}
          {describedBy}
          type="number"
          min="1"
          max="20"
          bind:value={roomTypeForm.maxOccupancy}
          error={invalid ? roomTypeErrors.maxOccupancy : null}
        />
      {/snippet}
    </Field>

    <Field label="Bed Setup">
      {#snippet children({ id, describedBy })}
        <Input
          {id}
          {describedBy}
          bind:value={roomTypeForm.bedConfiguration}
          placeholder="1 King Bed"
        />
      {/snippet}
    </Field>

    <div class="sm:col-span-2">
      <Field label="Description">
        {#snippet children({ id, describedBy })}
          <Input
            {id}
            {describedBy}
            bind:value={roomTypeForm.description}
            placeholder="Spacious suite with garden view, private terrace…"
          />
        {/snippet}
      </Field>
    </div>

    <div class="sm:col-span-2 flex justify-end gap-2 pt-2">
      <Button
        variant="secondary"
        onclick={closeRoomTypeForm}
        disabled={roomTypeBusy}
      >
        Cancel
      </Button>
      <Button type="submit" loading={roomTypeBusy} disabled={roomTypeBusy}>
        {editingRoomType ? "Save Changes" : "Create Category"}
      </Button>
    </div>
  </form>
</Modal>

<ConfirmDialog
  open={confirmDelete !== null}
  title="Delete room type"
  description={`Delete “${confirmDelete?.name ?? ""}”? Rooms already using it must be reassigned first.`}
  confirmLabel="Delete room type"
  loading={deleteBusy}
  onconfirm={() => void deleteRoomType()}
  oncancel={() => (confirmDelete = null)}
/>
