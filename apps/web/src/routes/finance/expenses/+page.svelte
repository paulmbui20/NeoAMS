<!--
  src/routes/finance/expenses/+page.svelte
  Operational expenses for the property.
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
  import Empty from "$lib/components/ui/Empty.svelte";
  import Field from "$lib/components/ui/Field.svelte";
  import Input from "$lib/components/ui/Input.svelte";
  import Select from "$lib/components/ui/Select.svelte";
  import { toast } from "$lib/components/ui/toast.svelte";
  import {
    centsToShillings,
    formatDate,
    formatMoney,
    shillingsToCents,
  } from "$lib/ui/status";
  import { createDraft } from "$lib/utils/draft";
  import { Plus, Pencil } from "lucide-svelte";

  type Expense = {
    id: number;
    categoryId: number;
    categoryName: string;
    description: string;
    amountCents: number;
    paymentMethod: string | null;
    reference: string | null;
    expenseDate: string;
    notes?: string | null;
  };

  type ExpenseCategory = {
    id: number;
    name: string;
    description: string | null;
  };

  type ExpenseDraft = {
    categoryId: string;
    description: string;
    amountShillings: number;
    paymentMethod: string;
    reference: string;
    expenseDate: string;
    notes: string;
  };

  const expenseDraft = createDraft<ExpenseDraft>("expense-new");

  const today = new Date();
  const monthStart = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1),
  )
    .toISOString()
    .slice(0, 10);
  const todayString = today.toISOString().slice(0, 10);

  let from = $state(monthStart);
  let to = $state(todayString);

  let expenses = $state<Expense[]>([]);
  let expenseTotal = $state(0);
  let expenseCategories = $state<ExpenseCategory[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);

  // Inline Add Expense form state
  let addingExpense = $state(false);
  let expenseForm = $state<ExpenseDraft>({
    categoryId: "",
    description: "",
    amountShillings: 1000,
    paymentMethod: "mpesa",
    reference: "",
    expenseDate: todayString,
    notes: "",
  });
  let expenseBusy = $state(false);
  let expenseErrors = $state<Record<string, string>>({});
  let hasRestoredExpenseDraft = $state(false);

  // Inline Edit Expense form state
  let editingExpense = $state<Expense | null>(null);
  let editExpenseForm = $state({
    categoryId: "",
    description: "",
    amountShillings: 0,
    paymentMethod: "mpesa",
    reference: "",
    expenseDate: todayString,
  });
  let editExpenseBusy = $state(false);

  const paymentMethodOptions = [
    { value: "mpesa", label: "M-PESA" },
    { value: "cash", label: "Cash" },
    { value: "card", label: "Card" },
    { value: "bank_transfer", label: "Bank Transfer" },
    { value: "airtel_money", label: "Airtel Money" },
    { value: "other", label: "Other" },
  ];

  async function load() {
    const propertyId = workspace.currentId;
    if (propertyId === null) {
      expenses = [];
      expenseTotal = 0;
      return;
    }
    if (from && to && from > to) {
      error = "The start date must be on or before the end date.";
      expenses = [];
      expenseTotal = 0;
      return;
    }
    loading = true;
    error = null;
    try {
      const expenseResult = await api.get<{
        data: Expense[];
        meta: { total: number };
      }>(`/properties/${propertyId}/expenses`, {
        query: { from, to, limit: 50, offset: 0 },
      });
      expenses = expenseResult.data;
      expenseTotal = expenseResult.meta.total;
    } catch (err) {
      error =
        err instanceof ApiError ? err.message : "Expenses could not be loaded.";
      expenses = [];
      expenseTotal = 0;
    } finally {
      loading = false;
    }
  }

  async function loadCategories() {
    const propertyId = workspace.currentId;
    if (propertyId === null) return;
    try {
      const result = await api.get<{ data: ExpenseCategory[] }>(
        `/properties/${propertyId}/expense-categories`,
      );
      expenseCategories = result.data;
    } catch (err) {
      toast.error(
        "Could not load expense categories",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    }
  }

  function openAddExpense() {
    void loadCategories();
    editingExpense = null;
    const saved = expenseDraft.load();
    if (saved) {
      const oldAmountCents = (saved as ExpenseDraft & { amountCents?: number })
        .amountCents;
      expenseForm = {
        ...saved,
        amountShillings:
          Number.isFinite(saved.amountShillings) &&
          saved.amountShillings !== undefined
            ? saved.amountShillings
            : centsToShillings(oldAmountCents ?? 100000),
      };
      hasRestoredExpenseDraft = true;
    } else {
      expenseForm = {
        categoryId: expenseCategories[0] ? String(expenseCategories[0].id) : "",
        description: "",
        amountShillings: 1000,
        paymentMethod: "mpesa",
        reference: "",
        expenseDate: todayString,
        notes: "",
      };
      hasRestoredExpenseDraft = false;
    }
    expenseErrors = {};
    addingExpense = true;
  }

  function saveExpenseProgress() {
    expenseDraft.save(expenseForm);
  }

  function discardExpenseDraft() {
    expenseDraft.clear();
    hasRestoredExpenseDraft = false;
    expenseForm = {
      categoryId: expenseCategories[0] ? String(expenseCategories[0].id) : "",
      description: "",
      amountShillings: 1000,
      paymentMethod: "mpesa",
      reference: "",
      expenseDate: todayString,
      notes: "",
    };
  }

  async function submitCreateExpense() {
    const errs: Record<string, string> = {};
    if (!expenseForm.categoryId) errs.categoryId = "Please select a category";
    if (!expenseForm.description.trim())
      errs.description = "Description is required";
    const amountCents = shillingsToCents(expenseForm.amountShillings);
    if (
      !Number.isFinite(expenseForm.amountShillings) ||
      amountCents <= 0 ||
      amountCents > 100_000_000
    ) {
      errs.amountCents = "Please enter a valid amount";
    }
    if (!expenseForm.expenseDate) errs.expenseDate = "Date is required";
    if (Object.keys(errs).length > 0) {
      expenseErrors = errs;
      return;
    }

    const propertyId = workspace.currentId;
    if (propertyId === null || !expenseForm.categoryId) return;

    expenseBusy = true;
    try {
      await api.post(`/properties/${propertyId}/expenses`, {
        categoryId: Number(expenseForm.categoryId),
        description: expenseForm.description.trim(),
        amountCents,
        paymentMethod: expenseForm.paymentMethod || undefined,
        reference: expenseForm.reference.trim() || undefined,
        expenseDate: expenseForm.expenseDate,
        notes: expenseForm.notes.trim() || undefined,
      });

      expenseDraft.clear();
      toast.success(
        "Expense recorded",
        `${formatMoney(amountCents)} for ${expenseForm.description}`,
      );
      addingExpense = false;
      await load();
    } catch (err) {
      toast.error(
        "Could not record expense",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      expenseBusy = false;
    }
  }

  function openEditExpense(e: Expense) {
    addingExpense = false;
    editingExpense = e;
    editExpenseForm = {
      categoryId: String(e.categoryId),
      description: e.description,
      amountShillings: centsToShillings(e.amountCents),
      paymentMethod: e.paymentMethod ?? "mpesa",
      reference: e.reference ?? "",
      expenseDate: e.expenseDate,
    };
  }

  function closeEditExpense() {
    editingExpense = null;
  }

  async function submitEditExpense() {
    if (!editingExpense) return;
    const propertyId = workspace.currentId;
    if (propertyId === null) return;

    const amountCents = shillingsToCents(editExpenseForm.amountShillings);
    if (
      !editExpenseForm.categoryId ||
      !editExpenseForm.description.trim() ||
      !editExpenseForm.expenseDate ||
      !Number.isFinite(editExpenseForm.amountShillings) ||
      amountCents <= 0 ||
      amountCents > 100_000_000
    ) {
      toast.error("Please complete all required fields with a valid amount.");
      return;
    }

    editExpenseBusy = true;
    try {
      await api.patch(
        `/properties/${propertyId}/expenses/${editingExpense.id}`,
        {
          categoryId: Number(editExpenseForm.categoryId),
          description: editExpenseForm.description.trim(),
          amountCents,
          paymentMethod: editExpenseForm.paymentMethod || undefined,
          reference: editExpenseForm.reference.trim() || undefined,
          expenseDate: editExpenseForm.expenseDate,
        },
      );

      toast.success("Expense updated");
      closeEditExpense();
      await load();
    } catch (err) {
      toast.error(
        "Could not update expense",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      editExpenseBusy = false;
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
    if (id !== null && session.isSignedIn) {
      void load();
      void loadCategories();
    }
  });
</script>

<PageHeader
  title="Expenses"
  description="Record and track operational expenses across categories."
>
  {#snippet actions()}
    {#if workspace.currentId && !addingExpense}
      <Button onclick={openAddExpense}>
        <Plus class="size-4 mr-1.5" />
        Record Expense
      </Button>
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
      class="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between"
    >
      <form
        class="grid min-w-0 grid-cols-2 items-end gap-2 sm:flex"
        onsubmit={(e) => {
          e.preventDefault();
          void load();
        }}
      >
        <div class="min-w-0 sm:w-40">
          <label class="label" for="from">From</label>
          <Input id="from" type="date" bind:value={from} />
        </div>
        <div class="min-w-0 sm:w-40">
          <label class="label" for="to">To</label>
          <Input id="to" type="date" bind:value={to} />
        </div>
        <Button
          type="submit"
          {loading}
          class="col-span-2 w-full sm:col-span-1 sm:w-auto"
        >
          Filter
        </Button>
      </form>
      <p class="text-xs text-ink-muted">
        {expenseTotal} expense{expenseTotal === 1 ? "" : "s"}
      </p>
    </div>

    {#if addingExpense}
      <Card title="Record Expense">
        {#if hasRestoredExpenseDraft}
          <div
            class="mb-4 flex items-center justify-between rounded-lg bg-surface-muted p-2.5 text-xs border border-line"
          >
            <span class="text-ink-muted">Restored saved draft.</span>
            <button
              type="button"
              class="text-error hover:underline font-medium cursor-pointer"
              onclick={discardExpenseDraft}
            >
              Discard
            </button>
          </div>
        {/if}

        <form
          class="grid gap-3 sm:grid-cols-2"
          onsubmit={(e) => {
            e.preventDefault();
            void submitCreateExpense();
          }}
        >
          <Field label="Category" error={expenseErrors.categoryId} required>
            {#snippet children({ id, describedBy, invalid })}
              <Select
                {id}
                {describedBy}
                bind:value={expenseForm.categoryId}
                options={expenseCategories.map((c) => ({
                  value: String(c.id),
                  label: c.name,
                }))}
                error={invalid ? expenseErrors.categoryId : null}
                onchange={saveExpenseProgress}
              />
            {/snippet}
          </Field>

          <Field
            label="Amount (KES)"
            error={expenseErrors.amountCents}
            required
          >
            {#snippet children({ id, describedBy, invalid })}
              <Input
                {id}
                {describedBy}
                type="number"
                min="0.01"
                max="1000000"
                step="0.01"
                required
                bind:value={expenseForm.amountShillings}
                error={invalid ? expenseErrors.amountCents : null}
                oninput={saveExpenseProgress}
              />
            {/snippet}
          </Field>

          <div class="sm:col-span-2">
            <Field
              label="Description"
              error={expenseErrors.description}
              required
            >
              {#snippet children({ id, describedBy, invalid })}
                <Input
                  {id}
                  {describedBy}
                  bind:value={expenseForm.description}
                  placeholder="e.g. Monthly Water Bill, Laundry Supplies"
                  error={invalid ? expenseErrors.description : null}
                  oninput={saveExpenseProgress}
                />
              {/snippet}
            </Field>
          </div>

          <Field
            label="Expense Date"
            error={expenseErrors.expenseDate}
            required
          >
            {#snippet children({ id, describedBy, invalid })}
              <Input
                {id}
                {describedBy}
                type="date"
                bind:value={expenseForm.expenseDate}
                error={invalid ? expenseErrors.expenseDate : null}
                onchange={saveExpenseProgress}
              />
            {/snippet}
          </Field>

          <Field label="Payment Method">
            {#snippet children({ id, describedBy })}
              <Select
                {id}
                {describedBy}
                bind:value={expenseForm.paymentMethod}
                options={paymentMethodOptions}
                onchange={saveExpenseProgress}
              />
            {/snippet}
          </Field>

          <Field label="Receipt / Ref Code">
            {#snippet children({ id, describedBy })}
              <Input
                {id}
                {describedBy}
                bind:value={expenseForm.reference}
                placeholder="Optional M-PESA or receipt number"
                oninput={saveExpenseProgress}
              />
            {/snippet}
          </Field>

          <Field label="Notes">
            {#snippet children({ id, describedBy })}
              <Input
                {id}
                {describedBy}
                bind:value={expenseForm.notes}
                placeholder="Additional details…"
                oninput={saveExpenseProgress}
              />
            {/snippet}
          </Field>

          <div class="sm:col-span-2 flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              onclick={() => (addingExpense = false)}
              disabled={expenseBusy}
            >
              Cancel
            </Button>
            <Button type="submit" loading={expenseBusy} disabled={expenseBusy}>
              Save Expense
            </Button>
          </div>
        </form>
      </Card>
    {/if}

    {#if editingExpense}
      <Card title="Edit Expense">
        <form
          class="grid gap-3 sm:grid-cols-2"
          onsubmit={(e) => {
            e.preventDefault();
            void submitEditExpense();
          }}
        >
          <Field label="Category" required>
            {#snippet children({ id, describedBy })}
              <Select
                {id}
                {describedBy}
                bind:value={editExpenseForm.categoryId}
                options={expenseCategories.map((c) => ({
                  value: String(c.id),
                  label: c.name,
                }))}
              />
            {/snippet}
          </Field>

          <Field label="Amount (KES)" required>
            {#snippet children({ id, describedBy })}
              <Input
                {id}
                {describedBy}
                type="number"
                min="0.01"
                max="1000000"
                step="0.01"
                required
                bind:value={editExpenseForm.amountShillings}
              />
            {/snippet}
          </Field>

          <div class="sm:col-span-2">
            <Field label="Description" required>
              {#snippet children({ id, describedBy })}
                <Input
                  {id}
                  {describedBy}
                  bind:value={editExpenseForm.description}
                />
              {/snippet}
            </Field>
          </div>

          <Field label="Expense Date" required>
            {#snippet children({ id, describedBy })}
              <Input
                {id}
                {describedBy}
                type="date"
                bind:value={editExpenseForm.expenseDate}
              />
            {/snippet}
          </Field>

          <Field label="Payment Method">
            {#snippet children({ id, describedBy })}
              <Select
                {id}
                {describedBy}
                bind:value={editExpenseForm.paymentMethod}
                options={paymentMethodOptions}
              />
            {/snippet}
          </Field>

          <div class="sm:col-span-2">
            <Field label="Reference">
              {#snippet children({ id, describedBy })}
                <Input
                  {id}
                  {describedBy}
                  bind:value={editExpenseForm.reference}
                />
              {/snippet}
            </Field>
          </div>

          <div class="sm:col-span-2 flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              onclick={closeEditExpense}
              disabled={editExpenseBusy}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              loading={editExpenseBusy}
              disabled={editExpenseBusy}
            >
              Save Changes
            </Button>
          </div>
        </form>
      </Card>
    {/if}

    {#if error}
      <div class="panel p-6">
        <p class="text-sm text-error">{error}</p>
      </div>
    {:else if loading && expenses.length === 0}
      <div class="panel p-6 text-center text-sm text-ink-muted">
        Loading expenses…
      </div>
    {:else if expenses.length === 0}
      <div class="panel">
        <Empty
          title="No expenses in this period"
          description="Click 'Record Expense' to log operational costs."
        />
      </div>
    {:else}
      <Card padded={false}>
        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-sm">
            <thead class="border-b border-line bg-surface-muted">
              <tr class="text-left">
                <th class="px-4 py-2.5 font-medium text-ink-700">Date</th>
                <th class="px-4 py-2.5 font-medium text-ink-700">Description</th
                >
                <th class="px-4 py-2.5 font-medium text-ink-700">Category</th>
                <th class="px-4 py-2.5 font-medium text-ink-700">Method</th>
                <th
                  class="px-4 py-2.5 text-right font-medium text-ink-700"
                  data-numeric
                >
                  Amount
                </th>
                <th class="px-4 py-2.5 text-right font-medium text-ink-700"
                  >Actions</th
                >
              </tr>
            </thead>
            <tbody class="divide-y divide-line">
              {#each expenses as expense (expense.id)}
                <tr class="hover:bg-surface-muted transition-colors">
                  <td
                    class="px-4 py-3 text-xs text-ink-muted whitespace-nowrap"
                  >
                    {formatDate(expense.expenseDate)}
                  </td>
                  <td class="px-4 py-3">
                    <span class="font-medium text-ink"
                      >{expense.description}</span
                    >
                    {#if expense.reference}
                      <span
                        class="mt-0.5 block font-mono text-xs text-ink-faint"
                      >
                        Ref: {expense.reference}
                      </span>
                    {/if}
                  </td>
                  <td class="px-4 py-3 text-ink-muted">
                    <Badge tone="neutral">{expense.categoryName}</Badge>
                  </td>
                  <td class="px-4 py-3 text-xs text-ink-muted capitalize">
                    {expense.paymentMethod?.replace(/_/g, " ") ?? "—"}
                  </td>
                  <td
                    class="px-4 py-3 text-right font-medium text-ink tabular-nums"
                    data-numeric
                  >
                    {formatMoney(expense.amountCents)}
                  </td>
                  <td class="px-4 py-3 text-right">
                    <Button
                      size="sm"
                      variant="secondary"
                      onclick={() => openEditExpense(expense)}
                      title="Edit expense"
                    >
                      <Pencil class="size-3.5" />
                    </Button>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      </Card>
    {/if}
  </div>
{/if}
