<!--
  src/routes/admin/locations/counties/+page.svelte
  Global administrator's management page for Counties.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { goto } from "$app/navigation";
  import { api, ApiError } from "$lib/api/client";
  import { session } from "$lib/api/session.svelte";
  import PageHeader from "$lib/components/shell/PageHeader.svelte";
  import Alert from "$lib/components/ui/Alert.svelte";
  import Badge from "$lib/components/ui/Badge.svelte";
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
    Plus,
    Pencil,
    Trash2,
    RefreshCw,
    Upload,
    MapPin,
  } from "lucide-svelte";

  type County = {
    id: number;
    name: string;
    slug: string;
    image: string | null;
    description: string | null;
    townCount: number;
    propertyCount: number;
  };

  let counties = $state<County[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let q = $state("");

  // Create / Edit modal state
  let modalOpen = $state(false);
  let editing = $state<County | null>(null);
  let name = $state("");
  let description = $state("");
  let image = $state("");
  let formErrors = $state<Record<string, string>>({});
  let busy = $state(false);
  let uploading = $state(false);
  let formSession = 0;

  // Delete confirm
  let confirmDelete = $state<County | null>(null);
  let deleteBusy = $state(false);

  function displayImageUrl(url: string | null): string | null {
    if (!url) return null;
    return url.startsWith("/uploads/")
      ? `/api/v1/uploads/${url.slice("/uploads/".length)}`
      : url;
  }

  const filtered = $derived.by(() => {
    const term = q.trim().toLowerCase();
    if (!term) return counties;
    return counties.filter((c) =>
      [c.name, c.slug, c.description ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(term),
    );
  });

  async function loadAll<T>(path: string): Promise<T[]> {
    const limit = 100;
    const all: T[] = [];
    let offset = 0;
    while (true) {
      const page = await api.get<{
        data: T[];
        meta?: { total?: number };
      }>(path, { query: { limit, offset } });
      all.push(...page.data);
      const total = page.meta?.total ?? all.length;
      if (all.length >= total || page.data.length === 0) return all;
      offset += page.data.length;
    }
  }

  async function load() {
    loading = true;
    error = null;
    try {
      counties = await loadAll<County>("/admin/counties");
    } catch (err) {
      error =
        err instanceof ApiError ? err.friendly : "Could not load counties.";
    } finally {
      loading = false;
    }
  }

  function openCreate() {
    formSession += 1;
    uploading = false;
    editing = null;
    name = "";
    description = "";
    image = "";
    formErrors = {};
    modalOpen = true;
  }

  function openEdit(c: County) {
    formSession += 1;
    uploading = false;
    editing = c;
    name = c.name;
    description = c.description ?? "";
    image = c.image ?? "";
    formErrors = {};
    modalOpen = true;
  }

  function closeModal(force = false) {
    if (busy && !force) return;
    formSession += 1;
    uploading = false;
    modalOpen = false;
    editing = null;
    formErrors = {};
  }

  async function handleFileUpload(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const sessionAtUpload = formSession;
    uploading = true;
    try {
      const formData = new FormData();
      formData.append("file", file);
      const saved = await api.post<{ url: string }>("/admin/uploads", formData);
      if (sessionAtUpload !== formSession) return;
      image = saved.url;
      toast.success("Image uploaded");
    } catch (err) {
      if (sessionAtUpload !== formSession) return;
      toast.error(
        err instanceof ApiError ? err.friendly : "Could not upload image",
      );
    } finally {
      if (sessionAtUpload === formSession) uploading = false;
      input.value = "";
    }
  }

  async function submitForm(event: Event) {
    event.preventDefault();
    if (uploading) return;
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = "County name is required";
    formErrors = errs;
    if (Object.keys(errs).length > 0) return;

    const sessionAtSubmit = formSession;
    busy = true;
    try {
      const payload = {
        name: name.trim(),
        description: description.trim() || null,
        image: image.trim() || null,
      };
      if (editing) {
        const updated = await api.patch<County>(
          `/admin/counties/${editing.id}`,
          payload,
        );
        counties = counties.map((c) => (c.id === updated.id ? updated : c));
        toast.success(`Updated ${updated.name}`);
      } else {
        const created = await api.post<County>("/admin/counties", payload);
        counties = [...counties, created].sort((a, b) =>
          a.name.localeCompare(b.name),
        );
        toast.success(`Created ${created.name}`);
      }
      if (sessionAtSubmit === formSession) {
        busy = false;
        closeModal();
      }
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.friendly : "Could not save county",
      );
    } finally {
      busy = false;
    }
  }

  async function performDelete() {
    if (!confirmDelete) return;
    deleteBusy = true;
    try {
      await api.delete(`/admin/counties/${confirmDelete.id}`);
      counties = counties.filter((c) => c.id !== confirmDelete!.id);
      toast.success(`Deleted ${confirmDelete.name}`);
      confirmDelete = null;
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.friendly : "Could not delete county",
      );
    } finally {
      deleteBusy = false;
    }
  }

  onMount(async () => {
    await session.load();
    if (!session.isAdmin) {
      await goto("/");
      return;
    }
    await load();
  });
