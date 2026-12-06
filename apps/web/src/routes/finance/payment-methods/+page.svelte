<!--
  src/routes/finance/payment-methods/+page.svelte
  Configure property payment methods shown to guests and staff.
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
  import { Pencil, Plus, RefreshCw, Trash2 } from "lucide-svelte";

  type PaymentOption = {
    id: number;
    kind: string;
    label: string;
    accountNumber: string | null;
    accountName: string | null;
    instructions: string | null;
    sortOrder: number;
    isActive: boolean;
  };

  let paymentOptions = $state<PaymentOption[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);

  let editorOpen = $state(false);
  let editingPaymentOptionId = $state<number | null>(null);
  let paymentOptionForm = $state({
    kind: "mpesa_till",
    label: "",
    accountNumber: "",
    accountName: "",
    instructions: "",
    sortOrder: 0,
    isActive: true,
  });
  let paymentOptionBusy = $state(false);

  let q = $state("");
  let confirmArchive = $state<PaymentOption | null>(null);
  let archiveBusy = $state(false);

  const filteredPaymentOptions = $derived.by(() => {
    const term = q.trim().toLowerCase();
    if (!term) return paymentOptions;
    return paymentOptions.filter((option) =>
      [
        option.label,
        option.kind.replace(/_/g, " "),
        option.accountNumber ?? "",
        option.accountName ?? "",
        option.instructions ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(term),
    );
  });

  const canManagePaymentOptions = $derived(
    session.isAdmin || workspace.current?.role === "owner",
  );

  async function loadPaymentOptions() {
    const propertyId = workspace.currentId;
    if (propertyId === null) {
      paymentOptions = [];
      return;
    }
    loading = true;
    error = null;
    try {
      const result = await api.get<{ data: PaymentOption[] }>(
        `/properties/${propertyId}/payment-options`,
      );
      paymentOptions = result.data;
    } catch (err) {
      error =
        err instanceof ApiError
          ? err.message
          : "Could not load payment options.";
      toast.error("Could not load payment options", error);
    } finally {
      loading = false;
    }
  }

  function openPaymentOption(option?: PaymentOption) {
    if (paymentOptionBusy) return;
    editingPaymentOptionId = option?.id ?? null;
    editorOpen = true;
    paymentOptionForm = option
      ? {
          kind: option.kind,
          label: option.label,
          accountNumber: option.accountNumber ?? "",
          accountName: option.accountName ?? "",
          instructions: option.instructions ?? "",
          sortOrder: option.sortOrder,
          isActive: option.isActive,
        }
      : {
          kind: "mpesa_till",
          label: "",
          accountNumber: "",
          accountName: "",
          instructions: "",
          sortOrder: 0,
          isActive: true,
        };
  }

  function closeEditor() {
    editingPaymentOptionId = null;
    editorOpen = false;
  }

  async function submitPaymentOption() {
    const propertyId = workspace.currentId;
    if (propertyId === null) return;
    if (!paymentOptionForm.label.trim()) {
      toast.error("Payment option label is required.");
      return;
    }
    if (
      !Number.isInteger(paymentOptionForm.sortOrder) ||
      paymentOptionForm.sortOrder < 0 ||
      paymentOptionForm.sortOrder > 1000
    ) {
      toast.error("Sort order must be a whole number between 0 and 1000.");
      return;
    }

    paymentOptionBusy = true;
    try {
      const payload = {
        ...paymentOptionForm,
        label: paymentOptionForm.label.trim(),
        accountNumber:
          paymentOptionForm.accountNumber.trim() ||
          (editingPaymentOptionId !== null ? null : undefined),
        accountName:
          paymentOptionForm.accountName.trim() ||
          (editingPaymentOptionId !== null ? null : undefined),
        instructions:
          paymentOptionForm.instructions.trim() ||
          (editingPaymentOptionId !== null ? null : undefined),
      };
      if (editingPaymentOptionId !== null) {
        await api.patch(
          `/properties/${propertyId}/payment-options/${editingPaymentOptionId}`,
          payload,
        );
        toast.success("Payment option updated");
      } else {
        await api.post(`/properties/${propertyId}/payment-options`, payload);
        toast.success("Payment option created");
      }
      closeEditor();
      await loadPaymentOptions();
    } catch (err) {
      toast.error(
        "Could not save payment option",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      paymentOptionBusy = false;
    }
  }

  function requestArchivePaymentOption(option: PaymentOption) {
    confirmArchive = option;
  }

  async function archivePaymentOption() {
    const option = confirmArchive;
    const propertyId = workspace.currentId;
    if (option === null || propertyId === null) return;
    archiveBusy = true;
    try {
      await api.delete(
        `/properties/${propertyId}/payment-options/${option.id}`,
      );
      toast.success("Payment option archived", option.label);
      confirmArchive = null;
      await loadPaymentOptions();
    } catch (err) {
      toast.error(
        "Could not archive payment option",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      archiveBusy = false;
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
    if (id !== null && session.isSignedIn) void loadPaymentOptions();
  });
</script>

<PageHeader
  title="Payment Methods"
  description="Configure M-Pesa, bank transfer, and other payment options for this property."
>
  {#snippet actions()}
    {#if workspace.currentId && canManagePaymentOptions}
      <div class="flex items-center gap-2">
        <Button
          variant="secondary"
          onclick={() => void loadPaymentOptions()}
          disabled={loading}
          title="Refresh payment methods"
        >
          <RefreshCw class="size-4 {loading ? 'animate-spin' : ''}" />
          <span class="sr-only">Refresh</span>
        </Button>
        <Button onclick={() => openPaymentOption()}>
          <Plus class="mr-1.5 size-4" />
          Add payment method
        </Button>
      </div>
    {/if}
  {/snippet}
</PageHeader>

{#if !workspace.ready}
  <div class="panel p-6 text-center text-sm text-ink-muted">Loading…</div>
{:else if !workspace.currentId}
  <PropertyRequired />
{:else if !canManagePaymentOptions}
  <Card>
    <Empty
      title="Owner access required"
      description="Only property owners and administrators can manage payment methods."
    />
  </Card>
{:else}
  <div class="space-y-4">
    <div
      class="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <SearchField
        bind:value={q}
        placeholder="Search payment methods…"
        label="Search payment methods"
        class="sm:max-w-xs"
      />
      {#if q}
        <p class="text-xs text-ink-muted">
          {filteredPaymentOptions.length} of {paymentOptions.length} shown
        </p>
      {/if}
    </div>

    {#if error}
      <div class="panel p-6 text-sm text-error">{error}</div>
    {:else if loading && paymentOptions.length === 0}
      <div class="panel p-6 text-center text-sm text-ink-muted">
        Loading payment methods…
      </div>
    {:else if paymentOptions.length === 0}
      <Card>
        <Empty
          title="No payment methods configured"
          description="Add a payment method so guests and staff know how to settle bookings."
        />
      </Card>
    {:else if filteredPaymentOptions.length === 0}
      <div class="panel">
        <Empty
          title="No payment methods match your search"
          description="Try a different label, account or instruction."
        />
      </div>
    {:else}
      <Table
        label="Payment methods"
        minWidth="54rem"
        columns={[
          { key: "method", label: "Method" },
          { key: "account", label: "Account" },
          { key: "instructions", label: "Instructions" },
          { key: "status", label: "Availability" },
          { key: "actions", label: "Actions", align: "right" },
        ]}
        rows={filteredPaymentOptions}
      >
        {#snippet row(option)}
          <td class="px-4 py-3">
            <span class="font-medium text-ink">{option.label}</span>
            <span class="mt-0.5 block text-xs capitalize text-ink-muted">
              {option.kind.replace(/_/g, " ")}
            </span>
          </td>
          <td class="px-4 py-3 text-ink-muted">
            {#if option.accountNumber || option.accountName}
              {option.accountNumber ?? "—"}
              {#if option.accountName}
                <span class="mt-0.5 block text-xs text-ink-faint">
                  {option.accountName}
                </span>
              {/if}
            {:else}
              —
            {/if}
          </td>
          <td class="px-4 py-3 text-ink-muted">
            <span class="block max-w-sm truncate">
              {option.instructions ?? "—"}
            </span>
          </td>
          <td class="px-4 py-3">
            <Badge tone={option.isActive ? "success" : "neutral"}>
              {option.isActive ? "Active" : "Archived"}
            </Badge>
          </td>
          <td class="px-4 py-3 text-right">
            <div class="flex justify-end gap-1.5 whitespace-nowrap">
              <Button
                size="sm"
                variant="secondary"
                onclick={() => openPaymentOption(option)}
                aria-label={`Edit ${option.label}`}
              >
                <Pencil class="size-3.5" />
              </Button>
              {#if option.isActive}
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Archive ${option.label}`}
                  onclick={() => requestArchivePaymentOption(option)}
                >
                  <Trash2 class="size-3.5 text-error" />
                </Button>
              {/if}
            </div>
          </td>
        {/snippet}
      </Table>
    {/if}
  </div>
{/if}

<Modal
  open={editorOpen}
  title={editingPaymentOptionId === null
    ? "Add payment method"
    : "Edit payment method"}
  onclose={() => {
    if (!paymentOptionBusy) closeEditor();
  }}
  width="max-w-2xl"
>
  <form
    class="grid gap-3 sm:grid-cols-2"
    onsubmit={(e) => {
      e.preventDefault();
      void submitPaymentOption();
    }}
  >
    <Field label="Method" required>
      {#snippet children({ id, describedBy })}
        <select
          {id}
          aria-describedby={describedBy}
          class="input w-full"
          bind:value={paymentOptionForm.kind}
        >
          <option value="mpesa_till">M-Pesa Till</option>
          <option value="mpesa_paybill">M-Pesa Paybill</option>
          <option value="mpesa_send_money">M-Pesa Send Money</option>
          <option value="bank_transfer">Bank Transfer</option>
          <option value="other">Other</option>
        </select>
      {/snippet}
    </Field>
    <Field label="Display Label" required>
      {#snippet children({ id, describedBy })}
        <Input {id} {describedBy} bind:value={paymentOptionForm.label} />
      {/snippet}
    </Field>
    <Field label="Account / Till Number">
      {#snippet children({ id, describedBy })}
        <Input
          {id}
          {describedBy}
          bind:value={paymentOptionForm.accountNumber}
        />
      {/snippet}
    </Field>
    <Field label="Account Name">
      {#snippet children({ id, describedBy })}
        <Input {id} {describedBy} bind:value={paymentOptionForm.accountName} />
      {/snippet}
    </Field>
    <Field label="Instructions">
      {#snippet children({ id, describedBy })}
        <Input {id} {describedBy} bind:value={paymentOptionForm.instructions} />
      {/snippet}
    </Field>
    <Field label="Sort Order">
      {#snippet children({ id, describedBy })}
        <Input
          {id}
          {describedBy}
          type="number"
          min="0"
          max="1000"
          bind:value={paymentOptionForm.sortOrder}
        />
      {/snippet}
    </Field>
    <label class="flex items-center gap-2 text-sm text-ink">
      <input type="checkbox" bind:checked={paymentOptionForm.isActive} />
      Available to guests
    </label>

    <div class="sm:col-span-2 flex justify-end gap-2 pt-2">
      <Button
        variant="secondary"
        onclick={closeEditor}
        disabled={paymentOptionBusy}
      >
        Cancel
      </Button>
      <Button
        type="submit"
        loading={paymentOptionBusy}
        disabled={paymentOptionBusy}
      >
        {editingPaymentOptionId === null ? "Create Method" : "Save Changes"}
      </Button>
    </div>
  </form>
</Modal>

<ConfirmDialog
  open={confirmArchive !== null}
  title="Archive payment method"
  description={`Archive “${confirmArchive?.label ?? ""}”? It will no longer be shown to guests or staff.`}
  confirmLabel="Archive method"
  loading={archiveBusy}
  onconfirm={() => void archivePaymentOption()}
  oncancel={() => (confirmArchive = null)}
/>
