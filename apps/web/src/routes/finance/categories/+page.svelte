<!--
  src/routes/finance/categories/+page.svelte
  Manage expense categories for the property.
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
  import Table from "$lib/components/ui/Table.svelte";
  import { toast } from "$lib/components/ui/toast.svelte";
  import { Pencil, Plus, RefreshCw, Trash2 } from "lucide-svelte";

  type ExpenseCategory = {
    id: number;
    name: string;
    description: string | null;
  };

  let expenseCategories = $state<ExpenseCategory[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);

  let editorOpen = $state(false);
  let editingCategoryId = $state<number | null>(null);
  let categoryForm = $state({ name: "", description: "" });
  let categoryBusy = $state(false);

  let q = $state("");
  let confirmDelete = $state<ExpenseCategory | null>(null);
  let deleteBusy = $state(false);

  const filteredCategories = $derived.by(() => {
    const term = q.trim().toLowerCase();
    if (!term) return expenseCategories;
    return expenseCategories.filter((category) =>
      [category.name, category.description ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(term),
    );
  });

  async function loadCategories() {
    const propertyId = workspace.currentId;
    if (propertyId === null) {
      expenseCategories = [];
      return;
    }
    loading = true;
    error = null;
    try {
      const result = await api.get<{ data: ExpenseCategory[] }>(
        `/properties/${propertyId}/expense-categories`,
      );
      expenseCategories = result.data;
    } catch (err) {
      error =
        err instanceof ApiError
          ? err.message
          : "Could not load expense categories.";
      toast.error("Could not load expense categories", error);
    } finally {
      loading = false;
    }
  }

  function newCategory() {
    if (categoryBusy) return;
    editingCategoryId = null;
    categoryForm = { name: "", description: "" };
    editorOpen = true;
  }

  function editCategory(category: ExpenseCategory) {
    if (categoryBusy) return;
    editingCategoryId = category.id;
    categoryForm = {
      name: category.name,
      description: category.description ?? "",
    };
    editorOpen = true;
  }

  function closeEditor() {
    editorOpen = false;
    editingCategoryId = null;
    categoryForm = { name: "", description: "" };
  }

  async function submitCategory() {
    if (!categoryForm.name.trim()) {
      toast.error("Category name is required.");
      return;
    }
    const propertyId = workspace.currentId;
    if (propertyId === null) return;

    categoryBusy = true;
    try {
      const payload = {
        name: categoryForm.name.trim(),
        description:
          categoryForm.description.trim() ||
          (editingCategoryId !== null ? null : undefined),
      };
      if (editingCategoryId !== null) {
        await api.patch(
          `/properties/${propertyId}/expense-categories/${editingCategoryId}`,
          payload,
        );
        toast.success("Category updated", categoryForm.name);
      } else {
        await api.post(`/properties/${propertyId}/expense-categories`, payload);
        toast.success("Category created", categoryForm.name);
      }
      closeEditor();
      await loadCategories();
    } catch (err) {
      toast.error(
        "Could not save category",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      categoryBusy = false;
    }
  }

  function requestDeleteCategory(category: ExpenseCategory) {
    confirmDelete = category;
  }

  async function deleteExpenseCategory() {
    const category = confirmDelete;
    const propertyId = workspace.currentId;
    if (category === null || propertyId === null) return;
    deleteBusy = true;
    try {
      await api.delete(
        `/properties/${propertyId}/expense-categories/${category.id}`,
      );
      toast.success("Category deleted", category.name);
      if (editingCategoryId === category.id) closeEditor();
      confirmDelete = null;
      await loadCategories();
    } catch (err) {
      toast.error(
        "Could not delete category",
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
    if (id !== null && session.isSignedIn) void loadCategories();
  });
</script>

<PageHeader
  title="Expense Categories"
  description="Organize operational costs into clear reporting categories."
>
  {#snippet actions()}
    {#if workspace.currentId}
      <div class="flex items-center gap-2">
        <Button
          variant="secondary"
          onclick={() => void loadCategories()}
          disabled={loading}
          title="Refresh categories"
        >
          <RefreshCw class="size-4 {loading ? 'animate-spin' : ''}" />
          <span class="sr-only">Refresh</span>
        </Button>
        <Button onclick={newCategory}>
          <Plus class="size-4 mr-1.5" />
          New Category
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
        placeholder="Search categories…"
        label="Search categories"
        class="sm:max-w-xs"
      />
      {#if q}
        <p class="text-xs text-ink-muted">
          {filteredCategories.length} of {expenseCategories.length} shown
        </p>
      {/if}
    </div>

    {#if error}
      <div class="panel p-6 text-sm text-error">{error}</div>
    {:else if loading && expenseCategories.length === 0}
      <div class="panel p-6 text-center text-sm text-ink-muted">
        Loading categories…
      </div>
    {:else if expenseCategories.length === 0}
      <Card>
        <Empty
          title="No expense categories yet"
          description="Create categories to classify property expenses."
        />
      </Card>
    {:else if filteredCategories.length === 0}
      <div class="panel">
        <Empty
          title="No categories match your search"
          description="Try a different name or clear the search."
        />
      </div>
    {:else}
      <Table
        label="Expense categories"
        minWidth="38rem"
        columns={[
          { key: "category", label: "Category" },
          { key: "description", label: "Description" },
          { key: "actions", label: "Actions", align: "right" },
        ]}
        rows={filteredCategories}
      >
        {#snippet row(cat)}
          <td class="px-4 py-3 font-medium text-ink">{cat.name}</td>
          <td class="px-4 py-3 text-ink-muted">
            {cat.description ?? "—"}
          </td>
          <td class="px-4 py-3 text-right">
            <div
              class="flex justify-end items-center gap-1.5 whitespace-nowrap"
            >
              <Button
                size="sm"
                variant="secondary"
                onclick={() => editCategory(cat)}
                aria-label={`Edit ${cat.name}`}
              >
                <Pencil class="size-3.5" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onclick={() => requestDeleteCategory(cat)}
                aria-label={`Delete ${cat.name}`}
              >
                <Trash2 class="size-3.5 text-error" />
              </Button>
            </div>
          </td>
        {/snippet}
      </Table>
    {/if}
  </div>
{/if}

<Modal
  open={editorOpen}
  title={editingCategoryId !== null ? "Edit Category" : "New Category"}
  onclose={() => {
    if (!categoryBusy) closeEditor();
  }}
  width="max-w-lg"
>
  <form
    class="space-y-3"
    onsubmit={(e) => {
      e.preventDefault();
      void submitCategory();
    }}
  >
    <div class="grid gap-3 sm:grid-cols-2">
      <Field label="Category Name" required>
        {#snippet children({ id, describedBy })}
          <Input
            {id}
            {describedBy}
            bind:value={categoryForm.name}
            placeholder="e.g. Utilities, Maintenance, Salaries"
          />
        {/snippet}
      </Field>
      <Field label="Description">
        {#snippet children({ id, describedBy })}
          <Input
            {id}
            {describedBy}
            bind:value={categoryForm.description}
            placeholder="Optional details…"
          />
        {/snippet}
      </Field>
    </div>
    <div class="flex justify-end gap-2 pt-2">
      <Button variant="secondary" onclick={closeEditor} disabled={categoryBusy}>
        Cancel
      </Button>
      <Button type="submit" loading={categoryBusy} disabled={categoryBusy}>
        {editingCategoryId !== null ? "Save Category" : "Create Category"}
      </Button>
    </div>
  </form>
</Modal>

<ConfirmDialog
  open={confirmDelete !== null}
  title="Delete expense category"
  description={`Delete “${confirmDelete?.name ?? ""}”? Expenses already filed under it are not removed.`}
  confirmLabel="Delete category"
  loading={deleteBusy}
  onconfirm={() => void deleteExpenseCategory()}
  oncancel={() => (confirmDelete = null)}
/>
