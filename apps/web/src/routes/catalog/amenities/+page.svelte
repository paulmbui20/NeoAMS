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
  import Button from "$lib/components/ui/Button.svelte";
  import Card from "$lib/components/ui/Card.svelte";
  import Empty from "$lib/components/ui/Empty.svelte";
  import Field from "$lib/components/ui/Field.svelte";
  import Input from "$lib/components/ui/Input.svelte";
  import AmenityIcon from "$lib/components/catalog/AmenityIcon.svelte";
  import { toast } from "$lib/components/ui/toast.svelte";
  import {
    amenityIconNames,
    normalizeLucideIconName,
  } from "$lib/utils/lucide-icons";
  import { Pencil, Plus, Trash2 } from "lucide-svelte";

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
  let normalizedAmenityIcon = $derived(
    normalizeLucideIconName(amenityForm.icon),
  );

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

  async function deleteAmenity(amenity: Amenity) {
    const propertyId = workspace.currentId;
    if (propertyId === null) return;
    if (!window.confirm(`Delete amenity "${amenity.name}"?`)) return;
    try {
      await api.delete(`/properties/${propertyId}/amenities/${amenity.id}`);
      toast.success("Amenity deleted", amenity.name);
      await load();
    } catch (err) {
      toast.error(
        "Could not delete amenity",
        err instanceof ApiError ? err.message : "Please try again.",
      );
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

  async function saveRoomTypeAmenities(type: RoomType) {
    const propertyId = workspace.currentId;
    if (propertyId === null) return;
    saving = true;
    try {
      await api.put(
        `/properties/${propertyId}/room-types/${type.id}/amenities`,
        { amenityIds: type.amenityIds },
      );
      toast.success(`${type.name} amenities updated`);
      await load();
    } catch (err) {
      toast.error(
        "Could not update room type amenities",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      saving = false;
    }
  }

  function updateRoomTypeAmenities(
    typeId: number,
    amenityId: number,
    checked: boolean,
  ) {
    roomTypes = roomTypes.map((type) =>
      type.id === typeId
        ? {
            ...type,
            amenityIds: toggleAmenity(type.amenityIds, amenityId, checked),
          }
        : type,
    );
  }
</script>

<PageHeader
  title="Amenities"
  description="Define amenities and assign them to the property and each room type."
>
  {#snippet actions()}
    {#if workspace.currentId && canManageProperty && !formOpen}
      <Button onclick={() => openAmenity()}>
        <Plus class="mr-1.5 size-4" />
        Add amenity
      </Button>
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
    {#if formOpen}
      <Card title={editingAmenityId === null ? "Add amenity" : "Edit amenity"}>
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
              <span class="text-ink-muted">{normalizedAmenityIcon} preview</span
              >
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
      </Card>
    {/if}

    <Card
      title="Property amenities"
      description="Choose the amenities available throughout this property."
    >
      {#if amenities.length === 0}
        <p class="text-sm text-ink-muted">
          Create amenities to configure this property.
        </p>
      {:else}
        <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {#each amenities as amenity (amenity.id)}
            <div
              class="flex items-center gap-2 rounded-md border border-line p-2 text-sm text-ink"
            >
              <label class="flex min-w-0 flex-1 items-center gap-2">
                <input
                  type="checkbox"
                  checked={selectedPropertyAmenities.includes(amenity.id)}
                  onchange={(event) => {
                    selectedPropertyAmenities = toggleAmenity(
                      selectedPropertyAmenities,
                      amenity.id,
                      event.currentTarget.checked,
                    );
                  }}
                />
                <AmenityIcon
                  name={amenity.icon}
                  class="size-4 shrink-0 text-ink-muted"
                />
                <span class="min-w-0 truncate">{amenity.name}</span>
              </label>
              <div class="flex shrink-0 gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Edit ${amenity.name}`}
                  onclick={() => openAmenity(amenity)}
                  ><Pencil class="size-3" /></Button
                >
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Delete ${amenity.name}`}
                  onclick={() => void deleteAmenity(amenity)}
                  ><Trash2 class="size-3 text-error" /></Button
                >
              </div>
            </div>
          {/each}
        </div>
        <div class="mt-4 flex justify-end">
          <Button
            loading={saving}
            disabled={saving}
            onclick={savePropertyAmenities}>Save property amenities</Button
          >
        </div>
      {/if}
    </Card>

    <div class="space-y-3">
      {#each roomTypes as type (type.id)}
        <Card title={`${type.name} amenities`}>
          {#if amenities.length === 0}
            <p class="text-sm text-ink-muted">Create amenities first.</p>
          {:else}
            <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {#each amenities as amenity (amenity.id)}
                <label class="flex items-center gap-2 text-sm text-ink">
                  <input
                    type="checkbox"
                    checked={type.amenityIds.includes(amenity.id)}
                    onchange={(event) =>
                      updateRoomTypeAmenities(
                        type.id,
                        amenity.id,
                        event.currentTarget.checked,
                      )}
                  />
                  <AmenityIcon
                    name={amenity.icon}
                    class="size-4 shrink-0 text-ink-muted"
                  />
                  {amenity.name}
                </label>
              {/each}
            </div>
            <div class="mt-4 flex justify-end">
              <Button
                loading={saving}
                disabled={saving}
                onclick={() => saveRoomTypeAmenities(type)}
                >Save amenities</Button
              >
            </div>
          {/if}
        </Card>
      {:else}
        <Card>
          <Empty
            title="No room types"
            description="Add room types from the Room Types page to configure their amenities."
          />
        </Card>
      {/each}
    </div>
  </div>
{/if}
