<!--
  src/routes/admin/locations/towns/+page.svelte
  Global administrator's management page for Towns.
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
  import SearchableSelect from "$lib/components/ui/SearchableSelect.svelte";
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
  };

  type Town = {
    id: number;
    countyId: number;
    countyName: string;
    countySlug: string;
    name: string;
    slug: string;
    image: string | null;
    description: string | null;
    propertyCount: number;
  };

  let counties = $state<County[]>([]);
  let towns = $state<Town[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let q = $state("");
  let filterCountyId = $state("");

  // Create / Edit modal state
  let modalOpen = $state(false);
  let editing = $state<Town | null>(null);
  let countyId = $state("");
  let name = $state("");
  let description = $state("");
  let image = $state("");
  let formErrors = $state<Record<string, string>>({});
  let busy = $state(false);
  let uploading = $state(false);

  // Delete confirm
  let confirmDelete = $state<Town | null>(null);
  let deleteBusy = $state(false);

  function displayImageUrl(url: string | null): string | null {
    if (!url) return null;
    return url.startsWith("/uploads/")
      ? `/api/v1/uploads/${url.slice("/uploads/".length)}`
      : url;
  }

  const countyOptions = $derived(
    counties.map((c) => ({ value: String(c.id), label: c.name })),
  );

  const filterCountyOptions = $derived([
    { value: "", label: "All counties" },
    ...countyOptions,
  ]);

  const filtered = $derived.by(() => {
    const term = q.trim().toLowerCase();
    return towns.filter((t) => {
      if (filterCountyId && String(t.countyId) !== filterCountyId) return false;
      if (!term) return true;
      return [t.name, t.slug, t.countyName, t.description ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
  });

  async function load() {
    loading = true;
    error = null;
    try {
      const [countiesRes, townsRes] = await Promise.all([
        api.get<{ data: County[] }>("/admin/counties", {
          query: { limit: 100, offset: 0 },
        }),
        api.get<{ data: Town[] }>("/admin/towns", {
          query: { limit: 100, offset: 0 },
        }),
      ]);
      counties = countiesRes.data;
      towns = townsRes.data;
    } catch (err) {
      error = err instanceof ApiError ? err.friendly : "Could not load towns.";
    } finally {
      loading = false;
    }
  }

  function openCreate() {
    editing = null;
    countyId = filterCountyId || (counties[0] ? String(counties[0].id) : "");
    name = "";
    description = "";
    image = "";
    formErrors = {};
    modalOpen = true;
  }

  function openEdit(t: Town) {
    editing = t;
    countyId = String(t.countyId);
    name = t.name;
    description = t.description ?? "";
    image = t.image ?? "";
    formErrors = {};
    modalOpen = true;
  }

  function closeModal() {
    modalOpen = false;
    editing = null;
    formErrors = {};
  }

  async function handleFileUpload(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    uploading = true;
    try {
      const formData = new FormData();
      formData.append("file", file);
      const saved = await api.post<{ url: string }>("/admin/uploads", formData);
      image = saved.url;
      toast.success("Image uploaded");
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.friendly : "Could not upload image",
      );
    } finally {
      uploading = false;
      input.value = "";
    }
  }

  async function submitForm(event: Event) {
    event.preventDefault();
    const errs: Record<string, string> = {};
    if (!countyId) errs.countyId = "County is required";
    if (!name.trim()) errs.name = "Town name is required";
    formErrors = errs;
    if (Object.keys(errs).length > 0) return;

    busy = true;
    try {
      const payload = {
        countyId: Number(countyId),
        name: name.trim(),
        description: description.trim() || null,
        image: image.trim() || null,
      };
      if (editing) {
        const updated = await api.patch<Town>(
          `/admin/towns/${editing.id}`,
          payload,
        );
        towns = towns.map((t) => (t.id === updated.id ? updated : t));
        toast.success(`Updated ${updated.name}`);
      } else {
        const created = await api.post<Town>("/admin/towns", payload);
        towns = [...towns, created].sort(
          (a, b) =>
            a.countyName.localeCompare(b.countyName) ||
            a.name.localeCompare(b.name),
        );
        toast.success(`Created ${created.name}`);
      }
      closeModal();
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.friendly : "Could not save town",
      );
    } finally {
      busy = false;
    }
  }

  async function performDelete() {
    if (!confirmDelete) return;
    deleteBusy = true;
    try {
      await api.delete(`/admin/towns/${confirmDelete.id}`);
      towns = towns.filter((t) => t.id !== confirmDelete!.id);
      toast.success(`Deleted ${confirmDelete.name}`);
      confirmDelete = null;
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.friendly : "Could not delete town",
      );
    } finally {
      deleteBusy = false;
    }
  }

  onMount(() => {
    if (!session.isAdmin) {
      goto("/");
      return;
    }
    load();
  });
</script>

<svelte:head>
  <title>Towns — Location — NeoAMS</title>
</svelte:head>

{#if !session.isAdmin}
  <Alert tone="error" title="Administrator access required">
    Only global administrators can manage towns.
  </Alert>
{:else}
  <PageHeader
    title="Towns"
    description="Manage towns and cities under each county. Slugs are auto-generated and unique."
  >
    {#snippet actions()}
      <Button variant="secondary" size="sm" onclick={load} disabled={loading}>
        <RefreshCw class="size-3.5 {loading ? 'animate-spin' : ''}" />
        Refresh
      </Button>
      <Button size="sm" onclick={openCreate} disabled={counties.length === 0}>
        <Plus class="size-3.5" />
        New Town
      </Button>
    {/snippet}
  </PageHeader>

  {#if error}
    <div class="mb-4">
      <Alert tone="error" title="Could not load towns">{error}</Alert>
    </div>
  {/if}

  {#if !loading && counties.length === 0}
    <div class="mb-4">
      <Alert tone="warning" title="No counties configured">
        Create at least one county in <a
          href="/admin/locations/counties"
          class="underline font-medium">Counties</a
        > before adding towns.
      </Alert>
    </div>
  {/if}

  <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
    <div class="flex flex-wrap items-center gap-3">
      <SearchField
        bind:value={q}
        placeholder="Search towns by name, slug, or county..."
        class="w-full sm:w-72"
      />
      <SearchableSelect
        bind:value={filterCountyId}
        options={filterCountyOptions}
        placeholder="All counties"
        searchPlaceholder="Search counties…"
        clearable
        class="w-48"
      />
    </div>
    <span class="text-xs text-ink-muted tabular-nums">
      {filtered.length} of {towns.length}
      {towns.length === 1 ? "town" : "towns"}
    </span>
  </div>

  {#if loading && towns.length === 0}
    <div class="panel p-6 text-center text-sm text-ink-muted">
      Loading towns…
    </div>
  {:else if towns.length === 0}
    <div class="panel">
      <Empty
        title="No towns yet"
        description="Add towns under a county so properties can be assigned to them."
      >
        {#if counties.length > 0}
          <div class="mt-4">
            <Button size="sm" onclick={openCreate}>
              <Plus class="size-3.5" />
              New Town
            </Button>
          </div>
        {/if}
      </Empty>
    </div>
  {:else if filtered.length === 0}
    <div class="panel">
      <Empty
        title="No towns match your filters"
        description="Try another search term or county."
      />
    </div>
  {:else}
    <Table
      label="Towns"
      minWidth="50rem"
      columns={[
        { key: "town", label: "Town / City" },
        { key: "county", label: "County" },
        { key: "description", label: "Description" },
        { key: "properties", label: "Properties", align: "right" },
        { key: "actions", label: "Actions", align: "right" },
      ]}
      rows={filtered}
    >
      {#snippet row(town)}
        <td class="px-4 py-3">
          <div class="flex items-center gap-3">
            {#if displayImageUrl(town.image)}
              <img
                src={displayImageUrl(town.image)}
                alt={town.name}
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
              <span class="font-medium text-ink">{town.name}</span>
              <span class="mt-0.5 block font-mono text-xs text-ink-faint"
                >/{town.slug}</span
              >
            </div>
          </div>
        </td>
        <td class="px-4 py-3 text-ink-muted">
          <Badge tone="neutral">{town.countyName}</Badge>
        </td>
        <td class="px-4 py-3 text-ink-muted max-w-md">
          <p class="line-clamp-2 text-xs">{town.description ?? "—"}</p>
        </td>
        <td class="px-4 py-3 text-right tabular-nums">
          <Badge tone="neutral">{town.propertyCount}</Badge>
        </td>
        <td class="px-4 py-3 text-right">
          <div class="inline-flex items-center gap-1.5">
            <Button variant="ghost" size="sm" onclick={() => openEdit(town)}>
              <Pencil class="size-3.5" />
              Edit
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onclick={() => (confirmDelete = town)}
              disabled={town.propertyCount > 0}
              title={town.propertyCount > 0
                ? "Cannot delete town with properties"
                : "Delete town"}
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
    title={editing ? `Edit ${editing.name}` : "New Town"}
    onclose={closeModal}
  >
    <p class="mb-3 text-xs text-ink-muted">
      {editing
        ? `Slug: /${editing.slug}`
        : "Slug will be auto-generated and guaranteed unique."}
    </p>
    <form class="space-y-4" onsubmit={submitForm}>
      <Field label="County" error={formErrors.countyId} required>
        {#snippet children({ id, describedBy, invalid })}
          <SearchableSelect
            {id}
            {describedBy}
            bind:value={countyId}
            options={countyOptions}
            placeholder="Select a county"
            searchPlaceholder="Search counties…"
            required
            error={invalid ? formErrors.countyId : null}
          />
        {/snippet}
      </Field>

      <Field label="Town Name" error={formErrors.name} required>
        {#snippet children({ id, describedBy, invalid })}
          <Input
            {id}
            {describedBy}
            bind:value={name}
            placeholder="e.g. Karen"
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
            placeholder="Short description of this town..."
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
                class="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-sunken"
              >
                <Upload class="size-3.5" />
                {uploading ? "Uploading..." : "Upload"}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  class="hidden"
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
        <Button variant="secondary" onclick={closeModal} disabled={busy}
          >Cancel</Button
        >
        <Button type="submit" loading={busy} disabled={busy}>
          {editing ? "Save Changes" : "Create Town"}
        </Button>
      </div>
    </form>
  </Modal>

  <ConfirmDialog
    open={confirmDelete !== null}
    title="Delete Town"
    description={`Are you sure you want to delete "${confirmDelete?.name}"? This action cannot be undone.`}
    confirmLabel="Delete"
    tone="danger"
    loading={deleteBusy}
    onconfirm={performDelete}
    oncancel={() => (confirmDelete = null)}
  />
{/if}
