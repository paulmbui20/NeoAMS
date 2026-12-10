<!--
  src/routes/admin/properties/+page.svelte
  Global administrator's view of all properties in the installation.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { goto } from "$app/navigation";
  import { api, ApiError } from "$lib/api/client";
  import { session } from "$lib/api/session.svelte";
  import { workspace } from "$lib/api/workspace.svelte";
  import PageHeader from "$lib/components/shell/PageHeader.svelte";
  import Badge from "$lib/components/ui/Badge.svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import ConfirmDialog from "$lib/components/ui/ConfirmDialog.svelte";
  import Empty from "$lib/components/ui/Empty.svelte";
  import Field from "$lib/components/ui/Field.svelte";
  import Input from "$lib/components/ui/Input.svelte";
  import SearchField from "$lib/components/ui/SearchField.svelte";
  import SearchableSelect from "$lib/components/ui/SearchableSelect.svelte";
  import Table from "$lib/components/ui/Table.svelte";
  import Modal from "$lib/components/ui/Modal.svelte";
  import { toast } from "$lib/components/ui/toast.svelte";
  import { createDraft } from "$lib/utils/draft";
  import { Plus, Pencil, Search, RefreshCw } from "lucide-svelte";

  type County = {
    id: number;
    name: string;
    slug: string;
  };

  type Town = {
    id: number;
    countyId: number;
    countyName: string;
    name: string;
    slug: string;
  };

  type Property = {
    id: number;
    name: string;
    slug: string;
    countyId: number;
    townId: number;
    county: string;
    town: string;
    address: string | null;
    phone: string | null;
    email: string | null;
    checkInTime: string;
    checkOutTime: string;
    depositPercent: number;
    isActive: boolean;
  };

  type Account = {
    id: string;
    name: string;
    email: string;
    role: string;
  };

  type PropertyStaff = {
    id: number;
    userId: string;
    role: string;
    name: string;
    email: string;
  };

  type PropertyDraft = {
    name: string;
    countyId: string;
    townId: string;
    address: string;
    phone: string;
    email: string;
    checkInTime: string;
    checkOutTime: string;
    depositPercent: number;
    ownerMode: "existing" | "new";
    selectedUserId: string;
    newOwnerName: string;
    newOwnerEmail: string;
    newOwnerPassword: string;
    step: number;
  };

  const propertyDraft = createDraft<PropertyDraft>("property-new");

  let properties = $state<Property[]>([]);
  let counties = $state<County[]>([]);
  let towns = $state<Town[]>([]);
  let accounts = $state<Account[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);

  // Inline Create Property state
  let addingProperty = $state(false);
  let propertyStep = $state(1);
  let propertyForm = $state<PropertyDraft>({
    name: "",
    countyId: "",
    townId: "",
    address: "",
    phone: "",
    email: "",
    checkInTime: "19:00",
    checkOutTime: "10:00",
    depositPercent: 30,
    ownerMode: "existing",
    selectedUserId: "",
    newOwnerName: "",
    newOwnerEmail: "",
    newOwnerPassword: "",
    step: 1,
  });
  let ownerUserSearch = $state("");
  let ownerAccountSearchResults = $state<Account[]>([]);
  let knownOwnerAccounts = $state<Account[]>([]);
  let ownerAccountSearchTimer: ReturnType<typeof setTimeout> | null = null;
  let ownerAccountSearchGeneration = 0;
  let propertyBusy = $state(false);
  let propertyErrors = $state<Record<string, string>>({});
  let hasRestoredDraft = $state(false);

  // Inline Edit Property state
  let editingProperty = $state<Property | null>(null);
  let editPropertyForm = $state({
    name: "",
    countyId: "",
    townId: "",
    address: "",
    checkInTime: "19:00",
    checkOutTime: "10:00",
    depositPercent: 30,
    phone: "",
    email: "",
    isActive: true,
  });
  let editPropertyBusy = $state(false);
  let editPropertyErrors = $state<Record<string, string>>({});

  let ownerManagementProperty = $state<Property | null>(null);
  let propertyRoster = $state<PropertyStaff[]>([]);
  let selectedOwnerId = $state("");
  let ownerManagementLoading = $state(false);
  let ownerManagementBusy = $state(false);
  let ownerManagementError = $state<string | null>(null);
  let ownerRosterGeneration = 0;

  let q = $state("");
  let filterCountyId = $state("");
  let filterTownId = $state("");
  let confirmRemoveOwner = $state<PropertyStaff | null>(null);

  const countyOptions = $derived(
    counties.map((c) => ({ value: String(c.id), label: c.name })),
  );

  const filterCountyOptions = $derived([
    { value: "", label: "All counties" },
    ...countyOptions,
  ]);

  const filterTownOptions = $derived(
    filterCountyId
      ? [
          { value: "", label: "All towns" },
          ...towns
            .filter((t) => String(t.countyId) === filterCountyId)
            .map((t) => ({ value: String(t.id), label: t.name })),
        ]
      : [{ value: "", label: "Select county first" }],
  );

  const createTownOptions = $derived(
    propertyForm.countyId
      ? towns
          .filter((t) => String(t.countyId) === propertyForm.countyId)
          .map((t) => ({ value: String(t.id), label: t.name }))
      : [],
  );

  const editTownOptions = $derived(
    editPropertyForm.countyId
      ? towns
          .filter((t) => String(t.countyId) === editPropertyForm.countyId)
          .map((t) => ({ value: String(t.id), label: t.name }))
      : [],
  );

  const selectedCreateCountyName = $derived(
    counties.find((c) => String(c.id) === propertyForm.countyId)?.name ?? "",
  );
  const selectedCreateTownName = $derived(
    towns.find((t) => String(t.id) === propertyForm.townId)?.name ?? "",
  );

  const filteredProperties = $derived.by(() => {
    const term = q.trim().toLowerCase();
    return properties.filter((property) => {
      if (filterCountyId && String(property.countyId) !== filterCountyId) {
        return false;
      }
      if (filterTownId && String(property.townId) !== filterTownId) {
        return false;
      }
      if (!term) return true;
      return [property.name, property.slug, property.county, property.town]
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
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
      const [propertyList, userResult, countyList, townList] =
        await Promise.all([
          loadAll<Property>("/admin/properties"),
          api.get<{ data: Account[] }>("/admin/users", {
            query: { limit: 100, offset: 0 },
          }),
          loadAll<County>("/admin/counties"),
          loadAll<Town>("/admin/towns"),
        ]);
      properties = propertyList;
      counties = countyList;
      towns = townList;
      accounts = userResult.data;
      knownOwnerAccounts = [...accounts, ...knownOwnerAccounts].filter(
        (account, index, all) =>
          all.findIndex((candidate) => candidate.id === account.id) === index,
      );
    } catch (err) {
      error =
        err instanceof ApiError && err.status === 403
          ? "This area is for system administrators."
          : err instanceof ApiError
            ? err.message
            : "Properties could not be loaded.";
      properties = [];
      accounts = [];
    } finally {
      loading = false;
    }
  }

  function normalizePropertyDraft(
    saved: Partial<PropertyDraft> & { county?: string; town?: string },
  ): PropertyDraft {
    const countyId = saved.countyId ?? "";
    const townId = saved.townId ?? "";
    return {
      name: saved.name ?? "",
      countyId,
      townId,
      address: saved.address ?? "",
      phone: saved.phone ?? "",
      email: saved.email ?? "",
      checkInTime: saved.checkInTime ?? "19:00",
      checkOutTime: saved.checkOutTime ?? "10:00",
      depositPercent: saved.depositPercent ?? 30,
      ownerMode: saved.ownerMode ?? (accounts.length > 0 ? "existing" : "new"),
      selectedUserId: saved.selectedUserId ?? accounts[0]?.id ?? "",
      newOwnerName: saved.newOwnerName ?? "",
      newOwnerEmail: saved.newOwnerEmail ?? "",
      newOwnerPassword: saved.newOwnerPassword ?? "",
      step: countyId && townId ? (saved.step ?? 1) : 1,
    };
  }

  function openCreateProperty() {
    editingProperty = null;
    const saved = propertyDraft.load();
    if (saved) {
      propertyForm = normalizePropertyDraft(saved);
      propertyStep = propertyForm.step;
      hasRestoredDraft = true;
    } else {
      propertyForm = {
        name: "",
        countyId: "",
        townId: "",
        address: "",
        phone: "",
        email: "",
        checkInTime: "19:00",
        checkOutTime: "10:00",
        depositPercent: 30,
        ownerMode: accounts.length > 0 ? "existing" : "new",
        selectedUserId: accounts[0]?.id ?? "",
        newOwnerName: "",
        newOwnerEmail: "",
        newOwnerPassword: "",
        step: 1,
      };
      propertyStep = 1;
      hasRestoredDraft = false;
    }
    propertyErrors = {};
    addingProperty = true;
  }

  function savePropertyProgress() {
    propertyDraft.save({
      ...propertyForm,
      step: propertyStep,
    });
  }

  function discardPropertyDraft() {
    propertyDraft.clear();
    hasRestoredDraft = false;
    propertyForm = {
      name: "",
      countyId: "",
      townId: "",
      address: "",
      phone: "",
      email: "",
      checkInTime: "19:00",
      checkOutTime: "10:00",
      depositPercent: 30,
      ownerMode: accounts.length > 0 ? "existing" : "new",
      selectedUserId: accounts[0]?.id ?? "",
      newOwnerName: "",
      newOwnerEmail: "",
      newOwnerPassword: "",
      step: 1,
    };
    propertyStep = 1;
  }

  function validatePropertyStep1(): boolean {
    const errs: Record<string, string> = {};
    if (!propertyForm.name.trim()) errs.name = "Property name is required";
    if (!propertyForm.countyId) errs.county = "County is required";
    if (!propertyForm.townId) errs.town = "Town is required";
    if (propertyForm.depositPercent < 0 || propertyForm.depositPercent > 100) {
      errs.depositPercent = "Deposit must be between 0 and 100%";
    }
    propertyErrors = errs;
    return Object.keys(errs).length === 0;
  }

  function validatePropertyStep2(): boolean {
    const errs: Record<string, string> = {};
    if (propertyForm.ownerMode === "existing") {
      if (!propertyForm.selectedUserId) {
        errs.selectedUserId = "Please choose an existing user to be the owner";
      }
    } else {
      if (!propertyForm.newOwnerName.trim()) {
        errs.newOwnerName = "Owner name is required";
      }
      if (!propertyForm.newOwnerEmail.trim()) {
        errs.newOwnerEmail = "Owner email is required";
      } else if (
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(propertyForm.newOwnerEmail.trim())
      ) {
        errs.newOwnerEmail = "Invalid email format";
      }
      if (propertyForm.newOwnerPassword.length < 10) {
        errs.newOwnerPassword = "Password must be at least 10 characters";
      }
    }
    propertyErrors = errs;
    return Object.keys(errs).length === 0;
  }

  function nextPropertyStep() {
    if (propertyStep === 1) {
      if (!validatePropertyStep1()) return;
      propertyStep = 2;
      savePropertyProgress();
    } else if (propertyStep === 2) {
      if (!validatePropertyStep2()) return;
      propertyStep = 3;
      savePropertyProgress();
    }
  }

  function prevPropertyStep() {
    propertyStep = Math.max(1, propertyStep - 1);
    savePropertyProgress();
  }

  async function submitCreateProperty() {
    if (!validatePropertyStep1() || !validatePropertyStep2()) return;
    propertyBusy = true;
    try {
      const ownerPayload =
        propertyForm.ownerMode === "existing"
          ? { userId: propertyForm.selectedUserId }
          : {
              name: propertyForm.newOwnerName.trim(),
              email: propertyForm.newOwnerEmail.trim(),
              tempPassword: propertyForm.newOwnerPassword,
            };

      await api.post("/admin/properties", {
        name: propertyForm.name.trim(),
        countyId: Number(propertyForm.countyId),
        townId: Number(propertyForm.townId),
        address: propertyForm.address.trim() || undefined,
        phone: propertyForm.phone.trim() || undefined,
        email: propertyForm.email.trim() || undefined,
        checkInTime: propertyForm.checkInTime || "19:00",
        checkOutTime: propertyForm.checkOutTime || "10:00",
        depositPercent: propertyForm.depositPercent,
        owner: ownerPayload,
      });

      propertyDraft.clear();
      toast.success(
        "Property created",
        `${propertyForm.name} is ready for management.`,
      );
      addingProperty = false;
      await load();
      await workspace.load();
    } catch (err) {
      toast.error(
        "Could not create property",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      propertyBusy = false;
    }
  }

  function openEditProperty(p: Property) {
    addingProperty = false;
    editingProperty = p;
    editPropertyForm = {
      name: p.name,
      countyId: String(p.countyId),
      townId: String(p.townId),
      address: p.address ?? "",
      checkInTime: p.checkInTime,
      checkOutTime: p.checkOutTime,
      depositPercent: p.depositPercent,
      phone: p.phone ?? "",
      email: p.email ?? "",
      isActive: p.isActive,
    };
    editPropertyErrors = {};
  }

  function closeEditProperty() {
    editingProperty = null;
    editPropertyErrors = {};
  }

  async function submitEditProperty() {
    if (!editingProperty) return;
    const errs: Record<string, string> = {};
    if (!editPropertyForm.name.trim()) errs.name = "Name is required";
    if (!editPropertyForm.countyId) errs.county = "County is required";
    if (!editPropertyForm.townId) errs.town = "Town is required";
    if (
      editPropertyForm.depositPercent < 0 ||
      editPropertyForm.depositPercent > 100
    ) {
      errs.depositPercent = "Deposit must be 0-100%";
    }
    if (Object.keys(errs).length > 0) {
      editPropertyErrors = errs;
      return;
    }

    editPropertyBusy = true;
    try {
      await api.patch(`/admin/properties/${editingProperty.id}`, {
        name: editPropertyForm.name.trim(),
        countyId: Number(editPropertyForm.countyId),
        townId: Number(editPropertyForm.townId),
        address: editPropertyForm.address.trim() || undefined,
        checkInTime: editPropertyForm.checkInTime,
        checkOutTime: editPropertyForm.checkOutTime,
        depositPercent: editPropertyForm.depositPercent,
        phone: editPropertyForm.phone.trim() || undefined,
        email: editPropertyForm.email.trim() || undefined,
        isActive: editPropertyForm.isActive,
      });

      toast.success(
        "Property updated",
        `${editPropertyForm.name} has been updated.`,
      );
      closeEditProperty();
      await load();
      await workspace.load();
    } catch (err) {
      toast.error(
        "Could not update property",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      editPropertyBusy = false;
    }
  }

  async function loadPropertyRoster() {
    const property = ownerManagementProperty;
    if (!property) return;
    const generation = ++ownerRosterGeneration;
    ownerManagementLoading = true;
    ownerManagementError = null;
    try {
      const result = await api.get<{ data: PropertyStaff[] }>(
        `/properties/${property.id}/staff`,
      );
      if (
        generation !== ownerRosterGeneration ||
        ownerManagementProperty?.id !== property.id
      )
        return;
      propertyRoster = result.data;
    } catch (err) {
      if (
        generation !== ownerRosterGeneration ||
        ownerManagementProperty?.id !== property.id
      )
        return;
      ownerManagementError =
        err instanceof ApiError
          ? err.message
          : "The property owners could not be loaded.";
    } finally {
      if (
        generation === ownerRosterGeneration &&
        ownerManagementProperty?.id === property.id
      ) {
        ownerManagementLoading = false;
      }
    }
  }

  function openOwnerManagement(property: Property) {
    ++ownerRosterGeneration;
    ++ownerAccountSearchGeneration;
    ownerUserSearch = "";
    ownerAccountSearchResults = [];
    ownerManagementProperty = property;
    propertyRoster = [];
    selectedOwnerId = "";
    ownerManagementError = null;
    void loadPropertyRoster();
  }

  function closeOwnerManagement() {
    if (ownerManagementBusy) return;
    ++ownerRosterGeneration;
    ++ownerAccountSearchGeneration;
    ownerUserSearch = "";
    ownerAccountSearchResults = [];
    ownerManagementProperty = null;
    propertyRoster = [];
    selectedOwnerId = "";
    ownerManagementError = null;
  }

  async function addOwner() {
    if (!ownerManagementProperty || !selectedOwnerId) return;
    const existingMember = propertyRoster.find(
      (member) => member.userId === selectedOwnerId,
    );
    ownerManagementBusy = true;
    try {
      if (existingMember) {
        await api.patch(
          `/properties/${ownerManagementProperty.id}/staff/${existingMember.id}`,
          { role: "owner" },
        );
      } else {
        await api.post(`/properties/${ownerManagementProperty.id}/staff`, {
          userId: selectedOwnerId,
          role: "owner",
        });
      }
      selectedOwnerId = "";
      toast.success("Property owner updated");
      await loadPropertyRoster();
    } catch (err) {
      toast.error(
        "Could not assign owner",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      ownerManagementBusy = false;
    }
  }

  function requestRemoveOwner(owner: PropertyStaff) {
    if (!ownerManagementProperty || propertyOwners.length <= 1) return;
    confirmRemoveOwner = owner;
  }

  async function removeOwner() {
    const owner = confirmRemoveOwner;
    if (!ownerManagementProperty || owner === null) return;
    ownerManagementBusy = true;
    try {
      await api.delete(
        `/properties/${ownerManagementProperty.id}/staff/${owner.id}`,
      );
      toast.success("Owner removed");
      confirmRemoveOwner = null;
      await loadPropertyRoster();
    } catch (err) {
      toast.error(
        "Could not remove owner",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      ownerManagementBusy = false;
    }
  }

  onMount(async () => {
    if (!session.loading && !session.isSignedIn) {
      await goto("/login", { replaceState: true });
      return;
    }
    if (session.isSignedIn && !session.isAdmin) {
      await goto("/", { replaceState: true });
      return;
    }
    await load();
  });

  function queueOwnerAccountSearch(value: string) {
    ownerUserSearch = value;
    if (ownerAccountSearchTimer) clearTimeout(ownerAccountSearchTimer);
    const generation = ++ownerAccountSearchGeneration;
    const query = value.trim();
    if (!query) {
      ownerAccountSearchResults = [];
      return;
    }
    ownerAccountSearchTimer = setTimeout(async () => {
      try {
        const result = await api.get<{ data: Account[] }>("/admin/users", {
          query: { q: query, limit: 100, offset: 0 },
        });
        if (generation === ownerAccountSearchGeneration) {
          ownerAccountSearchResults = result.data;
          knownOwnerAccounts = [...result.data, ...knownOwnerAccounts].filter(
            (account, index, all) =>
              all.findIndex((candidate) => candidate.id === account.id) ===
              index,
          );
        }
      } catch {
        if (generation === ownerAccountSearchGeneration) {
          ownerAccountSearchResults = [];
        }
      }
    }, 250);
  }

  const filteredAccountsForOwner = $derived(
    ownerUserSearch.trim() ? ownerAccountSearchResults : accounts,
  );

  const selectedOwnerAccount = $derived(
    knownOwnerAccounts.find((a) => a.id === propertyForm.selectedUserId),
  );

  const propertyOwners = $derived(
    propertyRoster.filter((member) => member.role === "owner"),
  );
  const ownerAccountChoices = $derived(
    ownerUserSearch.trim() ? ownerAccountSearchResults : accounts,
  );
  const assignableOwnerAccounts = $derived(
    ownerAccountChoices.filter(
      (account) => !propertyOwners.some((owner) => owner.userId === account.id),
    ),
  );
</script>

<PageHeader
  title="Properties"
  description="Manage properties across the installation and assign property owners."
>
  {#snippet actions()}
    <div class="flex items-center gap-2">
      <Button
        variant="secondary"
        onclick={() => void load()}
        disabled={loading}
        title="Refresh properties"
      >
        <RefreshCw class="size-4 {loading ? 'animate-spin' : ''}" />
        <span class="sr-only">Refresh</span>
      </Button>
      <Button onclick={openCreateProperty}>
        <Plus class="size-4 mr-1.5" />
        Create Property
      </Button>
    </div>
  {/snippet}
</PageHeader>

{#if error}
  <div class="panel p-6">
    <p class="text-sm text-error">{error}</p>
  </div>
{:else}
  <div class="space-y-4">
    <div
      class="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <div class="flex flex-wrap items-center gap-3">
        <SearchField
          bind:value={q}
          placeholder="Search properties…"
          label="Search properties"
          class="sm:w-64"
        />
        <SearchableSelect
          value={filterCountyId}
          options={filterCountyOptions}
          placeholder="All counties"
          searchPlaceholder="Search counties…"
          clearable
          onchange={(val) => {
            filterCountyId = val;
            filterTownId = "";
          }}
          class="w-48"
        />
        <SearchableSelect
          bind:value={filterTownId}
          options={filterTownOptions}
          placeholder={filterCountyId ? "All towns" : "Select county first"}
          searchPlaceholder="Search towns…"
          clearable
          disabled={!filterCountyId}
          class="w-48"
        />
      </div>
      {#if q || filterCountyId || filterTownId}
        <p class="text-xs text-ink-muted">
          {filteredProperties.length} of {properties.length} shown
        </p>
      {/if}
    </div>

    <Modal
      open={addingProperty}
      title={`Create Property — Step ${propertyStep} of 3`}
      onclose={() => {
        if (!propertyBusy) addingProperty = false;
      }}
      width="max-w-2xl"
    >
      {#if hasRestoredDraft}
        <div
          class="mb-4 flex items-center justify-between rounded-lg bg-surface-muted p-2.5 text-xs border border-line"
        >
          <span class="text-ink-muted">
            Unsaved progress was restored from your browser.
          </span>
          <button
            type="button"
            class="text-error font-medium hover:underline cursor-pointer"
            onclick={discardPropertyDraft}
          >
            Discard draft
          </button>
        </div>
      {/if}

      {#if propertyStep === 1}
        <div class="space-y-4">
          <p class="text-xs text-ink-muted">
            Step 1: Basic Property Information
          </p>
          <div class="grid gap-3 sm:grid-cols-2">
            <Field label="Property Name" error={propertyErrors.name} required>
              {#snippet children({ id, describedBy, invalid })}
                <Input
                  {id}
                  {describedBy}
                  bind:value={propertyForm.name}
                  placeholder="e.g. Serengeti Sunrise Lodge"
                  error={invalid ? propertyErrors.name : null}
                  oninput={savePropertyProgress}
                />
              {/snippet}
            </Field>

            <Field
              label="County / Region"
              error={propertyErrors.county}
              required
            >
              {#snippet children({ id, describedBy, invalid })}
                <SearchableSelect
                  {id}
                  {describedBy}
                  value={propertyForm.countyId}
                  options={countyOptions}
                  placeholder="Select county"
                  searchPlaceholder="Search counties…"
                  required
                  error={invalid ? propertyErrors.county : null}
                  onchange={(val) => {
                    propertyForm.countyId = val;
                    propertyForm.townId = "";
                    savePropertyProgress();
                  }}
                />
              {/snippet}
            </Field>

            <Field
              label="Town / City"
              error={propertyErrors.town}
              hint={!propertyForm.countyId
                ? "Select a county first"
                : undefined}
              required
            >
              {#snippet children({ id, describedBy, invalid })}
                <SearchableSelect
                  {id}
                  {describedBy}
                  value={propertyForm.townId}
                  options={createTownOptions}
                  placeholder={propertyForm.countyId
                    ? "Select town"
                    : "Select county first"}
                  searchPlaceholder="Search towns…"
                  required
                  disabled={!propertyForm.countyId}
                  error={invalid ? propertyErrors.town : null}
                  onchange={(val) => {
                    propertyForm.townId = val;
                    savePropertyProgress();
                  }}
                />
              {/snippet}
            </Field>

            <Field label="Address">
              {#snippet children({ id, describedBy })}
                <Input
                  {id}
                  {describedBy}
                  bind:value={propertyForm.address}
                  placeholder="Physical street address"
                  oninput={savePropertyProgress}
                />
              {/snippet}
            </Field>

            <Field label="Check-in Time">
              {#snippet children({ id, describedBy })}
                <Input
                  {id}
                  {describedBy}
                  type="time"
                  bind:value={propertyForm.checkInTime}
                  oninput={savePropertyProgress}
                />
              {/snippet}
            </Field>

            <Field label="Check-out Time">
              {#snippet children({ id, describedBy })}
                <Input
                  {id}
                  {describedBy}
                  type="time"
                  bind:value={propertyForm.checkOutTime}
                  oninput={savePropertyProgress}
                />
              {/snippet}
            </Field>

            <Field
              label="Deposit Required (%)"
              error={propertyErrors.depositPercent}
              hint="0 to 100 percent"
            >
              {#snippet children({ id, describedBy, invalid })}
                <Input
                  {id}
                  {describedBy}
                  type="number"
                  min="0"
                  max="100"
                  bind:value={propertyForm.depositPercent}
                  error={invalid ? propertyErrors.depositPercent : null}
                  oninput={savePropertyProgress}
                />
              {/snippet}
            </Field>

            <Field label="Contact Phone">
              {#snippet children({ id, describedBy })}
                <Input
                  {id}
                  {describedBy}
                  type="tel"
                  bind:value={propertyForm.phone}
                  placeholder="+254 700 000 000"
                  oninput={savePropertyProgress}
                />
              {/snippet}
            </Field>

            <div class="sm:col-span-2">
              <Field label="Contact Email">
                {#snippet children({ id, describedBy })}
                  <Input
                    {id}
                    {describedBy}
                    type="email"
                    bind:value={propertyForm.email}
                    placeholder="contact@property.com"
                    oninput={savePropertyProgress}
                  />
                {/snippet}
              </Field>
            </div>
          </div>
        </div>
      {:else if propertyStep === 2}
        <div class="space-y-4">
          <div>
            <p class="text-xs text-ink-muted">Step 2: Assign Property Owner</p>
            <p class="mt-0.5 text-sm text-ink">
              Choose whether to select an existing user or create a new user
              account as the owner.
            </p>
          </div>

          <div class="flex rounded-lg border border-line bg-surface-muted p-1">
            <button
              type="button"
              class="flex-1 rounded-md py-1.5 text-xs font-medium transition-colors cursor-pointer {propertyForm.ownerMode ===
              'existing'
                ? 'bg-surface text-ink shadow-xs'
                : 'text-ink-muted hover:text-ink'}"
              onclick={() => {
                propertyForm.ownerMode = "existing";
                savePropertyProgress();
              }}
            >
              Pick Existing User ({accounts.length})
            </button>
            <button
              type="button"
              class="flex-1 rounded-md py-1.5 text-xs font-medium transition-colors cursor-pointer {propertyForm.ownerMode ===
              'new'
                ? 'bg-surface text-ink shadow-xs'
                : 'text-ink-muted hover:text-ink'}"
              onclick={() => {
                propertyForm.ownerMode = "new";
                savePropertyProgress();
              }}
            >
              Create New User
            </button>
          </div>

          {#if propertyForm.ownerMode === "existing"}
            <div class="space-y-3">
              <div class="relative">
                <Search
                  class="absolute left-2.5 top-2.5 size-4 text-ink-muted"
                />
                <input
                  type="text"
                  class="w-full rounded-md border border-line bg-surface py-2 pl-9 pr-3 text-sm text-ink placeholder:text-ink-faint focus:border-ink focus:outline-none"
                  placeholder="Filter users by name or email…"
                  bind:value={ownerUserSearch}
                  oninput={(event) =>
                    queueOwnerAccountSearch(event.currentTarget.value)}
                />
              </div>

              {#if propertyErrors.selectedUserId}
                <p class="text-xs text-error">
                  {propertyErrors.selectedUserId}
                </p>
              {/if}

              <div
                class="max-h-56 overflow-y-auto divide-y divide-line rounded-lg border border-line bg-surface"
              >
                {#if filteredAccountsForOwner.length === 0}
                  <div class="p-4 text-center text-xs text-ink-muted">
                    No matching users found.
                  </div>
                {:else}
                  {#each filteredAccountsForOwner as user (user.id)}
                    <label
                      class="flex items-center gap-3 p-3 hover:bg-surface-muted cursor-pointer transition-colors"
                    >
                      <input
                        type="radio"
                        name="selectedOwner"
                        value={user.id}
                        checked={propertyForm.selectedUserId === user.id}
                        onchange={() => {
                          propertyForm.selectedUserId = user.id;
                          savePropertyProgress();
                        }}
                        class="size-4 text-ink focus:ring-ink"
                      />
                      <div class="min-w-0 flex-1">
                        <p class="text-sm font-medium text-ink">
                          {user.name}
                        </p>
                        <p class="text-xs text-ink-muted">{user.email}</p>
                      </div>
                      <Badge tone={user.role === "admin" ? "info" : "neutral"}>
                        {user.role}
                      </Badge>
                    </label>
                  {/each}
                {/if}
              </div>
            </div>
          {:else}
            <div class="grid gap-3 sm:grid-cols-2">
              <div class="sm:col-span-2">
                <Field
                  label="Owner Name"
                  error={propertyErrors.newOwnerName}
                  required
                >
                  {#snippet children({ id, describedBy, invalid })}
                    <Input
                      {id}
                      {describedBy}
                      bind:value={propertyForm.newOwnerName}
                      placeholder="e.g. Jane Doe"
                      error={invalid ? propertyErrors.newOwnerName : null}
                      oninput={savePropertyProgress}
                    />
                  {/snippet}
                </Field>
              </div>

              <div class="sm:col-span-2">
                <Field
                  label="Owner Email"
                  error={propertyErrors.newOwnerEmail}
                  required
                >
                  {#snippet children({ id, describedBy, invalid })}
                    <Input
                      {id}
                      {describedBy}
                      type="email"
                      bind:value={propertyForm.newOwnerEmail}
                      placeholder="jane@example.com"
                      error={invalid ? propertyErrors.newOwnerEmail : null}
                      oninput={savePropertyProgress}
                    />
                  {/snippet}
                </Field>
              </div>

              <div class="sm:col-span-2">
                <Field
                  label="Temporary Password"
                  error={propertyErrors.newOwnerPassword}
                  hint="At least 10 characters. User will be asked to change on first login."
                  required
                >
                  {#snippet children({ id, describedBy, invalid })}
                    <Input
                      {id}
                      {describedBy}
                      type="password"
                      bind:value={propertyForm.newOwnerPassword}
                      error={invalid ? propertyErrors.newOwnerPassword : null}
                      oninput={savePropertyProgress}
                    />
                  {/snippet}
                </Field>
              </div>
            </div>
          {/if}
        </div>
      {:else if propertyStep === 3}
        <div class="space-y-4">
          <p class="text-xs text-ink-muted">Step 3: Review and Confirm</p>

          <div
            class="rounded-lg border border-line bg-surface-muted p-4 space-y-3"
          >
            <h4 class="font-semibold text-sm text-ink">
              {propertyForm.name}
            </h4>
            <div class="grid grid-cols-2 gap-2 text-xs">
              <div>
                <span class="text-ink-muted">Location:</span>
                <span class="font-medium text-ink ml-1">
                  {selectedCreateTownName}, {selectedCreateCountyName}
                </span>
              </div>
              <div>
                <span class="text-ink-muted">Deposit:</span>
                <span class="font-medium text-ink ml-1">
                  {propertyForm.depositPercent}%
                </span>
              </div>
              <div>
                <span class="text-ink-muted">Check In / Out:</span>
                <span class="font-medium text-ink ml-1">
                  {propertyForm.checkInTime} / {propertyForm.checkOutTime}
                </span>
              </div>
              {#if propertyForm.phone}
                <div>
                  <span class="text-ink-muted">Phone:</span>
                  <span class="font-medium text-ink ml-1">
                    {propertyForm.phone}
                  </span>
                </div>
              {/if}
            </div>

            <div class="border-t border-line pt-3 text-xs">
              <span class="text-ink-muted block mb-1">Assigned Owner:</span>
              {#if propertyForm.ownerMode === "existing"}
                {#if selectedOwnerAccount}
                  <div class="flex items-center gap-2">
                    <span class="font-semibold text-ink">
                      {selectedOwnerAccount.name}
                    </span>
                    <span class="text-ink-muted">
                      ({selectedOwnerAccount.email})
                    </span>
                    <Badge tone="info">Existing account</Badge>
                  </div>
                {:else}
                  <span class="text-error">No owner selected</span>
                {/if}
              {:else}
                <div class="flex items-center gap-2">
                  <span class="font-semibold text-ink">
                    {propertyForm.newOwnerName}
                  </span>
                  <span class="text-ink-muted">
                    ({propertyForm.newOwnerEmail})
                  </span>
                  <Badge tone="success">New user account will be created</Badge>
                </div>
              {/if}
            </div>
          </div>
        </div>
      {/if}

      <div
        class="mt-4 flex items-center justify-between pt-2 border-t border-line"
      >
        {#if propertyStep > 1}
          <Button
            variant="secondary"
            onclick={prevPropertyStep}
            disabled={propertyBusy}
          >
            Back
          </Button>
        {:else}
          <div></div>
        {/if}

        <div class="flex gap-2">
          <Button
            variant="secondary"
            onclick={() => (addingProperty = false)}
            disabled={propertyBusy}
          >
            Cancel
          </Button>
          {#if propertyStep < 3}
            <Button onclick={nextPropertyStep}>Next Step</Button>
          {:else}
            <Button
              onclick={submitCreateProperty}
              loading={propertyBusy}
              disabled={propertyBusy}
            >
              Create Property
            </Button>
          {/if}
        </div>
      </div>
    </Modal>

    <Modal
      open={editingProperty !== null}
      title={`Edit Property — ${editingProperty?.name ?? ""}`}
      onclose={() => {
        if (!editPropertyBusy) closeEditProperty();
      }}
      width="max-w-2xl"
    >
      <form
        class="grid gap-3 sm:grid-cols-2"
        onsubmit={(e) => {
          e.preventDefault();
          void submitEditProperty();
        }}
      >
        <Field label="Property Name" error={editPropertyErrors.name} required>
          {#snippet children({ id, describedBy, invalid })}
            <Input
              {id}
              {describedBy}
              bind:value={editPropertyForm.name}
              error={invalid ? editPropertyErrors.name : null}
            />
          {/snippet}
        </Field>

        <Field label="County" error={editPropertyErrors.county} required>
          {#snippet children({ id, describedBy, invalid })}
            <SearchableSelect
              {id}
              {describedBy}
              value={editPropertyForm.countyId}
              options={countyOptions}
              placeholder="Select county"
              searchPlaceholder="Search counties…"
              required
              error={invalid ? editPropertyErrors.county : null}
              onchange={(val) => {
                editPropertyForm.countyId = val;
                editPropertyForm.townId = "";
              }}
            />
          {/snippet}
        </Field>

        <Field
          label="Town"
          error={editPropertyErrors.town}
          hint={!editPropertyForm.countyId
            ? "Select a county first"
            : undefined}
          required
        >
          {#snippet children({ id, describedBy, invalid })}
            <SearchableSelect
              {id}
              {describedBy}
              bind:value={editPropertyForm.townId}
              options={editTownOptions}
              placeholder={editPropertyForm.countyId
                ? "Select town"
                : "Select county first"}
              searchPlaceholder="Search towns…"
              required
              disabled={!editPropertyForm.countyId}
              error={invalid ? editPropertyErrors.town : null}
            />
          {/snippet}
        </Field>

        <Field label="Address">
          {#snippet children({ id, describedBy })}
            <Input {id} {describedBy} bind:value={editPropertyForm.address} />
          {/snippet}
        </Field>

        <Field label="Check-in Time">
          {#snippet children({ id, describedBy })}
            <Input
              {id}
              {describedBy}
              type="time"
              bind:value={editPropertyForm.checkInTime}
            />
          {/snippet}
        </Field>

        <Field label="Check-out Time">
          {#snippet children({ id, describedBy })}
            <Input
              {id}
              {describedBy}
              type="time"
              bind:value={editPropertyForm.checkOutTime}
            />
          {/snippet}
        </Field>

        <Field
          label="Deposit Required (%)"
          error={editPropertyErrors.depositPercent}
        >
          {#snippet children({ id, describedBy, invalid })}
            <Input
              {id}
              {describedBy}
              type="number"
              min="0"
              max="100"
              bind:value={editPropertyForm.depositPercent}
              error={invalid ? editPropertyErrors.depositPercent : null}
            />
          {/snippet}
        </Field>

        <Field label="Contact Phone">
          {#snippet children({ id, describedBy })}
            <Input
              {id}
              {describedBy}
              type="tel"
              bind:value={editPropertyForm.phone}
            />
          {/snippet}
        </Field>

        <div class="sm:col-span-2">
          <Field label="Contact Email">
            {#snippet children({ id, describedBy })}
              <Input
                {id}
                {describedBy}
                type="email"
                bind:value={editPropertyForm.email}
              />
            {/snippet}
          </Field>
        </div>

        <div class="sm:col-span-2 flex items-center gap-2 pt-1">
          <label
            class="flex items-center gap-2 text-sm text-ink cursor-pointer"
          >
            <input
              type="checkbox"
              bind:checked={editPropertyForm.isActive}
              class="size-4 rounded border-line text-ink focus:ring-ink"
            />
            <span>Property is active and accepting bookings</span>
          </label>
        </div>

        <div class="sm:col-span-2 flex justify-end gap-2 pt-2">
          <Button
            variant="secondary"
            onclick={closeEditProperty}
            disabled={editPropertyBusy}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            loading={editPropertyBusy}
            disabled={editPropertyBusy}
          >
            Save Changes
          </Button>
        </div>
      </form>
    </Modal>

    {#if loading && properties.length === 0}
      <div class="panel p-6 text-center text-sm text-ink-muted">
        Loading properties…
      </div>
    {:else if properties.length === 0}
      <div class="panel">
        <Empty
          title="No properties yet"
          description="Create the first property to begin setting up rooms and bookings."
        />
      </div>
    {:else if filteredProperties.length === 0}
      <div class="panel">
        <Empty
          title="No properties match your search"
          description="Try a different name, town or county."
        />
      </div>
    {:else}
      <Table
        label="Properties"
        minWidth="68rem"
        columns={[
          { key: "property", label: "Property" },
          { key: "location", label: "Location" },
          { key: "checktimes", label: "Check-in / out" },
          { key: "deposit", label: "Deposit", align: "right" },
          { key: "status", label: "Status" },
          { key: "actions", label: "Actions", align: "right" },
        ]}
        rows={filteredProperties}
      >
        {#snippet row(property)}
          <td class="px-4 py-3">
            <span class="font-medium text-ink">{property.name}</span>
            <span class="mt-0.5 block font-mono text-xs text-ink-faint">
              /{property.slug}
            </span>
          </td>
          <td class="px-4 py-3 text-ink-muted">
            {property.town}, {property.county}
            {#if property.phone}
              <span class="mt-0.5 block text-xs text-ink-faint">
                {property.phone}
              </span>
            {/if}
          </td>
          <td class="whitespace-nowrap px-4 py-3 text-ink-muted tabular-nums">
            {property.checkInTime} / {property.checkOutTime}
          </td>
          <td
            class="px-4 py-3 text-right font-medium text-ink tabular-nums"
            data-numeric
          >
            {property.depositPercent}%
          </td>
          <td class="px-4 py-3">
            {#if property.isActive}
              <Badge tone="success">Active</Badge>
            {:else}
              <Badge tone="neutral">Inactive</Badge>
            {/if}
          </td>
          <td class="px-4 py-3 text-right">
            <div
              class="flex justify-end items-center gap-1.5 whitespace-nowrap"
            >
              <Button
                size="sm"
                variant="secondary"
                onclick={() => openOwnerManagement(property)}
                title="Manage property owners"
              >
                Owners
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onclick={() => openEditProperty(property)}
                title="Edit property"
              >
                <Pencil class="size-3.5" />
              </Button>
            </div>
          </td>
        {/snippet}
      </Table>
    {/if}
  </div>
{/if}

<Modal
  title={ownerManagementProperty
    ? `Manage Owners — ${ownerManagementProperty.name}`
    : "Manage Owners"}
  open={ownerManagementProperty !== null}
  onclose={closeOwnerManagement}
  width="max-w-lg"
>
  <div class="space-y-4">
    <p class="text-sm text-ink-muted">
      Add existing users as owners or remove an owner’s access. Every property
      must keep at least one owner.
    </p>

    {#if ownerManagementError}
      <div class="rounded-md border border-error/30 bg-error/5 p-3">
        <p class="text-sm text-error">{ownerManagementError}</p>
        <Button
          size="sm"
          variant="secondary"
          onclick={() => void loadPropertyRoster()}
        >
          Retry
        </Button>
      </div>
    {:else if ownerManagementLoading}
      <div class="py-4 text-center text-sm text-ink-muted">
        Loading property owners…
      </div>
    {:else}
      <div class="space-y-2">
        {#if propertyOwners.length === 0}
          <p class="rounded-md bg-surface-muted p-3 text-sm text-ink-muted">
            This property currently has no owner.
          </p>
        {:else}
          {#each propertyOwners as owner (owner.id)}
            <div
              class="flex items-center justify-between gap-3 rounded-md border border-line p-3"
            >
              <div class="min-w-0">
                <p class="truncate text-sm font-medium text-ink">
                  {owner.name}
                </p>
                <p class="truncate text-xs text-ink-muted">{owner.email}</p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onclick={() => requestRemoveOwner(owner)}
                disabled={ownerManagementBusy ||
                  propertyOwners.length <= 1 ||
                  owner.userId === session.user?.id}
                title={owner.userId === session.user?.id
                  ? "You cannot remove your own roster entry"
                  : propertyOwners.length <= 1
                    ? "Assign another owner before removing the last owner"
                    : "Remove this owner"}
              >
                Remove
              </Button>
            </div>
          {/each}
        {/if}
      </div>

      <div class="space-y-3 border-t border-line pt-4">
        <div class="relative">
          <Search class="absolute left-2.5 top-2.5 size-4 text-ink-muted" />
          <input
            type="text"
            class="w-full rounded-md border border-line bg-surface py-2 pl-9 pr-3 text-sm text-ink placeholder:text-ink-faint focus:border-ink focus:outline-none"
            placeholder="Search accounts by name or email…"
            bind:value={ownerUserSearch}
            oninput={(event) =>
              queueOwnerAccountSearch(event.currentTarget.value)}
          />
        </div>
        <Field label="Add an owner">
          {#snippet children({ id, describedBy })}
            <SearchableSelect
              {id}
              {describedBy}
              bind:value={selectedOwnerId}
              placeholder="Select an account…"
              searchPlaceholder="Search accounts…"
              clearable
              options={assignableOwnerAccounts.map((account) => {
                const member = propertyRoster.find(
                  (entry) => entry.userId === account.id,
                );
                return {
                  value: account.id,
                  label: `${account.name} — ${account.email}${
                    member ? ` (promote from ${member.role})` : ""
                  }`,
                };
              })}
            />
          {/snippet}
        </Field>
        {#if assignableOwnerAccounts.length === 0}
          <p class="text-xs text-ink-muted">
            No other accounts are available. Create one in
            <a
              class="font-medium text-ink underline"
              href="/staff?view=accounts"
            >
              Accounts
            </a>, then assign them here.
          </p>
        {/if}
        <div class="flex justify-end">
          <Button
            onclick={() => void addOwner()}
            loading={ownerManagementBusy}
            disabled={!selectedOwnerId || ownerManagementBusy}
          >
            Add Owner
          </Button>
        </div>
      </div>
    {/if}
  </div>
</Modal>

<ConfirmDialog
  open={confirmRemoveOwner !== null}
  title="Remove property owner"
  description={`Remove ${confirmRemoveOwner?.name ?? "this owner"} from ${ownerManagementProperty?.name ?? "this property"}? They will lose owner access to it.`}
  confirmLabel="Remove owner"
  loading={ownerManagementBusy}
  onconfirm={() => void removeOwner()}
  oncancel={() => (confirmRemoveOwner = null)}
/>
