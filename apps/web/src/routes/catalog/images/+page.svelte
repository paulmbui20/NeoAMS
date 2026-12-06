<!--
  src/routes/catalog/images/+page.svelte
  Manage property and room-type images.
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
  import ImageGallery from "$lib/components/catalog/ImageGallery.svelte";
  import { toast } from "$lib/components/ui/toast.svelte";

  type RoomType = {
    id: number;
    name: string;
  };

  type ManagedImage = {
    id: number;
    imageUrl: string;
    altText: string | null;
    isPrimary: boolean;
  };

  type ImageTarget =
    { kind: "property" } | { kind: "roomType"; roomTypeId: number };

  let roomTypes = $state<RoomType[]>([]);
  let propertyImages = $state<ManagedImage[]>([]);
  let imagesByRoomType = $state<Record<number, ManagedImage[]>>({});
  let imageAltDrafts = $state<Record<number, string>>({});
  let loading = $state(true);
  let saving = $state(false);
  let error = $state("");

  let uploadOpen = $state(false);
  let imageTarget = $state<ImageTarget | null>(null);
  let imageFile = $state<File | null>(null);
  let imageAltText = $state("");
  let imageIsPrimary = $state(false);

  const canManageProperty = $derived(
    session.isAdmin || workspace.current?.role === "owner",
  );

  const uploadTargetLabel = $derived.by(() => {
    if (!imageTarget) return "";
    if (imageTarget.kind === "property") return "Property images";
    const targetRoomTypeId = imageTarget.roomTypeId;
    const rt = roomTypes.find((t) => t.id === targetRoomTypeId);
    return rt ? `${rt.name} images` : "Room type images";
  });

  async function load() {
    const propertyId = workspace.currentId;
    if (propertyId === null) return;
    loading = true;
    error = "";
    try {
      const [typeResult, propertyImageResult] = await Promise.all([
        api.get<{ data: RoomType[] }>(`/properties/${propertyId}/room-types`),
        api.get<{ data: ManagedImage[] }>(`/properties/${propertyId}/images`),
      ]);
      roomTypes = typeResult.data;
      propertyImages = propertyImageResult.data;

      const images = await Promise.all(
        roomTypes.map(async (type) => {
          const result = await api.get<{ data: ManagedImage[] }>(
            `/properties/${propertyId}/room-types/${type.id}/images`,
          );
          return [type.id, result.data] as const;
        }),
      );
      imagesByRoomType = Object.fromEntries(images);
      imageAltDrafts = Object.fromEntries(
        [...propertyImages, ...Object.values(imagesByRoomType).flat()].map(
          (image) => [image.id, image.altText ?? ""],
        ),
      );
    } catch (err) {
      error =
        err instanceof ApiError ? err.message : "Images could not be loaded.";
      toast.error("Could not load images", error);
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

  function openImageUpload(target: ImageTarget) {
    imageTarget = target;
    imageFile = null;
    imageAltText = "";
    imageIsPrimary = false;
    uploadOpen = true;
  }

  function closeUpload() {
    uploadOpen = false;
    imageTarget = null;
    imageFile = null;
  }

  function imageRecordPath(target: ImageTarget, imageId: number) {
    const propertyId = workspace.currentId;
    if (propertyId === null) throw new Error("Select a property first.");
    return target.kind === "property"
      ? `/properties/${propertyId}/images/${imageId}`
      : `/properties/${propertyId}/room-types/${target.roomTypeId}/images/${imageId}`;
  }

  async function saveImageMetadata(
    target: ImageTarget,
    image: ManagedImage,
    patch: { altText?: string; isPrimary?: boolean },
  ) {
    try {
      await api.patch(imageRecordPath(target, image.id), patch);
      toast.success(
        patch.isPrimary ? "Primary image updated" : "Image updated",
      );
      await load();
    } catch (err) {
      toast.error(
        "Could not update image",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    }
  }

  async function deleteImage(target: ImageTarget, image: ManagedImage) {
    if (!window.confirm("Delete this image?")) return;
    try {
      await api.delete(imageRecordPath(target, image.id));
      toast.success("Image deleted");
      await load();
    } catch (err) {
      toast.error(
        "Could not delete image",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    }
  }

  async function uploadImage() {
    if (!imageFile || !imageTarget) {
      toast.error("Choose an image file to upload.");
      return;
    }
    const propertyId = workspace.currentId;
    if (propertyId === null) {
      toast.error("Select a property first.");
      return;
    }
    const formData = new FormData();
    formData.append("file", imageFile);
    saving = true;
    let uploaded: { filename: string; url: string } | null = null;
    try {
      uploaded = await api.post<{ filename: string; url: string }>(
        `/properties/${propertyId}/uploads`,
        formData,
      );
      try {
        const endpoint =
          imageTarget.kind === "property"
            ? `/properties/${propertyId}/images`
            : `/properties/${propertyId}/room-types/${imageTarget.roomTypeId}/images`;
        await api.post(endpoint, {
          imageUrl: uploaded.url,
          altText: imageAltText.trim() || undefined,
          isPrimary: imageIsPrimary,
        });
      } catch (associationError) {
        try {
          await api.delete(
            `/properties/${propertyId}/uploads/${encodeURIComponent(uploaded.filename)}`,
          );
        } catch (cleanupError) {
          const associationMessage =
            associationError instanceof ApiError
              ? associationError.message
              : "The image could not be attached.";
          const cleanupMessage =
            cleanupError instanceof ApiError
              ? cleanupError.message
              : "The unused upload could not be removed.";
          throw new Error(`${associationMessage} ${cleanupMessage}`);
        }
        throw associationError;
      }
      toast.success("Image uploaded");
      closeUpload();
      await load();
    } catch (err) {
      toast.error(
        "Could not upload image",
        err instanceof Error ? err.message : "Please try again.",
      );
    } finally {
      saving = false;
    }
  }
</script>

<PageHeader
  title="Images"
  description="Upload and organize images for the property and each room type."
/>

{#if !workspace.ready}
  <div class="panel p-6 text-center text-sm text-ink-muted">Loading…</div>
{:else if !workspace.currentId}
  <PropertyRequired />
{:else if error}
  <div class="panel p-6 text-sm text-error">{error}</div>
{:else if loading && propertyImages.length === 0 && roomTypes.length === 0}
  <div class="panel p-6 text-center text-sm text-ink-muted">
    Loading images…
  </div>
{:else}
  <div class="space-y-4">
    {#if uploadOpen && imageTarget}
      <Card title={`Upload image — ${uploadTargetLabel}`}>
        <form
          class="space-y-3"
          onsubmit={(e) => {
            e.preventDefault();
            void uploadImage();
          }}
        >
          <div class="grid gap-3 sm:grid-cols-2">
            <Field label="Image file" required>
              {#snippet children({ id, describedBy })}
                <input
                  {id}
                  aria-describedby={describedBy}
                  class="input w-full"
                  type="file"
                  accept="image/*"
                  required
                  onchange={(event) =>
                    (imageFile = event.currentTarget.files?.[0] ?? null)}
                />
              {/snippet}
            </Field>
            <Field label="Alt text">
              {#snippet children({ id, describedBy })}
                <Input
                  {id}
                  {describedBy}
                  bind:value={imageAltText}
                  placeholder="Describe the image for guests"
                />
              {/snippet}
            </Field>
          </div>
          <label class="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" bind:checked={imageIsPrimary} />
            Set as primary image
          </label>
          <div class="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onclick={closeUpload} disabled={saving}
              >Cancel</Button
            >
            <Button
              type="submit"
              loading={saving}
              disabled={saving || !imageFile}>Upload</Button
            >
          </div>
        </form>
      </Card>
    {/if}

    {#if canManageProperty}
      <Card
        title="Property images"
        description="These images represent the property in guest-facing views."
      >
        <ImageGallery
          images={propertyImages}
          target={{ kind: "property" }}
          altDrafts={imageAltDrafts}
          onUpload={() => openImageUpload({ kind: "property" })}
          onSave={saveImageMetadata}
          onDelete={deleteImage}
          onAltDraft={(id, value) => (imageAltDrafts[id] = value)}
        />
      </Card>
    {/if}

    <div class="space-y-3">
      {#each roomTypes as type (type.id)}
        <Card title={`${type.name} images`}>
          <ImageGallery
            images={imagesByRoomType[type.id] ?? []}
            target={{ kind: "roomType", roomTypeId: type.id }}
            altDrafts={imageAltDrafts}
            onUpload={() =>
              openImageUpload({ kind: "roomType", roomTypeId: type.id })}
            onSave={saveImageMetadata}
            onDelete={deleteImage}
            onAltDraft={(id, value) => (imageAltDrafts[id] = value)}
          />
        </Card>
      {:else}
        <Card>
          <Empty
            title="No room types"
            description="Add room types from the Room Types page to manage their images."
          />
        </Card>
      {/each}
    </div>
  </div>
{/if}
