<!--
  src/routes/catalog/amenities/+page.svelte
  Amenities catalog and assignments for the property and its room types.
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
  import Card from "$lib/components/ui/Card.svelte";
  import ConfirmDialog from "$lib/components/ui/ConfirmDialog.svelte";
  import Empty from "$lib/components/ui/Empty.svelte";
  import Field from "$lib/components/ui/Field.svelte";
  import Input from "$lib/components/ui/Input.svelte";
  import Modal from "$lib/components/ui/Modal.svelte";
  import SearchField from "$lib/components/ui/SearchField.svelte";
  import Table from "$lib/components/ui/Table.svelte";
  import AmenityIcon from "$lib/components/catalog/AmenityIcon.svelte";
  import { toast } from "$lib/components/ui/toast.svelte";
  import {
    amenityIconNames,
    normalizeLucideIconName,
  } from "$lib/utils/lucide-icons";
  import { Pencil, Plus, RefreshCw, Trash2 } from "lucide-svelte";

  type RoomType = {
    id: number;
    name: string;
    amenityIds: number[];
  };

  type Amenity = {
    id: number;
    name: string;
    icon: string | null;
  };

  let roomTypes = $state<RoomType[]>([]);
  let amenities = $state<Amenity[]>([]);
  let selectedPropertyAmenities = $state<number[]>([]);
  let loading = $state(true);
  let saving = $state(false);
  let error = $state("");

  let formOpen = $state(false);
  let editingAmenityId = $state<number | null>(null);
  let amenityForm = $state({ name: "", icon: "" });
  let assigningRoomType = $state<RoomType | null>(null);
  let normalizedAmenityIcon = $derived(
    normalizeLucideIconName(amenityForm.icon),
  );

  let amenityQuery = $state("");
  let roomTypeQuery = $state("");
  let confirmDelete = $state<Amenity | null>(null);
  let deleteBusy = $state(false);

  const filteredAmenities = $derived.by(() => {
    const term = amenityQuery.trim().toLowerCase();
    if (!term) return amenities;
    return amenities.filter((amenity) =>
      [amenity.name, amenity.icon ?? ""].join(" ").toLowerCase().includes(term),
    );
  });

  const filteredRoomTypes = $derived.by(() => {
    const term = roomTypeQuery.trim().toLowerCase();
    if (!term) return roomTypes;
    return roomTypes.filter((type) =>
      [type.name, ...amenityNames(type.amenityIds).map((a) => a.name)]
        .join(" ")
        .toLowerCase()
        .includes(term),
    );
  });

  const canManageProperty = $derived(
    session.isAdmin || workspace.current?.role === "owner",
  );

  async function load() {
    const propertyId = workspace.currentId;
    if (propertyId === null) return;
    loading = true;
    error = "";
    try {
      const [typeResult, amenityResult] = await Promise.all([
        api.get<{ data: RoomType[] }>(`/properties/${propertyId}/room-types`),
        api.get<{
          data: { all: Amenity[]; selected: number[] };
        }>(`/properties/${propertyId}/amenities`),
      ]);
      roomTypes = typeResult.data;
      amenities = amenityResult.data.all;
      selectedPropertyAmenities = amenityResult.data.selected;
    } catch (err) {
      error =
        err instanceof ApiError
          ? err.message
          : "Amenities could not be loaded.";
      toast.error("Could not load amenities", error);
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
    const propertyId = workspace.currentId;
    if (propertyId !== null && session.isSignedIn) void load();
  });

  function openAmenity(amenity?: Amenity) {
    editingAmenityId = amenity?.id ?? null;
    amenityForm = {
      name: amenity?.name ?? "",
      icon: amenity?.icon ?? "",
    };
    formOpen = true;
  }

  function closeForm() {
    formOpen = false;
    editingAmenityId = null;
  }

  async function saveAmenity() {
    const name = amenityForm.name.trim();
    if (!name) {
      toast.error("Amenity name is required.");
      return;
    }
    const enteredIcon = amenityForm.icon.trim();
    const icon = enteredIcon ? normalizedAmenityIcon : null;
    if (enteredIcon && !icon) {
      toast.error("Enter a supported Lucide amenity icon name.");
      return;
    }
    saving = true;
    try {
      const payload = {
        name,
        icon: icon ?? (editingAmenityId !== null ? null : undefined),
      };
      const propertyId = workspace.currentId;
      if (propertyId === null) return;
      if (editingAmenityId === null) {
        await api.post(`/properties/${propertyId}/amenities`, payload);
        toast.success("Amenity created");
      } else {
        await api.patch(
          `/properties/${propertyId}/amenities/${editingAmenityId}`,
          payload,
        );
        toast.success("Amenity updated");
      }
      closeForm();
      await load();
    } catch (err) {
      toast.error(
        "Could not save amenity",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      saving = false;
    }
  }

  function requestDeleteAmenity(amenity: Amenity) {
    confirmDelete = amenity;
  }

  async function deleteAmenity() {
    const amenity = confirmDelete;
    const propertyId = workspace.currentId;
    if (amenity === null || propertyId === null) return;
    deleteBusy = true;
    try {
      await api.delete(`/properties/${propertyId}/amenities/${amenity.id}`);
      toast.success("Amenity deleted", amenity.name);
      confirmDelete = null;
      await load();
    } catch (err) {
      toast.error(
        "Could not delete amenity",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      deleteBusy = false;
    }
  }

  function toggleAmenity(list: number[], id: number, checked: boolean) {
    return checked
      ? [...new Set([...list, id])]
      : list.filter((item) => item !== id);
  }

  async function savePropertyAmenities() {
    const propertyId = workspace.currentId;
    if (propertyId === null) return;
    saving = true;
    try {
      await api.put(`/properties/${propertyId}/amenities`, {
        amenityIds: selectedPropertyAmenities,
      });
      toast.success("Property amenities updated");
      await load();
    } catch (err) {
      toast.error(
        "Could not update property amenities",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      saving = false;
    }
  }

  function openRoomTypeAmenities(type: RoomType) {
    assigningRoomType = { ...type, amenityIds: [...type.amenityIds] };
  }

  function closeRoomTypeAmenities() {
    assigningRoomType = null;
  }

  function toggleAssigningAmenity(amenityId: number, checked: boolean) {
    if (!assigningRoomType) return;
    assigningRoomType = {
      ...assigningRoomType,
      amenityIds: toggleAmenity(
        assigningRoomType.amenityIds,
        amenityId,
        checked,
      ),
    };
  }

  function amenityNames(ids: number[]): Amenity[] {
    return amenities.filter((amenity) => ids.includes(amenity.id));
  }

  async function saveRoomTypeAmenities() {
    const propertyId = workspace.currentId;
    const type = assigningRoomType;
    if (propertyId === null || type === null) return;
    saving = true;
    try {
      await api.put(
        `/properties/${propertyId}/room-types/${type.id}/amenities`,
        { amenityIds: type.amenityIds },
      );
      toast.success(`${type.name} amenities updated`);
      await load();
      closeRoomTypeAmenities();
    } catch (err) {
      toast.error(
        "Could not update room type amenities",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      saving = false;
    }
  }
</script>

<PageHeader
  title="Amenities"
  description="Define amenities and assign them to the property and each room type."
>
  {#snippet actions()}
    {#if workspace.currentId && canManageProperty}
      <div class="flex items-center gap-2">
        <Button
          variant="secondary"
          onclick={() => void load()}
          disabled={loading}
          title="Refresh amenities"
        >
          <RefreshCw class="size-4 {loading ? 'animate-spin' : ''}" />
          <span class="sr-only">Refresh</span>
        </Button>
        <Button onclick={() => openAmenity()}>
          <Plus class="mr-1.5 size-4" />
          Add amenity
        </Button>
      </div>
    {/if}
  {/snippet}
</PageHeader>

{#if !workspace.ready}
  <div class="panel p-6 text-center text-sm text-ink-muted">Loading…</div>
{:else if !workspace.currentId}
  <PropertyRequired />
{:else if !canManageProperty}
  <Card>
    <Empty
      title="Owner access required"
      description="Only property owners and administrators can manage property amenities."
    />
  </Card>
{:else if error}
  <div class="panel p-6 text-sm text-error">{error}</div>
{:else if loading && amenities.length === 0 && roomTypes.length === 0}
  <div class="panel p-6 text-center text-sm text-ink-muted">
    Loading amenities…
  </div>
{:else}
  <div class="space-y-4">
    <div>
      <div
        class="mb-3 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between"
      >
        <div>
          <h2 class="text-base font-semibold text-ink">Property amenities</h2>
          <p class="mt-0.5 text-sm text-ink-muted">
            Choose the amenities available throughout this property.
          </p>
        </div>
        <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchField
            bind:value={amenityQuery}
            placeholder="Search amenities…"
            label="Search amenities"
            class="sm:w-56"
          />
          {#if amenities.length > 0}
            <Button
              size="sm"
              loading={saving}
              disabled={saving}
              onclick={savePropertyAmenities}
            >
              Save property amenities
            </Button>
          {/if}
        </div>
      </div>

      {#if amenities.length === 0}
        <div class="panel">
          <Empty
            title="No amenities yet"
            description="Create amenities to configure this property."
          />
        </div>
      {:else if filteredAmenities.length === 0}
        <div class="panel">
          <Empty
            title="No amenities match your search"
            description="Try a different name or clear the search."
          />
        </div>
      {:else}
        <Table
          label="Property amenities"
          minWidth="38rem"
          columns={[
            { key: "amenity", label: "Amenity" },
            { key: "icon", label: "Icon" },
            { key: "included", label: "Included", align: "center" },
            { key: "actions", label: "Actions", align: "right" },
          ]}
          rows={filteredAmenities}
        >
          {#snippet row(amenity)}
            <td class="px-4 py-3 font-medium text-ink">{amenity.name}</td>
            <td class="px-4 py-3 text-ink-muted">
              {amenity.icon ?? "—"}
            </td>
            <td class="px-4 py-3 text-center">
              <input
                type="checkbox"
                class="size-4 rounded border-line text-ink focus:ring-ink"
                checked={selectedPropertyAmenities.includes(amenity.id)}
                aria-label={`Include ${amenity.name} at this property`}
                onchange={(event) => {
                  selectedPropertyAmenities = toggleAmenity(
                    selectedPropertyAmenities,
                    amenity.id,
                    event.currentTarget.checked,
                  );
                }}
              />
            </td>
            <td class="px-4 py-3 text-right">
              <div class="flex justify-end gap-1 whitespace-nowrap">
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={`Edit ${amenity.name}`}
                  onclick={() => openAmenity(amenity)}
                >
                  <Pencil class="size-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Delete ${amenity.name}`}
                  onclick={() => requestDeleteAmenity(amenity)}
                >
                  <Trash2 class="size-3.5 text-error" />
                </Button>
              </div>
            </td>
          {/snippet}
        </Table>
      {/if}
    </div>

    <div>
      <div
        class="mb-3 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between"
      >
        <div>
          <h2 class="text-base font-semibold text-ink">Room type amenities</h2>
          <p class="mt-0.5 text-sm text-ink-muted">
            Configure which amenities are available in each room category.
          </p>
        </div>
        {#if roomTypes.length > 0}
          <SearchField
            bind:value={roomTypeQuery}
            placeholder="Search room types…"
            label="Search room types"
            class="sm:w-56"
          />
        {/if}
      </div>

      {#if roomTypes.length === 0}
        <div class="panel">
          <Empty
            title="No room types"
            description="Add room types from the Room Types page to configure their amenities."
          />
        </div>
      {:else if filteredRoomTypes.length === 0}
        <div class="panel">
          <Empty
            title="No room types match your search"
            description="Try a different name or amenity."
          />
        </div>
      {:else}
        <Table
          label="Room type amenities"
          minWidth="42rem"
          columns={[
            { key: "roomtype", label: "Room type" },
            { key: "amenities", label: "Assigned amenities" },
            { key: "actions", label: "Actions", align: "right" },
          ]}
          rows={filteredRoomTypes}
        >
          {#snippet row(type)}
            <td class="px-4 py-3">
              <span class="font-medium text-ink">{type.name}</span>
            </td>
            <td class="px-4 py-3">
              {#if type.amenityIds.length > 0}
                <div class="flex max-w-xl flex-wrap gap-1">
                  {#each amenityNames(type.amenityIds) as amenity (amenity.id)}
                    <Badge tone="neutral">{amenity.name}</Badge>
                  {/each}
                </div>
              {:else}
                <span class="text-xs text-ink-muted">None assigned</span>
              {/if}
            </td>
            <td class="px-4 py-3 text-right">
              <Button
                size="sm"
                variant="secondary"
                onclick={() => openRoomTypeAmenities(type)}
                disabled={amenities.length === 0}
              >
                Configure
              </Button>
            </td>
          {/snippet}
        </Table>
      {/if}
    </div>
  </div>
{/if}

<Modal
  open={formOpen}
  title={editingAmenityId === null ? "Add amenity" : "Edit amenity"}
  onclose={closeForm}
  width="max-w-lg"
>
  <form
    class="space-y-3"
    onsubmit={(e) => {
      e.preventDefault();
      void saveAmenity();
    }}
  >
    <div class="grid gap-3 sm:grid-cols-2">
      <Field label="Name" required>
        {#snippet children({ id, describedBy })}
          <Input {id} {describedBy} bind:value={amenityForm.name} />
        {/snippet}
      </Field>
      <Field label="Icon name (optional)">
        {#snippet children({ id, describedBy })}
          <Input
            {id}
            {describedBy}
            bind:value={amenityForm.icon}
            placeholder="e.g. Wifi or wifi-off"
          />
        {/snippet}
      </Field>
    </div>
    <p class="text-xs text-ink-muted">
      Available: {amenityIconNames.join(", ")}
    </p>
    <div class="flex min-h-9 items-center gap-2 text-sm">
      {#if normalizedAmenityIcon}
        <AmenityIcon
          name={normalizedAmenityIcon}
          class="size-4 text-ink-muted"
        />
        <span class="text-ink-muted">{normalizedAmenityIcon} preview</span>
      {:else if amenityForm.icon.trim()}
        <span class="text-error">
          This Lucide icon isn't supported for amenities.
        </span>
      {:else}
        <span class="text-ink-muted">Leave blank to use no icon.</span>
      {/if}
    </div>
    <div class="flex justify-end gap-2 pt-2">
      <Button variant="secondary" onclick={closeForm} disabled={saving}
        >Cancel</Button
      >
      <Button type="submit" loading={saving} disabled={saving}>
        {editingAmenityId === null ? "Create amenity" : "Save changes"}
      </Button>
    </div>
  </form>
</Modal>

<Modal
  title={assigningRoomType
    ? `Amenities — ${assigningRoomType.name}`
    : "Room type amenities"}
  open={assigningRoomType !== null}
  onclose={closeRoomTypeAmenities}
  width="max-w-lg"
>
  {#if assigningRoomType}
    <div class="space-y-4">
      <p class="text-sm text-ink-muted">
        Choose the amenities guests can expect in this room type.
      </p>
      <div class="divide-y divide-line rounded-lg border border-line">
        {#each amenities as amenity (amenity.id)}
          <label
            class="flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm text-ink transition-colors hover:bg-surface-muted"
          >
            <input
              type="checkbox"
              class="size-4 rounded border-line text-ink focus:ring-ink"
              checked={assigningRoomType.amenityIds.includes(amenity.id)}
              onchange={(event) =>
                toggleAssigningAmenity(amenity.id, event.currentTarget.checked)}
            />
            <AmenityIcon
              name={amenity.icon}
              class="size-4 shrink-0 text-ink-muted"
            />
            <span>{amenity.name}</span>
          </label>
        {/each}
      </div>
    </div>
  {/if}

  {#snippet footer()}
    <div class="flex justify-end gap-2">
      <Button
        variant="secondary"
        onclick={closeRoomTypeAmenities}
        disabled={saving}
      >
        Cancel
      </Button>
      <Button
        onclick={saveRoomTypeAmenities}
        loading={saving}
        disabled={saving || !assigningRoomType}
      >
        Save amenities
      </Button>
    </div>
  {/snippet}
</Modal>

<ConfirmDialog
  open={confirmDelete !== null}
  title="Delete amenity"
  description={`Delete “${confirmDelete?.name ?? ""}”? It will be removed from the property and every room type using it.`}
  confirmLabel="Delete amenity"
  loading={deleteBusy}
  onconfirm={() => void deleteAmenity()}
  oncancel={() => (confirmDelete = null)}
/>