</script>

<svelte:head>
  <title>Counties — Location — NeoAMS</title>
</svelte:head>

{#if !session.isAdmin}
  <Alert tone="error" title="Administrator access required">
    Only global administrators can manage counties.
  </Alert>
{:else}
  <PageHeader
    title="Counties"
    description="Manage counties and regions. Slugs are auto-generated and unique."
  >
    {#snippet actions()}
      <Button variant="secondary" size="sm" onclick={load} disabled={loading}>
        <RefreshCw class="size-3.5 {loading ? 'animate-spin' : ''}" />
        Refresh
      </Button>
      <Button size="sm" onclick={openCreate} disabled={loading}>
        <Plus class="size-3.5" />
        New County
      </Button>
    {/snippet}
  </PageHeader>

  {#if error}
    <div class="mb-4">
      <Alert tone="error" title="Could not load counties">{error}</Alert>
    </div>
  {/if}

  <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
    <SearchField
      bind:value={q}
      placeholder="Search counties by name or slug..."
      class="w-full sm:w-80"
    />
    <span class="text-xs text-ink-muted tabular-nums">
      {filtered.length} of {counties.length}
      {counties.length === 1 ? "county" : "counties"}
    </span>
  </div>

  {#if loading && counties.length === 0}
    <div class="panel p-6 text-center text-sm text-ink-muted">
      Loading counties…
    </div>
  {:else if counties.length === 0}
    <div class="panel">
      <Empty
        title="No counties yet"
        description="Add a county before creating towns and assigning properties."
      >
        <div class="mt-4">
          <Button size="sm" onclick={openCreate}>
            <Plus class="size-3.5" />
            New County
          </Button>
        </div>
      </Empty>
    </div>
  {:else if filtered.length === 0}
    <div class="panel">
      <Empty
        title="No counties match your search"
        description="Try another search term."
      />
    </div>
  {:else}
    <Table
      label="Counties"
      minWidth="48rem"
      columns={[
        { key: "county", label: "County" },
        { key: "description", label: "Description" },
        { key: "towns", label: "Towns", align: "right" },
        { key: "properties", label: "Properties", align: "right" },
        { key: "actions", label: "Actions", align: "right" },
      ]}
      rows={filtered}
    >
      {#snippet row(county)}
        <td class="px-4 py-3">
          <div class="flex items-center gap-3">
            {#if displayImageUrl(county.image)}
              <img
                src={displayImageUrl(county.image)}
                alt={county.name}
                class="size-10 rounded-md object-cover border border-line bg-surface-sunken shrink-0"
              />
            {:else}
              <div
                class="size-10 rounded-md border border-line bg-surface-sunken flex items-center justify-center text-ink-faint shrink-0"
              >
                <MapPin class="size-4" />
              </div>
            {/if}
            <div>
              <span class="font-medium text-ink">{county.name}</span>
              <span class="mt-0.5 block font-mono text-xs text-ink-faint"
                >/{county.slug}</span
              >
            </div>
          </div>
        </td>
        <td class="px-4 py-3 text-ink-muted max-w-md">
          <p class="line-clamp-2 text-xs">{county.description ?? "—"}</p>
        </td>
        <td class="px-4 py-3 text-right tabular-nums">
          <Badge tone="neutral">{county.townCount}</Badge>
        </td>
        <td class="px-4 py-3 text-right tabular-nums">
          <Badge tone="neutral">{county.propertyCount}</Badge>
        </td>
        <td class="px-4 py-3 text-right">
          <div class="inline-flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              onclick={() => openEdit(county)}
              disabled={loading}
            >
              <Pencil class="size-3.5" />
              Edit
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onclick={() => (confirmDelete = county)}
              disabled={loading ||
                county.townCount > 0 ||
                county.propertyCount > 0}
              title={county.townCount > 0 || county.propertyCount > 0
                ? "Cannot delete county with towns or properties"
                : "Delete county"}
            >
              <Trash2 class="size-3.5 text-error" />
            </Button>
          </div>
        </td>
      {/snippet}
    </Table>
  {/if}

  <Modal
    open={modalOpen}
    title={editing ? `Edit ${editing.name}` : "New County"}
    onclose={() => closeModal()}
  >
    <p class="mb-3 text-xs text-ink-muted">
      {editing
        ? `Slug: /${editing.slug}`
        : "Slug will be auto-generated and guaranteed unique."}
    </p>
    <form class="space-y-4" onsubmit={submitForm}>
      <Field label="County Name" error={formErrors.name} required>
        {#snippet children({ id, describedBy, invalid })}
          <Input
            {id}
            {describedBy}
            bind:value={name}
            placeholder="e.g. Nairobi"
            error={invalid ? formErrors.name : null}
          />
        {/snippet}
      </Field>

      <Field label="Description">
        {#snippet children({ id, describedBy })}
          <textarea
            {id}
            aria-describedby={describedBy}
            bind:value={description}
            rows="3"
            placeholder="Short description of this county or region..."
            class="w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
          ></textarea>
        {/snippet}
      </Field>

      <Field label="Image" hint="Upload an image or paste an image URL">
        {#snippet children({ id, describedBy })}
          <div class="space-y-2">
            <div class="flex gap-2">
              <Input
                {id}
                {describedBy}
                bind:value={image}
                placeholder="/uploads/... or https://..."
                class="flex-1"
              />
              <label
                class="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-sunken focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent"
              >
                <Upload class="size-3.5" />
                {uploading ? "Uploading..." : "Upload"}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  class="sr-only"
                  disabled={uploading}
                  onchange={handleFileUpload}
                />
              </label>
            </div>
            {#if displayImageUrl(image.trim() || null)}
              <img
                src={displayImageUrl(image.trim() || null)}
                alt="Preview"
                class="h-24 w-40 rounded-md border border-line object-cover bg-surface-sunken"
              />
            {/if}
          </div>
        {/snippet}
      </Field>

      <div class="flex justify-end gap-2 pt-2">
        <Button variant="secondary" onclick={() => closeModal()} disabled={busy}
          >Cancel</Button
        >
        <Button type="submit" loading={busy} disabled={busy || uploading}>
          {editing ? "Save Changes" : "Create County"}
        </Button>
      </div>
    </form>
  </Modal>

  <ConfirmDialog
    open={confirmDelete !== null}
    title="Delete County"
    description={`Are you sure you want to delete "${confirmDelete?.name}"? This action cannot be undone.`}
    confirmLabel="Delete"
    tone="danger"
    loading={deleteBusy}
    onconfirm={performDelete}
    oncancel={() => (confirmDelete = null)}
  />
{/if}
