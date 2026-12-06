<!--
  src/routes/catalog/services/+page.svelte
  Extra services guests can add to bookings.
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
  import { toast } from "$lib/components/ui/toast.svelte";
  import {
    centsToShillings,
    formatMoney,
    shillingsToCents,
  } from "$lib/ui/status";
  import { Pencil, Plus, RefreshCw, RotateCcw, Trash2 } from "lucide-svelte";

  type Service = {
    id: number;
    name: string;
    description: string | null;
    priceCents: number;
    isActive: boolean;
  };

  let services = $state<Service[]>([]);
  let loading = $state(true);
  let saving = $state(false);
  let error = $state("");

  let formOpen = $state(false);
  let editingServiceId = $state<number | null>(null);
  let serviceForm = $state({
    name: "",
    description: "",
    priceShillings: 0,
    isActive: true,
  });

  let q = $state("");
  let confirmArchive = $state<Service | null>(null);
  let archiveBusy = $state(false);

  const filteredServices = $derived.by(() => {
    const term = q.trim().toLowerCase();
    if (!term) return services;
    return services.filter((service) =>
      [service.name, service.description ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(term),
    );
  });

  async function load() {
    const propertyId = workspace.currentId;
    if (propertyId === null) return;
    loading = true;
    error = "";
    try {
      const result = await api.get<{ data: Service[] }>(
        `/properties/${propertyId}/services`,
      );
      services = result.data;
    } catch (err) {
      error =
        err instanceof ApiError ? err.message : "Services could not be loaded.";
      toast.error("Could not load services", error);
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

  function openService(service?: Service) {
    editingServiceId = service?.id ?? null;
    serviceForm = service
      ? {
          name: service.name,
          description: service.description ?? "",
          priceShillings: centsToShillings(service.priceCents),
          isActive: service.isActive,
        }
      : { name: "", description: "", priceShillings: 0, isActive: true };
    formOpen = true;
  }

  function closeForm() {
    formOpen = false;
    editingServiceId = null;
  }

  async function saveService() {
    const propertyId = workspace.currentId;
    const priceCents = shillingsToCents(serviceForm.priceShillings);
    if (
      propertyId === null ||
      !serviceForm.name.trim() ||
      !Number.isFinite(serviceForm.priceShillings) ||
      priceCents < 0 ||
      priceCents > 100_000_000
    ) {
      toast.error("Enter a service name and a valid price in shillings.");
      return;
    }
    saving = true;
    try {
      const payload = {
        name: serviceForm.name.trim(),
        description:
          serviceForm.description.trim() ||
          (editingServiceId !== null ? null : undefined),
        priceCents,
        isActive: serviceForm.isActive,
      };
      if (editingServiceId === null) {
        await api.post(`/properties/${propertyId}/services`, payload);
        toast.success("Service created");
      } else {
        await api.patch(
          `/properties/${propertyId}/services/${editingServiceId}`,
          payload,
        );
        toast.success("Service updated");
      }
      closeForm();
      await load();
    } catch (err) {
      toast.error(
        "Could not save service",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      saving = false;
    }
  }

  function requestArchiveService(service: Service) {
    if (!service.isActive) {
      void restoreService(service);
      return;
    }
    confirmArchive = service;
  }

  async function restoreService(service: Service) {
    const propertyId = workspace.currentId;
    if (propertyId === null) return;
    try {
      await api.patch(`/properties/${propertyId}/services/${service.id}`, {
        isActive: true,
      });
      toast.success("Service restored", service.name);
      await load();
    } catch (err) {
      toast.error(
        "Could not restore service",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    }
  }

  async function archiveService() {
    const service = confirmArchive;
    const propertyId = workspace.currentId;
    if (service === null || propertyId === null) return;
    archiveBusy = true;
    try {
      await api.delete(`/properties/${propertyId}/services/${service.id}`);
      toast.success("Service archived", service.name);
      confirmArchive = null;
      await load();
    } catch (err) {
      toast.error(
        "Could not archive service",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      archiveBusy = false;
    }
  }
</script>

<PageHeader
  title="Services"
  description="Manage extra services and add-ons guests can include in a booking."
>
  {#snippet actions()}
    {#if workspace.currentId}
      <div class="flex items-center gap-2">
        <Button
          variant="secondary"
          onclick={() => void load()}
          disabled={loading}
          title="Refresh services"
        >
          <RefreshCw class="size-4 {loading ? 'animate-spin' : ''}" />
          <span class="sr-only">Refresh</span>
        </Button>
        <Button onclick={() => openService()}>
          <Plus class="mr-1.5 size-4" />
          Add service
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
        placeholder="Search services…"
        label="Search services"
        class="sm:max-w-xs"
      />
      {#if q}
        <p class="text-xs text-ink-muted">
          {filteredServices.length} of {services.length} shown
        </p>
      {/if}
    </div>

    {#if error}
      <div class="panel p-6 text-sm text-error">{error}</div>
    {:else if loading && services.length === 0}
      <div class="panel p-6 text-center text-sm text-ink-muted">
        Loading services…
      </div>
    {:else if services.length === 0}
      <Card>
        <Empty
          title="No services"
          description="Add services guests can include in a booking."
        />
      </Card>
    {:else if filteredServices.length === 0}
      <div class="panel">
        <Empty
          title="No services match your search"
          description="Try a different name or clear the search."
        />
      </div>
    {:else}
      <Table
        label="Services"
        minWidth="44rem"
        columns={[
          { key: "service", label: "Service" },
          { key: "price", label: "Price", align: "right" },
          { key: "status", label: "Status" },
          { key: "actions", label: "Actions", align: "right" },
        ]}
        rows={filteredServices}
      >
        {#snippet row(service)}
          <td class="px-4 py-3">
            <span class="font-medium text-ink">{service.name}</span>
            {#if service.description}
              <span
                class="mt-0.5 block max-w-lg truncate text-xs text-ink-muted"
              >
                {service.description}
              </span>
            {/if}
          </td>
          <td
            class="px-4 py-3 text-right font-medium text-ink tabular-nums"
            data-numeric
          >
            {formatMoney(service.priceCents)}
          </td>
          <td class="px-4 py-3">
            <Badge tone={service.isActive ? "success" : "neutral"}>
              {service.isActive ? "Active" : "Archived"}
            </Badge>
          </td>
          <td class="px-4 py-3 text-right">
            <div class="flex justify-end gap-1.5 whitespace-nowrap">
              <Button
                size="sm"
                variant="secondary"
                aria-label={`Edit ${service.name}`}
                onclick={() => openService(service)}
              >
                <Pencil class="size-3.5" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`${service.isActive ? "Archive" : "Restore"} ${service.name}`}
                onclick={() => requestArchiveService(service)}
              >
                {#if service.isActive}
                  <Trash2 class="size-3.5 text-error" />
                {:else}
                  <RotateCcw class="size-3.5" />
                {/if}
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
  title={editingServiceId === null ? "Add service" : "Edit service"}
  onclose={closeForm}
  width="max-w-lg"
>
  <form
    class="space-y-3"
    onsubmit={(e) => {
      e.preventDefault();
      void saveService();
    }}
  >
    <div class="grid gap-3 sm:grid-cols-2">
      <Field label="Name" required>
        {#snippet children({ id, describedBy })}
          <Input {id} {describedBy} bind:value={serviceForm.name} />
        {/snippet}
      </Field>
      <Field label="Price (KES)" required>
        {#snippet children({ id, describedBy })}
          <Input
            {id}
            {describedBy}
            type="number"
            min="0"
            step="0.01"
            bind:value={serviceForm.priceShillings}
          />
        {/snippet}
      </Field>
      <div class="sm:col-span-2">
        <Field label="Description">
          {#snippet children({ id, describedBy })}
            <Input {id} {describedBy} bind:value={serviceForm.description} />
          {/snippet}
        </Field>
      </div>
    </div>
    <label class="flex items-center gap-2 text-sm text-ink">
      <input type="checkbox" bind:checked={serviceForm.isActive} />
      Available for new bookings
    </label>
    <div class="flex justify-end gap-2 pt-2">
      <Button variant="secondary" onclick={closeForm} disabled={saving}
        >Cancel</Button
      >
      <Button type="submit" loading={saving} disabled={saving}>
        {editingServiceId === null ? "Create service" : "Save changes"}
      </Button>
    </div>
  </form>
</Modal>

<ConfirmDialog
  open={confirmArchive !== null}
  title="Archive service"
  description={`Archive “${confirmArchive?.name ?? ""}”? It will no longer be offered for new bookings, but existing bookings keep it.`}
  confirmLabel="Archive service"
  loading={archiveBusy}
  onconfirm={() => void archiveService()}
  oncancel={() => (confirmArchive = null)}
/>
