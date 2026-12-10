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
  import ConfirmDialog from "$lib/components/ui/ConfirmDialog.svelte";
  import Empty from "$lib/components/ui/Empty.svelte";
  import Field from "$lib/components/ui/Field.svelte";
  import Input from "$lib/components/ui/Input.svelte";
  import Modal from "$lib/components/ui/Modal.svelte";
  import SearchField from "$lib/components/ui/SearchField.svelte";
  import ImageGallery from "$lib/components/catalog/ImageGallery.svelte";
  import { toast } from "$lib/components/ui/toast.svelte";
  import { RefreshCw } from "lucide-svelte";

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
  let imageFileError = $state("");
  let imageDragOver = $state(false);
  let imagePreviewUrl = $state("");
  let imageAltText = $state("");
  let imageIsPrimary = $state(false);

  let q = $state("");
  let pendingDelete = $state<{
    target: ImageTarget;
    image: ManagedImage;
  } | null>(null);
  let deleteBusy = $state(false);

  const filteredPropertyImages = $derived.by(() => {
    const term = q.trim().toLowerCase();
    if (!term) return propertyImages;
    return propertyImages.filter((image) =>
      (image.altText ?? "").toLowerCase().includes(term),
    );
  });

  const filteredRoomTypes = $derived.by(() => {
    const term = q.trim().toLowerCase();
    if (!term) return roomTypes;
    return roomTypes.filter((type) => {
      if (type.name.toLowerCase().includes(term)) return true;
      return (imagesByRoomType[type.id] ?? []).some((image) =>
        (image.altText ?? "").toLowerCase().includes(term),
      );
    });
  });

  function imagesForRoomType(type: RoomType): ManagedImage[] {
    const images = imagesByRoomType[type.id] ?? [];
    const term = q.trim().toLowerCase();
    if (!term || type.name.toLowerCase().includes(term)) return images;
    return images.filter((image) =>
      (image.altText ?? "").toLowerCase().includes(term),
    );
  }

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
    if (imagePreviewUrl.startsWith("blob:"))
      URL.revokeObjectURL(imagePreviewUrl);
    imageTarget = target;
    imageFile = null;
    imagePreviewUrl = "";
    imageFileError = "";
    imageDragOver = false;
    imageAltText = "";
    imageIsPrimary = false;
    uploadOpen = true;
  }

  function selectImageFile(file: File | null) {
    if (imagePreviewUrl.startsWith("blob:"))
      URL.revokeObjectURL(imagePreviewUrl);
    imagePreviewUrl = "";
    imageFileError = "";
    if (!file) {
      imageFile = null;
      return;
    }
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      imageFileError = "Choose a JPEG, PNG, or WebP image.";
      imageFile = null;
      return;
    }
    if (file.size === 0 || file.size > 5 * 1024 * 1024) {
      imageFileError = "The image must be non-empty and no larger than 5 MB.";
      imageFile = null;
      return;
    }
    imageFile = file;
    imagePreviewUrl = URL.createObjectURL(file);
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

  function requestDeleteImage(target: ImageTarget, image: ManagedImage) {
    pendingDelete = { target, image };
  }

  async function deleteImage() {
    const pending = pendingDelete;
    if (pending === null) return;
    deleteBusy = true;
    try {
      await api.delete(imageRecordPath(pending.target, pending.image.id));
      toast.success("Image deleted");
      pendingDelete = null;
      await load();
    } catch (err) {
      toast.error(
        "Could not delete image",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      deleteBusy = false;
    }
  }

  async function uploadImage() {
    const file = imageFile;
    const target = imageTarget;
    if (!file || !target) {
      toast.error("Choose an image file to upload.");
      return;
    }
    const propertyId = workspace.currentId;
    if (propertyId === null) {
      toast.error("Select a property first.");
      return;
    }
    const altText = imageAltText.trim();
    const isPrimary = imageIsPrimary;
    const formData = new FormData();
    formData.append("file", file);
    saving = true;
    let uploaded: { filename: string; url: string } | null = null;
    try {
      uploaded = await api.post<{ filename: string; url: string }>(
        `/properties/${propertyId}/uploads`,
        formData,
      );
      try {
        const endpoint =
          target.kind === "property"
            ? `/properties/${propertyId}/images`
            : `/properties/${propertyId}/room-types/${target.roomTypeId}/images`;
        await api.post(endpoint, {
          imageUrl: uploaded.url,
          altText: altText || undefined,
          isPrimary,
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
>
  {#snippet actions()}
    {#if workspace.currentId && canManageProperty}
      <Button
        variant="secondary"
        onclick={() => void load()}
        disabled={loading}
        title="Refresh images"
      >
        <RefreshCw class="size-4 {loading ? 'animate-spin' : ''}" />
        <span class="sr-only">Refresh</span>
      </Button>
    {/if}
  {/snippet}
</PageHeader>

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
    <SearchField
      bind:value={q}
      placeholder="Search images by room type or alt text…"
      label="Search images"
      class="sm:max-w-sm"
    />

    {#if canManageProperty}
      <Card
        title="Property images"
        description="These images represent the property in guest-facing views."
      >
        <ImageGallery
          images={filteredPropertyImages}
          target={{ kind: "property" }}
          altDrafts={imageAltDrafts}
          onUpload={() => openImageUpload({ kind: "property" })}
          onSave={saveImageMetadata}
          onDelete={requestDeleteImage}
          onAltDraft={(id, value) => (imageAltDrafts[id] = value)}
        />
      </Card>
    {/if}

    <div class="space-y-3">
      {#each filteredRoomTypes as type (type.id)}
        <Card title={`${type.name} images`}>
          <ImageGallery
            images={imagesForRoomType(type)}
            target={{ kind: "roomType", roomTypeId: type.id }}
            altDrafts={imageAltDrafts}
            onUpload={() =>
              openImageUpload({ kind: "roomType", roomTypeId: type.id })}
            onSave={saveImageMetadata}
            onDelete={requestDeleteImage}
            onAltDraft={(id, value) => (imageAltDrafts[id] = value)}
          />
        </Card>
      {:else}
        <Card>
          <Empty
            title={q
              ? filteredPropertyImages.length > 0
                ? "No room types match your search"
                : "No images match your search"
              : "No room types"}
            description={q
              ? "Try a different room type or alt text."
              : "Add room types from the Room Types page to manage their images."}
          />
        </Card>
      {/each}
    </div>
  </div>
{/if}

<Modal
  open={uploadOpen}
  title={`Upload image — ${uploadTargetLabel}`}
  onclose={() => {
    if (!saving) closeUpload();
  }}
  width="max-w-lg"
>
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
          <label
            for={id}
            aria-describedby={describedBy}
            class="flex min-h-36 w-full cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-line bg-surface-muted px-5 py-6 text-center transition-colors hover:border-ink hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink {imageDragOver
              ? 'border-ink bg-surface'
              : ''}"
            ondragover={(event) => {
              event.preventDefault();
              imageDragOver = true;
            }}
            ondragleave={() => (imageDragOver = false)}
            ondrop={(event) => {
              event.preventDefault();
              imageDragOver = false;
              selectImageFile(event.dataTransfer?.files?.[0] ?? null);
            }}
          >
            <span class="text-sm font-semibold text-ink"
              >{imageFile
                ? "Image selected"
                : "Drop an image here or click to browse"}</span
            >
            <span class="mt-1 text-xs text-ink-muted"
              >JPEG, PNG, or WebP · up to 5 MB</span
            >
            {#if imageFile}<span
                class="mt-2 max-w-full truncate text-xs text-ink"
                >{imageFile.name}</span
              >{/if}
            {#if imagePreviewUrl}<img
                src={imagePreviewUrl}
                alt="Preview"
                class="mt-3 max-h-32 max-w-full rounded-md object-contain"
              />{/if}
          </label>
          <input
            {id}
            aria-describedby={describedBy}
            class="sr-only"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            required
            onchange={(event) =>
              selectImageFile(event.currentTarget.files?.[0] ?? null)}
          />
          {#if imageFileError}<p class="mt-1 text-xs text-error" role="alert">
              {imageFileError}
            </p>{/if}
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
      <Button type="submit" loading={saving} disabled={saving || !imageFile}
        >Upload</Button
      >
    </div>
  </form>
</Modal>

<ConfirmDialog
  open={pendingDelete !== null}
  title="Delete image"
  description="Delete this image? The file will be removed from the property or room type."
  confirmLabel="Delete image"
  loading={deleteBusy}
  onconfirm={() => void deleteImage()}
  oncancel={() => (pendingDelete = null)}
/>
