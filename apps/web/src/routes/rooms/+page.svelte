<!--
  src/routes/rooms/+page.svelte
  The physical rooms of the property.

  Manage rooms, housekeeping status transitions, and inventory.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { goto } from "$app/navigation";
  import { api, ApiError } from "$lib/api/client";
  import { session } from "$lib/api/session.svelte";
  import { workspace } from "$lib/api/workspace.svelte";
  import PageHeader from "$lib/components/shell/PageHeader.svelte";
  import PropertyRequired from "$lib/components/shell/PropertyRequired.svelte";
  import Badge from "$lib/components/ui/Badge.svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import ConfirmDialog from "$lib/components/ui/ConfirmDialog.svelte";
  import Empty from "$lib/components/ui/Empty.svelte";
  import Field from "$lib/components/ui/Field.svelte";
  import Input from "$lib/components/ui/Input.svelte";
  import SearchField from "$lib/components/ui/SearchField.svelte";
  import SearchableSelect from "$lib/components/ui/SearchableSelect.svelte";
  import Select from "$lib/components/ui/Select.svelte";
  import Table from "$lib/components/ui/Table.svelte";
  import Modal from "$lib/components/ui/Modal.svelte";
  import { toast } from "$lib/components/ui/toast.svelte";
  import { roomLabel, roomTone } from "$lib/ui/status";
  import { createDraft } from "$lib/utils/draft";
  import {
    Plus,
    Pencil,
    BedDouble,
    Trash2,
    Check,
    Layers,
    DollarSign,
    RefreshCw,
  } from "lucide-svelte";

  type Room = {
    id: number;
    roomNumber: string;
    floor: string | null;
    description: string | null;
    status: string;
    isActive: boolean;
    roomTypeId: number;
  };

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

  type RoomDraft = {
    step: number;
    roomTypeId: string;
    roomNumber: string;
    floor: string;
    status: string;
    description: string;
  };

  const roomDraft = createDraft<RoomDraft>("room-new");

  const statusOptions = [
    { value: "", label: "Any state" },
    { value: "available", label: "Available" },
    { value: "occupied", label: "Occupied" },
    { value: "dirty", label: "Needs cleaning" },
    { value: "maintenance", label: "In maintenance" },
    { value: "out_of_order", label: "Out of order" },
  ];

  const nextStates: Record<string, { value: string; label: string }[]> = {
    dirty: [
      { value: "available", label: "Clean" },
      { value: "maintenance", label: "Maintenance" },
      { value: "out_of_order", label: "Out of order" },
    ],
    maintenance: [
      { value: "available", label: "Back in service" },
      { value: "out_of_order", label: "Out of order" },
    ],
    out_of_order: [
      { value: "available", label: "Back in service" },
      { value: "maintenance", label: "Maintenance" },
    ],
    available: [{ value: "dirty", label: "Needs cleaning" }],
    occupied: [{ value: "dirty", label: "Needs cleaning" }],
  };

  let rooms = $state<Room[]>([]);
  let roomTypes = $state<RoomType[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let status = $state("");

  // Add Room Modal state (Multi-step)
  let addingRoom = $state(false);
  let roomStep = $state(1);
  let hasRestoredRoomDraft = $state(false);
  let roomBusy = $state(false);
  let roomErrors = $state<Record<string, string>>({});

  let roomForm = $state<RoomDraft>({
    step: 1,
    roomTypeId: "",
    roomNumber: "",
    floor: "",
    status: "available",
    description: "",
  });

  // Edit Room Modal state
  let editingRoom = $state<Room | null>(null);
  let editRoomForm = $state({
    roomNumber: "",
    floor: "",
    roomTypeId: "",
    description: "",
    isActive: true,
  });
  let editRoomBusy = $state(false);
  let editRoomErrors = $state<Record<string, string>>({});

  let q = $state("");
  let confirmDelete = $state<Room | null>(null);
  let deleteBusy = $state(false);

  const typeName = (id: number) =>
    roomTypes.find((t) => t.id === id)?.name ?? "Room";

  const filteredRooms = $derived.by(() => {
    const term = q.trim().toLowerCase();
    if (!term) return rooms;
    return rooms.filter((room) =>
      [
        room.roomNumber,
        room.floor ?? "",
        room.description ?? "",
        typeName(room.roomTypeId),
      ]
        .join(" ")
        .toLowerCase()
        .includes(term),
    );
  });

  async function load() {
    const propertyId = workspace.currentId;
    if (propertyId === null) {
      rooms = [];
      roomTypes = [];
      return;
    }
    loading = true;
    error = null;
    try {
      const [roomResult, typeResult] = await Promise.all([
        api.get<{ data: Room[] }>(`/properties/${propertyId}/rooms`, {
          query: { status: status || undefined },
        }),
        api.get<{ data: RoomType[] }>(`/properties/${propertyId}/room-types`),
      ]);
      rooms = roomResult.data;
      roomTypes = typeResult.data;
    } catch (err) {
      error =
        err instanceof ApiError
          ? err.message
          : "The rooms could not be loaded.";
      rooms = [];
      roomTypes = [];
    } finally {
      loading = false;
    }
  }

  async function setStatus(room: Room, next: string) {
    const propertyId = workspace.currentId;
    if (propertyId === null) return;
    try {
      await api.patch(`/properties/${propertyId}/rooms/${room.id}/status`, {
        status: next,
      });
      toast.success(
        `Room ${room.roomNumber}`,
        `It is now ${roomLabel(next).toLowerCase()}.`,
      );
      await load();
    } catch (err) {
      toast.error(
        "Could not update status",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    }
  }

  // --- Add Room Multi-step ---
  function openAddRoomModal() {
    const saved = roomDraft.load();
    if (saved) {
      roomForm = saved;
      roomStep = saved.step || 1;
      hasRestoredRoomDraft = true;
    } else {
      roomForm = {
        step: 1,
        roomTypeId: roomTypes[0] ? String(roomTypes[0].id) : "",
        roomNumber: "",
        floor: "Ground Floor",
        status: "available",
        description: "",
      };
      roomStep = 1;
      hasRestoredRoomDraft = false;
    }
    roomErrors = {};
    addingRoom = true;
  }

  function saveRoomProgress() {
    roomDraft.save({
      ...roomForm,
      step: roomStep,
    });
  }

  function discardRoomDraft() {
    roomDraft.clear();
    hasRestoredRoomDraft = false;
    roomForm = {
      step: 1,
      roomTypeId: roomTypes[0] ? String(roomTypes[0].id) : "",
      roomNumber: "",
      floor: "Ground Floor",
      status: "available",
      description: "",
    };
    roomStep = 1;
  }

  function validateRoomStep1(): boolean {
    const errs: Record<string, string> = {};
    const roomTypeId = Number(roomForm.roomTypeId);
    if (!Number.isSafeInteger(roomTypeId) || roomTypeId < 1) {
      errs.roomTypeId = "Please select a room type";
    }
    if (!roomForm.roomNumber.trim())
      errs.roomNumber = "Room number is required";
    roomErrors = errs;
    return Object.keys(errs).length === 0;
  }

  function nextRoomStep() {
    if (roomStep === 1) {
      if (!validateRoomStep1()) return;
      roomStep = 2;
      saveRoomProgress();
    }
  }

  function prevRoomStep() {
    roomStep = Math.max(1, roomStep - 1);
    saveRoomProgress();
  }

  async function submitCreateRoom() {
    if (!validateRoomStep1()) return;
    const propertyId = workspace.currentId;
    if (propertyId === null || !roomForm.roomTypeId) return;

    roomBusy = true;
    try {
      await api.post(`/properties/${propertyId}/rooms`, {
        roomTypeId: Number(roomForm.roomTypeId),
        roomNumber: roomForm.roomNumber.trim(),
        floor: roomForm.floor.trim() || undefined,
        description: roomForm.description.trim() || undefined,
        status: roomForm.status,
        isActive: true,
      });

      roomDraft.clear();
      toast.success("Room created", `Room ${roomForm.roomNumber} is ready.`);
      addingRoom = false;
      await load();
    } catch (err) {
      toast.error(
        "Could not create room",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      roomBusy = false;
    }
  }

  // --- Edit Room ---
  function openEditRoom(r: Room) {
    editingRoom = r;
    editRoomForm = {
      roomNumber: r.roomNumber,
      floor: r.floor ?? "",
      roomTypeId: String(r.roomTypeId),
      description: r.description ?? "",
      isActive: r.isActive,
    };
    editRoomErrors = {};
  }

  function closeEditRoom() {
    editingRoom = null;
    editRoomErrors = {};
  }

  async function submitEditRoom() {
    if (!editingRoom) return;
    const propertyId = workspace.currentId;
    if (propertyId === null) return;

    const roomTypeId = Number(editRoomForm.roomTypeId);
    if (
      !editRoomForm.roomNumber.trim() ||
      !Number.isSafeInteger(roomTypeId) ||
      roomTypeId < 1
    ) {
      editRoomErrors = {
        ...(!editRoomForm.roomNumber.trim()
          ? { roomNumber: "Room number is required" }
          : {}),
        ...(!Number.isSafeInteger(roomTypeId) || roomTypeId < 1
          ? { roomTypeId: "Please select a room type" }
          : {}),
      };
      return;
    }

    editRoomBusy = true;
    try {
      await api.patch(`/properties/${propertyId}/rooms/${editingRoom.id}`, {
        roomNumber: editRoomForm.roomNumber.trim(),
        floor: editRoomForm.floor.trim() || null,
        roomTypeId,
        description: editRoomForm.description.trim() || null,
        isActive: editRoomForm.isActive,
      });

      toast.success("Room updated", `Room ${editRoomForm.roomNumber} saved.`);
      closeEditRoom();
      await load();
    } catch (err) {
      toast.error(
        "Could not update room",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      editRoomBusy = false;
    }
  }

  function requestDeleteRoom(room: Room) {
    confirmDelete = room;
  }

  async function deleteRoom() {
    const room = confirmDelete;
    const propertyId = workspace.currentId;
    if (room === null || propertyId === null) return;
    deleteBusy = true;
    try {
      await api.delete(`/properties/${propertyId}/rooms/${room.id}`);
      toast.success(`Room ${room.roomNumber} deleted`);
      confirmDelete = null;
      await load();
    } catch (err) {
      toast.error(
        "Could not delete room",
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
  title="Rooms"
  description="Manage physical rooms and housekeeping readiness."
/>

{#if !workspace.ready}
  <div class="panel p-6 text-center text-sm text-ink-muted">Loading…</div>
{:else if !workspace.currentId}
  <PropertyRequired />
{:else}
  <!-- Action bar -->
  <div
    class="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
  >
    <div class="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
      <SearchField
        bind:value={q}
        placeholder="Search rooms…"
        label="Search rooms"
        class="sm:max-w-xs"
      />
      <div class="sm:w-52">
        <Select bind:value={status} options={statusOptions} />
      </div>
      <span class="whitespace-nowrap text-xs text-ink-muted">
        {filteredRooms.length} of {rooms.length} room{rooms.length === 1
          ? ""
          : "s"}
      </span>
    </div>

    <div class="flex gap-2">
      <Button
        variant="secondary"
        onclick={() => void load()}
        disabled={loading}
        title="Refresh rooms"
      >
        <RefreshCw class="size-4 {loading ? 'animate-spin' : ''}" />
        <span class="sr-only">Refresh</span>
      </Button>
      <Button onclick={openAddRoomModal}>
        <Plus class="size-4 mr-1.5" />
        New Room
      </Button>
    </div>
  </div>

  {#if error}
    <div class="panel p-6">
      <p class="text-sm text-error">{error}</p>
    </div>
  {:else if loading && rooms.length === 0}
    <div class="panel p-6 text-center text-sm text-ink-muted">
      Loading rooms…
    </div>
  {:else if rooms.length === 0}
    <div class="panel">
      <Empty
        title="No rooms found"
        description={status
          ? "No rooms match that status filter."
          : "Get started by adding your first room type and room."}
      />
    </div>
  {:else if filteredRooms.length === 0}
    <div class="panel">
      <Empty
        title="No rooms match your search"
        description="Try a different number, floor or category."
      />
    </div>
  {:else}
    <Table
      label="Rooms"
      minWidth="64rem"
      columns={[
        { key: "room", label: "Room" },
        { key: "category", label: "Category" },
        { key: "floor", label: "Floor" },
        { key: "status", label: "Status" },
        { key: "update", label: "Update status" },
        { key: "actions", label: "Actions", align: "right" },
      ]}
      rows={filteredRooms}
    >
      {#snippet row(room)}
        <td class="px-4 py-3">
          <span class="font-medium text-ink">Room {room.roomNumber}</span>
          {#if room.description}
            <span class="mt-0.5 block max-w-xs truncate text-xs text-ink-muted">
              {room.description}
            </span>
          {/if}
        </td>
        <td class="px-4 py-3 text-ink-muted">{typeName(room.roomTypeId)}</td>
        <td class="px-4 py-3 text-ink-muted">{room.floor ?? "—"}</td>
        <td class="px-4 py-3">
          <Badge tone={roomTone(room.status)}>
            {roomLabel(room.status)}
          </Badge>
        </td>
        <td class="px-4 py-3">
          {#if nextStates[room.status]?.length}
            <div class="flex flex-wrap gap-1.5">
              {#each nextStates[room.status] as next (next.value)}
                <Button
                  size="sm"
                  variant="secondary"
                  onclick={() => setStatus(room, next.value)}
                >
                  {next.label}
                </Button>
              {/each}
            </div>
          {:else}
            <span class="text-xs text-ink-muted">No change available</span>
          {/if}
        </td>
        <td class="px-4 py-3 text-right">
          <div class="flex justify-end gap-1.5 whitespace-nowrap">
            <Button
              size="sm"
              variant="secondary"
              onclick={() => openEditRoom(room)}
              title="Edit room"
              aria-label={`Edit room ${room.roomNumber}`}
            >
              <Pencil class="size-3.5" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onclick={() => requestDeleteRoom(room)}
              title="Delete room"
              aria-label={`Delete room ${room.roomNumber}`}
            >
              <Trash2 class="size-3.5 text-error" />
            </Button>
          </div>
        </td>
      {/snippet}
    </Table>
  {/if}
{/if}

<!-- Multi-Step Add Room Modal -->
<Modal
  title="Add New Room"
  open={addingRoom}
  onclose={() => (addingRoom = false)}
  totalSteps={2}
  currentStep={roomStep}
  width="max-w-md"
>
  {#if hasRestoredRoomDraft}
    <div
      class="mb-4 flex items-center justify-between rounded-lg bg-surface-muted p-2.5 text-xs border border-line"
    >
      <span class="text-ink-muted">Restored your unsaved room progress.</span>
      <button
        type="button"
        class="text-error font-medium hover:underline cursor-pointer"
        onclick={discardRoomDraft}
      >
        Discard
      </button>
    </div>
  {/if}

  {#if roomStep === 1}
    <div class="space-y-3">
      <p class="text-xs text-ink-muted">
        Step 1: Room Identification & Category
      </p>

      <Field label="Room Category" error={roomErrors.roomTypeId} required>
        {#snippet children({ id, describedBy, invalid })}
          <SearchableSelect
            {id}
            {describedBy}
            required
            error={invalid ? roomErrors.roomTypeId : null}
            bind:value={roomForm.roomTypeId}
            placeholder="Select a category…"
            searchPlaceholder="Search room categories…"
            options={roomTypes.map((t) => ({
              value: String(t.id),
              label: t.name,
            }))}
            onchange={saveRoomProgress}
          />
        {/snippet}
      </Field>

      <Field label="Room Number" error={roomErrors.roomNumber} required>
        {#snippet children({ id, describedBy, invalid })}
          <Input
            {id}
            {describedBy}
            required
            bind:value={roomForm.roomNumber}
            placeholder="e.g. 101, 204B"
            error={invalid ? roomErrors.roomNumber : null}
            oninput={saveRoomProgress}
          />
        {/snippet}
      </Field>

      <Field label="Floor / Location">
        {#snippet children({ id, describedBy })}
          <Input
            {id}
            {describedBy}
            bind:value={roomForm.floor}
            placeholder="Ground Floor, Wing A…"
            oninput={saveRoomProgress}
          />
        {/snippet}
      </Field>
    </div>
  {:else if roomStep === 2}
    <div class="space-y-3">
      <p class="text-xs text-ink-muted">Step 2: Readiness Status & Details</p>

      <Field label="Initial Physical Status">
        {#snippet children({ id, describedBy })}
          <Select
            {id}
            {describedBy}
            bind:value={roomForm.status}
            options={[
              { value: "available", label: "Clean & Available" },
              { value: "dirty", label: "Needs cleaning" },
              { value: "maintenance", label: "Under maintenance" },
              { value: "out_of_order", label: "Out of order" },
            ]}
            onchange={saveRoomProgress}
          />
        {/snippet}
      </Field>

      <Field label="Room Description">
        {#snippet children({ id, describedBy })}
          <Input
            {id}
            {describedBy}
            bind:value={roomForm.description}
            placeholder="Garden view, balcony, corner room…"
            oninput={saveRoomProgress}
          />
        {/snippet}
      </Field>
    </div>
  {/if}

  {#snippet footer()}
    <div class="flex items-center justify-between">
      {#if roomStep > 1}
        <Button variant="secondary" onclick={prevRoomStep} disabled={roomBusy}>
          Back
        </Button>
      {:else}
        <div></div>
      {/if}

      <div class="flex gap-2">
        <Button
          variant="secondary"
          onclick={() => (addingRoom = false)}
          disabled={roomBusy}
        >
          Cancel
        </Button>
        {#if roomStep < 2}
          <Button onclick={nextRoomStep}>Next Step</Button>
        {:else}
          <Button
            onclick={submitCreateRoom}
            loading={roomBusy}
            disabled={roomBusy}
          >
            Add Room
          </Button>
        {/if}
      </div>
    </div>
  {/snippet}
</Modal>

<!-- Edit Room Modal -->
<Modal
  title={`Edit Room ${editingRoom?.roomNumber ?? ""}`}
  open={editingRoom !== null}
  onclose={closeEditRoom}
  width="max-w-md"
>
  {#if editingRoom}
    <div class="space-y-3">
      <Field label="Room Number" error={editRoomErrors.roomNumber} required>
        {#snippet children({ id, describedBy, invalid })}
          <Input
            {id}
            {describedBy}
            required
            bind:value={editRoomForm.roomNumber}
            error={invalid ? editRoomErrors.roomNumber : null}
          />
        {/snippet}
      </Field>

      <Field label="Room Category" error={editRoomErrors.roomTypeId} required>
        {#snippet children({ id, describedBy, invalid })}
          <SearchableSelect
            {id}
            {describedBy}
            required
            error={invalid ? editRoomErrors.roomTypeId : null}
            bind:value={editRoomForm.roomTypeId}
            placeholder="Select a category…"
            searchPlaceholder="Search room categories…"
            options={roomTypes.map((t) => ({
              value: String(t.id),
              label: t.name,
            }))}
          />
        {/snippet}
      </Field>

      <Field label="Floor / Location">
        {#snippet children({ id, describedBy })}
          <Input {id} {describedBy} bind:value={editRoomForm.floor} />
        {/snippet}
      </Field>

      <Field label="Description">
        {#snippet children({ id, describedBy })}
          <Input {id} {describedBy} bind:value={editRoomForm.description} />
        {/snippet}
      </Field>

      <div class="flex items-center gap-2 pt-1">
        <label class="flex items-center gap-2 text-sm text-ink cursor-pointer">
          <input
            type="checkbox"
            bind:checked={editRoomForm.isActive}
            class="size-4 rounded border-line text-ink focus:ring-ink"
          />
          <span>Room is active in inventory</span>
        </label>
      </div>
    </div>
  {/if}

  {#snippet footer()}
    <div class="flex justify-end gap-2">
      <Button
        variant="secondary"
        onclick={closeEditRoom}
        disabled={editRoomBusy}
      >
        Cancel
      </Button>
      <Button
        onclick={submitEditRoom}
        loading={editRoomBusy}
        disabled={editRoomBusy}
      >
        Save Changes
      </Button>
    </div>
  {/snippet}
</Modal>

<ConfirmDialog
  open={confirmDelete !== null}
  title="Delete room"
  description={`Delete room ${confirmDelete?.roomNumber ?? ""}? This cannot be undone, and the room must not have active bookings.`}
  confirmLabel="Delete room"
  loading={deleteBusy}
  onconfirm={() => void deleteRoom()}
  oncancel={() => (confirmDelete = null)}
/>
