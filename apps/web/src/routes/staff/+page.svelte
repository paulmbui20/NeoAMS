<!--
  src/routes/staff/+page.svelte
  The roster of the property.

  An owner may add existing or new users to the property roster,
  change their role, and reset temporary passwords.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { page } from "$app/state";
  import { goto } from "$app/navigation";
  import { api, ApiError } from "$lib/api/client";
  import { session } from "$lib/api/session.svelte";
  import { workspace } from "$lib/api/workspace.svelte";
  import PageHeader from "$lib/components/shell/PageHeader.svelte";
  import PropertyRequired from "$lib/components/shell/PropertyRequired.svelte";
  import Badge from "$lib/components/ui/Badge.svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import ConfirmDialog from "$lib/components/ui/ConfirmDialog.svelte";
  import Empty from "$lib/components/ui/Empty.svelte";
  import Field from "$lib/components/ui/Field.svelte";
  import Input from "$lib/components/ui/Input.svelte";
  import SearchField from "$lib/components/ui/SearchField.svelte";
  import Select from "$lib/components/ui/Select.svelte";
  import Table from "$lib/components/ui/Table.svelte";
  import Modal from "$lib/components/ui/Modal.svelte";
  import { toast } from "$lib/components/ui/toast.svelte";
  import { roleLabel } from "$lib/ui/status";
  import {
    Plus,
    KeyRound,
    UserMinus,
    Search,
    UserCheck,
    UserPlus,
    RefreshCw,
  } from "lucide-svelte";

  type StaffMember = {
    id: number;
    userId: string;
    role: string;
    name: string;
    email: string;
    phone?: string | null;
    image?: string | null;
    banned: boolean;
    mustChangePassword: boolean;
    createdAt: string;
  };

  type Account = {
    id: string;
    name: string;
    email: string;
    role: string;
    phone?: string | null;
    image?: string | null;
    properties?: { id: number; name: string }[];
    banned?: boolean;
  };

  const roleOptions = [
    { value: "owner", label: "Owner" },
    { value: "manager", label: "Manager" },
    { value: "receptionist", label: "Receptionist" },
    { value: "accountant", label: "Accountant" },
    { value: "staff", label: "Staff" },
  ];

  let staff = $state<StaffMember[]>([]);
  let adminAccounts = $state<Account[]>([]);
  let adminEditTarget = $state<Account | null>(null);
  let adminEditName = $state("");
  let adminEditEmail = $state("");
  let adminEditPhone = $state("");
  let adminEditRole = $state("user");
  let adminEditImage = $state("");
  let adminEditImageFile = $state<File | null>(null);
  let adminEditImagePreview = $state("");
  let adminEditImageError = $state("");
  let adminEditBusy = $state(false);
  let adminCreateOpen = $state(false);
  let adminCreateBusy = $state(false);
  let adminCreateName = $state("");
  let adminCreateEmail = $state("");
  let adminCreatePassword = $state("");
  let adminResetTarget = $state<Account | null>(null);
  let adminResetPassword = $state("");
  let adminActionBusy = $state(false);
  let allUsers = $state<Account[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);
  // The property whose roster is currently in `staff`, so pending actions can
  // never pair a loaded member with a different workspace property.
  let rosterPropertyId = $state<number | null>(null);
  let loadSequence = 0;

  // Add staff modal state
  let adding = $state(false);
  let modalGeneration = 0;
  let mode = $state<"existing" | "new">("existing");
  let selectedUserId = $state("");
  let userSearchQuery = $state("");
  let name = $state("");
  let email = $state("");
  let tempPassword = $state("");
  let role = $state("staff");
  let busy = $state(false);
  let addSequence = 0;
  let addReconciling = $state(false);
  let fieldErrors = $state<Record<string, string>>({});

  let q = $state("");
  let confirmRemove = $state<{
    member: StaffMember;
    propertyId: number;
  } | null>(null);
  let removeBusy = $state(false);
  let banTarget = $state<{ member: StaffMember; propertyId: number } | null>(
    null,
  );
  let banBusy = $state(false);
  let unbanTarget = $state<{ member: StaffMember; propertyId: number } | null>(
    null,
  );
  let unbanBusy = $state(false);
  let resetTarget = $state<{
    member: StaffMember;
    propertyId: number;
  } | null>(null);
  let resetBusy = $state(false);
  let roleTarget = $state<{
    member: StaffMember;
    role: string;
    propertyId: number;
  } | null>(null);
  let roleBusy = $state(false);
  let editTarget = $state<StaffMember | null>(null);
  let editName = $state("");
  let editEmail = $state("");
  let editPhone = $state("");
  let editImage = $state("");
  let editImagePreview = $state("");
  let editImageFile = $state<File | null>(null);
  let editImageError = $state("");
  let editImageDragOver = $state(false);
  let editBusy = $state(false);

  function openEdit(member: StaffMember) {
    editTarget = member;
    editName = member.name;
    editEmail = member.email;
    editPhone = member.phone ?? "";
    editImage = member.image ?? "";
    editImagePreview = editImage
      ? editImage.startsWith("/")
        ? `/api/v1${editImage}`
        : editImage
      : "";
    editImageFile = null;
    editImageError = "";
  }

  function chooseProfileImage(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    selectProfileImage(input.files?.[0] ?? null, input);
  }

  function selectProfileImage(file: File | null, input?: HTMLInputElement) {
    if (editImagePreview.startsWith("blob:"))
      URL.revokeObjectURL(editImagePreview);
    editImagePreview = "";
    editImageError = "";
    if (!file) {
      editImageFile = null;
      return;
    }
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      editImageError = "Choose a JPEG, PNG, or WebP image.";
      if (input) input.value = "";
      editImageFile = null;
      return;
    }
    if (file.size === 0 || file.size > 5 * 1024 * 1024) {
      editImageError = "Image must be non-empty and no larger than 5 MB.";
      if (input) input.value = "";
      editImageFile = null;
      return;
    }
    editImageFile = file;
    editImagePreview = URL.createObjectURL(file);
  }

  async function saveEdit(event: SubmitEvent) {
    event.preventDefault();
    const target = editTarget;
    const propertyId = rosterPropertyId;
    if (!target || propertyId === null) return;
    editBusy = true;
    try {
      if (editImageFile) {
        const form = new FormData();
        form.append("file", editImageFile);
        const uploaded = await api.post<{ url: string }>(
          `/properties/${propertyId}/staff/${target.id}/account-image`,
          form,
        );
        editImage = uploaded.url;
        editImagePreview = `/api/v1${uploaded.url}`;
      }
      await api.patch(`/properties/${propertyId}/staff/${target.id}/account`, {
        name: editName.trim(),
        email: editEmail.trim(),
        phone: editPhone.trim() || null,
        image: editImage.trim() || null,
      });
      toast.success(
        "Account updated",
        `${editName.trim()}’s details were saved.`,
      );
      editTarget = null;
      await load();
    } catch (err) {
      toast.error(
        "Account could not be updated",
        err instanceof ApiError
          ? err.message
          : "Please check the details and try again.",
      );
    } finally {
      editBusy = false;
    }
  }

  const filteredStaff = $derived.by(() => {
    const term = q.trim().toLowerCase();
    if (!term) return staff;
    return staff.filter((member) =>
      [member.name, member.email, roleLabel(member.role)]
        .join(" ")
        .toLowerCase()
        .includes(term),
    );
  });

  const showAdminAccounts = $derived(
    session.isAdmin && page.url.searchParams.get("view") === "accounts",
  );

  async function loadAdminAccounts() {
    if (!session.isAdmin) return;
    try {
      const result = await api.get<{ data: Account[] }>("/admin/users", {
        query: { limit: 100, offset: 0 },
      });
      adminAccounts = result.data;
    } catch (err) {
      toast.error(
        "Could not load accounts",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    }
  }

  function openAdminEdit(account: Account) {
    adminEditTarget = account;
    adminEditName = account.name;
    adminEditEmail = account.email;
    adminEditRole = account.role;
    adminEditPhone = account.phone ?? "";
    adminEditImage = account.image ?? "";
    adminEditImagePreview = adminEditImage
      ? adminEditImage.startsWith("/")
        ? `/api/v1${adminEditImage}`
        : adminEditImage
      : "";
    adminEditImageFile = null;
    adminEditImageError = "";
  }

  function chooseAdminImage(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    if (adminEditImagePreview.startsWith("blob:"))
      URL.revokeObjectURL(adminEditImagePreview);
    adminEditImagePreview = "";
    adminEditImageError = "";
    if (!file) {
      adminEditImageFile = null;
      return;
    }
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      !file.size ||
      file.size > 5 * 1024 * 1024
    ) {
      adminEditImageError =
        "Choose a non-empty JPEG, PNG, or WebP image up to 5 MB.";
      input.value = "";
      adminEditImageFile = null;
      return;
    }
    adminEditImageFile = file;
    adminEditImagePreview = URL.createObjectURL(file);
  }

  async function saveAdminEdit(event: SubmitEvent) {
    event.preventDefault();
    const target = adminEditTarget;
    if (!target) return;
    adminEditBusy = true;
    try {
      if (adminEditImageFile) {
        const form = new FormData();
        form.append("file", adminEditImageFile);
        const uploaded = await api.post<{ url: string }>(
          "/admin/uploads",
          form,
        );
        adminEditImage = uploaded.url;
      }
      await api.patch(`/admin/users/${target.id}`, {
        name: adminEditName.trim(),
        email: adminEditEmail.trim(),
        role: adminEditRole,
        phone: adminEditPhone.trim() || null,
        image: adminEditImage || null,
      });
      toast.success("Account updated");
      adminEditTarget = null;
      await loadAdminAccounts();
    } catch (err) {
      toast.error(
        "Account could not be updated",
        err instanceof ApiError
          ? err.message
          : "Please check the details and try again.",
      );
    } finally {
      adminEditBusy = false;
    }
  }

  async function createAdminAccount(event: SubmitEvent) {
    event.preventDefault();
    adminCreateBusy = true;
    try {
      await api.post("/admin/users", {
        name: adminCreateName.trim(),
        email: adminCreateEmail.trim(),
        role: "user",
        tempPassword: adminCreatePassword,
        mustChangePassword: true,
      });
      toast.success(
        "Account created",
        "The user must change their password after signing in.",
      );
      adminCreateOpen = false;
      adminCreateName = "";
      adminCreateEmail = "";
      adminCreatePassword = "";
      await loadAdminAccounts();
    } catch (err) {
      toast.error(
        "Account could not be created",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      adminCreateBusy = false;
    }
  }

  async function toggleAdminBan(account: Account) {
    adminActionBusy = true;
    try {
      await api.post(
        `/admin/users/${account.id}/${account.banned ? "unban" : "ban"}`,
        account.banned ? {} : { reason: "Disabled by administrator" },
      );
      toast.success(account.banned ? "Account unbanned" : "Account banned");
      await loadAdminAccounts();
    } catch (err) {
      toast.error(
        "Could not update account status",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      adminActionBusy = false;
    }
  }

  async function resetAdminPassword(event: SubmitEvent) {
    event.preventDefault();
    if (!adminResetTarget) return;
    adminActionBusy = true;
    try {
      await api.post(`/admin/users/${adminResetTarget.id}/reset-password`, {
        newPassword: adminResetPassword,
      });
      toast.success(
        "Password reset",
        "The user's existing sessions have been revoked.",
      );
      adminResetTarget = null;
      adminResetPassword = "";
    } catch (err) {
      toast.error(
        "Could not reset password",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      adminActionBusy = false;
    }
  }

  async function load() {
    const propertyId = workspace.currentId;
    const sequence = ++loadSequence;
    if (propertyId === null) {
      staff = [];
      rosterPropertyId = null;
      loading = false;
      return;
    }
    loading = true;
    error = null;
    try {
      const result = await api.get<{ data: StaffMember[] }>(
        `/properties/${propertyId}/staff`,
      );
      if (sequence !== loadSequence) return;
      staff = result.data;
      rosterPropertyId = propertyId;
    } catch (err) {
      if (sequence !== loadSequence) return;
      error =
        err instanceof ApiError && err.status === 403
          ? "Only an owner may look at the roster of a property."
          : err instanceof ApiError
            ? err.message
            : "The roster could not be loaded.";
      staff = [];
      rosterPropertyId = null;
    } finally {
      if (sequence === loadSequence) loading = false;
    }
  }

  async function loadUsersIfAdmin() {
    if (!session.isAdmin) return;
    try {
      const res = await api.get<{ data: Account[] }>("/admin/users", {
        query: { limit: 100, offset: 0 },
      });
      allUsers = res.data;
      if (allUsers.length > 0 && !selectedUserId) {
        selectedUserId = allUsers[0].id;
      }
    } catch {
      allUsers = [];
    }
  }

  function openAddModal() {
    fieldErrors = {};
    name = "";
    email = "";
    tempPassword = "";
    role = "staff";
    mode = allUsers.length > 0 ? "existing" : "new";
    modalGeneration++;
    adding = true;
    void loadUsersIfAdmin();
  }

  function check(): boolean {
    const problems: Record<string, string> = {};
    if (mode === "existing") {
      if (!selectedUserId) problems.selectedUserId = "Please choose a user";
    } else {
      if (!name.trim()) problems.name = "A name is required.";
      if (!email.trim()) problems.email = "An email address is required.";
      else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
        problems.email = "Invalid email format.";
      if (tempPassword.length < 10)
        problems.tempPassword = "Use at least 10 characters.";
    }
    fieldErrors = problems;
    return Object.keys(problems).length === 0;
  }

  async function add(event: SubmitEvent) {
    event.preventDefault();
    const propertyId = workspace.currentId;
    if (propertyId === null || !check()) return;

    // The request that owns this submission. A newer submission increments the
    // sequence, so an earlier one cannot clear its busy state or close its
    // modal.
    const request = ++addSequence;
    const submittedModalGeneration = modalGeneration;
    const submittedPropertyId = propertyId;
    const submittedMode = mode;
    const submittedUserId = selectedUserId;
    const submittedEmail = email.trim();
    const submittedName = name.trim();
    const submittedRole = role;

    busy = true;
    let added = false;
    let timedOut = false;
    const controller = new AbortController();
    // Bound the POST so a stalled request cannot trap the dialog.
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const payload =
        submittedMode === "existing"
          ? { userId: submittedUserId, role: submittedRole }
          : {
              name: submittedName,
              email: submittedEmail,
              tempPassword,
              role: submittedRole,
            };

      await api.post(`/properties/${propertyId}/staff`, payload, {
        signal: controller.signal,
      });
      added = true;
      toast.success(
        "Added to roster",
        submittedMode === "new"
          ? `${submittedName} must change the temporary password before working.`
          : "User assigned to property.",
      );
    } catch (err) {
      if ((err as Error)?.name === "AbortError") {
        timedOut = true;
        addReconciling = true;
        toast.error(
          "No answer from the server",
          "The request timed out. The roster will be refreshed; check it before trying again.",
        );
      } else {
        toast.error(
          "Could not add staff member",
          err instanceof ApiError ? err.message : "Please try again.",
        );
      }
    } finally {
      clearTimeout(timer);
      if (request === addSequence) busy = false;
    }

    if (request !== addSequence) return;

    // The POST is done, so the dialog may close while the roster reloads.
    if (added && submittedModalGeneration === modalGeneration) adding = false;

    // A timed-out POST may still have added the member. Fetch the property
    // roster directly (independent of loadSequence display race checks) to check
    // if the person was added.
    if (added || timedOut) {
      let mine = false;
      try {
        const result = await api.get<{ data: StaffMember[] }>(
          `/properties/${submittedPropertyId}/staff`,
        );
        mine = result.data.some((member) =>
          submittedMode === "existing"
            ? member.userId === submittedUserId
            : member.email.toLowerCase() === submittedEmail.toLowerCase(),
        );
      } catch {
        // Fallback to display staff if fetch fails
        mine = staff.some((member) =>
          submittedMode === "existing"
            ? member.userId === submittedUserId
            : member.email.toLowerCase() === submittedEmail.toLowerCase(),
        );
      }

      if (request === addSequence) {
        addReconciling = false;
        if (mine) {
          if (submittedModalGeneration === modalGeneration) adding = false;
          toast.success(
            "Added to roster",
            submittedMode === "new"
              ? `${submittedName} must change the temporary password before working.`
              : "User assigned to property.",
          );
        }
      }

      // Also trigger a normal load to update the page if viewing this property
      await load();
    }
  }

  function requestRoleChange(member: StaffMember, nextRole: string) {
    if (nextRole === member.role) return;
    const propertyId = rosterPropertyId;
    if (propertyId === null) return;
    roleTarget = { member, role: nextRole, propertyId };
  }

  async function applyRoleChange() {
    const target = roleTarget;
    if (target === null) return;
    roleBusy = true;
    try {
      await api.patch(
        `/properties/${target.propertyId}/staff/${target.member.id}`,
        {
          role: target.role,
        },
      );
      toast.success(
        "Role changed",
        `${target.member.name} is now ${roleLabel(target.role).toLowerCase()}.`,
      );
      roleTarget = null;
      await load();
    } catch (err) {
      toast.error(
        "Role could not be changed",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      roleBusy = false;
    }
  }

  function requestResetPassword(member: StaffMember) {
    const propertyId = rosterPropertyId;
    if (propertyId === null) return;
    resetTarget = { member, propertyId };
  }

  async function resetPassword() {
    const target = resetTarget;
    if (target === null) return;
    const member = target.member;
    resetBusy = true;
    const generated = `Neo${Math.random().toString(36).slice(2, 8)}${Math.floor(
      Math.random() * 100,
    )}`;
    try {
      await api.post(
        `/properties/${target.propertyId}/staff/${member.id}/reset-password`,
        { newPassword: generated },
      );
      toast.success(`Temporary password for ${member.name}`, generated);
      resetTarget = null;
    } catch (err) {
      toast.error(
        "Password could not be reset",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      resetBusy = false;
    }
  }

  function requestRemove(member: StaffMember) {
    const propertyId = rosterPropertyId;
    if (propertyId === null) return;
    confirmRemove = { member, propertyId };
  }

  async function remove() {
    const target = confirmRemove;
    if (target === null) return;
    const member = target.member;
    removeBusy = true;
    try {
      await api.delete(`/properties/${target.propertyId}/staff/${member.id}`);
      toast.success("Removed from roster", `${member.name} has been removed.`);
      confirmRemove = null;
      await load();
    } catch (err) {
      toast.error(
        "Could not remove member",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      removeBusy = false;
    }
  }

  async function banStaffAccount() {
    const target = banTarget;
    if (!target) return;
    banBusy = true;
    try {
      await api.post(
        `/properties/${target.propertyId}/staff/${target.member.id}/ban`,
        { reason: "Suspended by property administrator" },
      );
      toast.success(
        "Account banned",
        `${target.member.name} can no longer sign in.`,
      );
      banTarget = null;
      await load();
    } catch (err) {
      toast.error(
        "Could not ban account",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      banBusy = false;
    }
  }

  async function unbanStaffAccount() {
    const target = unbanTarget;
    if (!target) return;
    unbanBusy = true;
    try {
      await api.post(
        `/properties/${target.propertyId}/staff/${target.member.id}/unban`,
      );
      toast.success(
        "Account unbanned",
        `${target.member.name} can sign in again.`,
      );
      unbanTarget = null;
      await load();
    } catch (err) {
      toast.error(
        "Could not unban account",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      unbanBusy = false;
    }
  }

  onMount(async () => {
    if (!session.loading && !session.isSignedIn) {
      await goto("/login", { replaceState: true });
      return;
    }
    await workspace.load();
    await loadUsersIfAdmin();
    if (session.isAdmin && page.url.searchParams.get("view") === "accounts")
      await loadAdminAccounts();
  });

  $effect(() => {
    const id = workspace.currentId;
    // Drop the previous property's roster and any pending confirmation before
    // acting on the newly selected property.
    staff = [];
    rosterPropertyId = null;
    roleTarget = null;
    resetTarget = null;
    confirmRemove = null;
    if (id !== null && session.isSignedIn) void load();
  });

  const filteredUsers = $derived(
    allUsers.filter((u) => {
      // Don't show users already on this property roster
      if (staff.some((s) => s.userId === u.id)) return false;
      if (!userSearchQuery.trim()) return true;
      const q = userSearchQuery.toLowerCase();
      return (
        u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)
      );
    }),
  );
</script>

<PageHeader
  title={showAdminAccounts ? "Accounts" : "Staff"}
  description={showAdminAccounts
    ? "All user accounts and their property assignments."
    : "The roster of the property and who is allowed to work here."}
>
  {#snippet actions()}
    <div class="flex items-center gap-2">
      <Button
        variant="secondary"
        onclick={() => void load()}
        disabled={loading}
        title="Refresh roster"
      >
        <RefreshCw class="size-4 {loading ? 'animate-spin' : ''}" />
        <span class="sr-only">Refresh</span>
      </Button>
      {#if showAdminAccounts}
        <Button variant="secondary" onclick={() => goto("/staff")}
          >Property staff</Button
        >
        <Button onclick={() => (adminCreateOpen = true)}>
          <UserPlus class="mr-1.5 size-4" />Create account
        </Button>
      {:else if session.isAdmin}
        <Button
          variant="secondary"
          onclick={() => {
            void goto("/staff?view=accounts");
            void loadAdminAccounts();
          }}>All accounts</Button
        >
      {/if}
      {#if !showAdminAccounts}<Button onclick={openAddModal}>
          <Plus class="size-4 mr-1.5" />
          Add Member
        </Button>{/if}
    </div>
  {/snippet}
</PageHeader>

{#if showAdminAccounts}
  <div class="space-y-3">
    <SearchField
      bind:value={q}
      placeholder="Search accounts…"
      label="Search accounts"
      class="sm:max-w-sm"
    />
    <div class="panel overflow-x-auto">
      <table class="w-full text-left text-sm">
        <thead
          ><tr class="border-b border-line text-ink-muted"
            ><th class="p-3">Name</th><th class="p-3">Email</th><th class="p-3"
              >Global role</th
            ><th class="p-3">Property</th><th class="p-3">Phone</th><th
              class="p-3">Status</th
            ><th class="p-3">Actions</th></tr
          ></thead
        >
        <tbody
          >{#each adminAccounts.filter((account) => !q.trim() || `${account.name} ${account.email}`
                .toLowerCase()
                .includes(q.trim().toLowerCase())) as account (account.id)}
            <tr class="border-b border-line last:border-0"
              ><td class="p-3 font-medium">{account.name}</td><td class="p-3"
                >{account.email}</td
              ><td class="p-3">{roleLabel(account.role)}</td><td class="p-3"
                >{account.properties?.map((p) => p.name).join(", ") || "—"}</td
              ><td class="p-3">{account.phone || "—"}</td><td class="p-3"
                >{account.banned ? "Banned" : "Active"}</td
              ><td class="p-3"
                ><div class="flex gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    onclick={() => openAdminEdit(account)}>Edit</Button
                  ><Button
                    size="sm"
                    variant="secondary"
                    disabled={adminActionBusy}
                    onclick={() => toggleAdminBan(account)}
                    >{account.banned ? "Unban" : "Ban"}</Button
                  ><Button
                    size="sm"
                    variant="secondary"
                    onclick={() => {
                      adminResetTarget = account;
                      adminResetPassword = "";
                    }}>Reset</Button
                  >
                </div></td
              ></tr
            >
          {/each}</tbody
        >
      </table>
    </div>
  </div>
{:else if !workspace.ready}
  <div class="panel p-6 text-center text-sm text-ink-muted">Loading…</div>
{:else if !workspace.currentId}
  <PropertyRequired />
{:else if error}
  <div class="panel p-6">
    <p class="text-sm text-error">{error}</p>
  </div>
{:else}
  <div class="space-y-4">
    <div
      class="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <SearchField
        bind:value={q}
        placeholder="Search staff…"
        label="Search staff roster"
        class="sm:max-w-xs"
      />
      {#if q}
        <p class="text-xs text-ink-muted">
          {filteredStaff.length} of {staff.length} shown
        </p>
      {/if}
    </div>

    {#if loading && staff.length === 0}
      <div class="panel p-6 text-center text-sm text-ink-muted">
        Loading roster…
      </div>
    {:else if staff.length === 0}
      <div class="panel">
        <Empty
          title="Nobody on the roster"
          description="Add team members to allow them to manage bookings and rooms in this property."
        />
      </div>
    {:else if filteredStaff.length === 0}
      <div class="panel">
        <Empty
          title="No staff match your search"
          description="Try a different name, email or role."
        />
      </div>
    {:else}
      <Table
        label="Staff roster"
        minWidth="52rem"
        columns={[
          { key: "member", label: "Staff member" },
          { key: "email", label: "Email" },
          { key: "role", label: "Assigned role" },
          { key: "status", label: "Account status" },
          { key: "actions", label: "Actions", align: "right" },
        ]}
        rows={filteredStaff}
      >
        {#snippet row(member)}
          <td class="px-4 py-3 font-medium text-ink">{member.name}</td>
          <td class="px-4 py-3 text-ink-muted">{member.email}</td>
          <td class="px-4 py-3">
            {#if session.isAdmin || workspace.current?.role === "owner"}
              <div class="w-36">
                <Select
                  value={roleTarget?.member.id === member.id
                    ? roleTarget.role
                    : member.role}
                  options={roleOptions}
                  disabled={rosterPropertyId === null}
                  onchange={(next) => requestRoleChange(member, next)}
                />
              </div>
            {:else}
              <Badge>{roleLabel(member.role)}</Badge>
            {/if}
          </td>
          <td class="px-4 py-3">
            {#if member.banned}
              <Badge tone="error">Banned</Badge>
            {:else if member.mustChangePassword}
              <Badge tone="warning">Must change password</Badge>
            {:else}
              <Badge tone="success">Active</Badge>
            {/if}
          </td>
          <td class="px-4 py-3 text-right">
            <div
              class="flex justify-end items-center gap-1.5 whitespace-nowrap"
            >
              <Button
                size="sm"
                variant="secondary"
                onclick={() => openEdit(member)}
                disabled={rosterPropertyId === null}
              >
                Edit
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onclick={() => requestResetPassword(member)}
                disabled={rosterPropertyId === null}
                title="Generate temporary password"
              >
                <KeyRound class="size-3.5 mr-1" />
                Reset
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onclick={() => requestRemove(member)}
                disabled={rosterPropertyId === null}
                title="Remove from roster"
              >
                <UserMinus class="size-3.5 text-error" />
              </Button>
              {#if member.banned && member.userId !== session.user?.id}
                <Button
                  size="sm"
                  variant="secondary"
                  onclick={() => {
                    if (rosterPropertyId !== null)
                      unbanTarget = { member, propertyId: rosterPropertyId };
                  }}
                  disabled={rosterPropertyId === null}
                  title="Unban account"
                >
                  Unban
                </Button>
              {:else if !member.banned && member.userId !== session.user?.id}
                <Button
                  size="sm"
                  variant="ghost"
                  onclick={() => {
                    if (rosterPropertyId !== null)
                      banTarget = { member, propertyId: rosterPropertyId };
                  }}
                  disabled={rosterPropertyId === null}
                  title="Ban account"
                >
                  Ban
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
  title="Edit account details"
  open={adminEditTarget !== null}
  onclose={() => {
    if (!adminEditBusy) adminEditTarget = null;
  }}
  width="max-w-lg"
>
  <form class="space-y-4" onsubmit={saveAdminEdit}>
    <Field label="Name"
      ><Input bind:value={adminEditName} required maxlength={100} /></Field
    >
    <Field label="Email"
      ><Input type="email" bind:value={adminEditEmail} required /></Field
    >
    <Field label="Phone (Kenya)"
      ><Input bind:value={adminEditPhone} placeholder="0712 345 678" /></Field
    >
    <Field label="Global role"
      ><select
        class="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm"
        bind:value={adminEditRole}
        ><option value="user">User</option><option value="admin"
          >Administrator</option
        ></select
      ></Field
    >
    <Field label="Profile picture"
      ><input
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onchange={chooseAdminImage}
        class="block w-full cursor-pointer rounded-md border border-line bg-surface p-2 text-sm hover:border-ink"
      /><small class="text-xs text-ink-muted"
        >JPEG, PNG, or WebP; maximum 5 MB.</small
      >{#if adminEditImageError}<p role="alert" class="text-xs text-error">
          {adminEditImageError}
        </p>{/if}{#if adminEditImagePreview}<img
          src={adminEditImagePreview}
          alt="Profile preview"
          class="mt-2 size-20 rounded-full object-cover"
        />{/if}</Field
    >
    <div class="flex justify-end gap-2">
      <Button
        type="button"
        variant="ghost"
        onclick={() => (adminEditTarget = null)}
        disabled={adminEditBusy}>Cancel</Button
      ><Button type="submit" disabled={adminEditBusy}
        >{adminEditBusy ? "Saving…" : "Save details"}</Button
      >
    </div>
  </form>
</Modal>

<Modal
  title="Create account"
  open={adminCreateOpen}
  onclose={() => {
    if (!adminCreateBusy) adminCreateOpen = false;
  }}
  width="max-w-lg"
>
  <form class="space-y-4" onsubmit={createAdminAccount}>
    <Field label="Name"
      ><Input bind:value={adminCreateName} required maxlength={100} /></Field
    >
    <Field label="Email"
      ><Input type="email" bind:value={adminCreateEmail} required /></Field
    >
    <Field label="Temporary password"
      ><Input
        type="password"
        bind:value={adminCreatePassword}
        required
        minlength={10}
        autocomplete="new-password"
      /></Field
    >
    <p class="text-xs text-ink-muted">
      New accounts start as standard users and must change this password after
      signing in.
    </p>
    <div class="flex justify-end gap-2">
      <Button
        type="button"
        variant="ghost"
        onclick={() => (adminCreateOpen = false)}
        disabled={adminCreateBusy}>Cancel</Button
      ><Button type="submit" disabled={adminCreateBusy}
        >{adminCreateBusy ? "Creating…" : "Create account"}</Button
      >
    </div>
  </form>
</Modal>

<Modal
  title="Reset account password"
  open={adminResetTarget !== null}
  onclose={() => {
    if (!adminActionBusy) adminResetTarget = null;
  }}
  width="max-w-lg"
>
  <form class="space-y-4" onsubmit={resetAdminPassword}>
    <p class="text-sm text-ink-muted">
      Set a new password for {adminResetTarget?.name}. Active sessions will be
      revoked.
    </p>
    <Field label="New password"
      ><Input
        type="password"
        bind:value={adminResetPassword}
        required
        minlength={10}
        autocomplete="new-password"
      /></Field
    >
    <div class="flex justify-end gap-2">
      <Button
        type="button"
        variant="ghost"
        onclick={() => (adminResetTarget = null)}
        disabled={adminActionBusy}>Cancel</Button
      ><Button type="submit" disabled={adminActionBusy}
        >{adminActionBusy ? "Resetting…" : "Reset password"}</Button
      >
    </div>
  </form>
</Modal>

<!-- Add Staff Modal -->
<Modal
  title="Add Staff Member"
  open={adding}
  onclose={() => {
    if (!busy) adding = false;
  }}
  width="max-w-lg"
>
  <form id="add-staff-form" class="space-y-4" onsubmit={add} novalidate>
    {#if allUsers.length > 0}
      <!-- Mode selection toggle -->
      <div class="flex rounded-lg border border-line bg-surface-muted p-1">
        <button
          type="button"
          class="flex-1 flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors cursor-pointer {mode ===
          'existing'
            ? 'bg-surface text-ink shadow-xs'
            : 'text-ink-muted hover:text-ink'}"
          onclick={() => (mode = "existing")}
        >
          <UserCheck class="size-3.5" />
          Pick Existing User ({allUsers.length})
        </button>
        <button
          type="button"
          class="flex-1 flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors cursor-pointer {mode ===
          'new'
            ? 'bg-surface text-ink shadow-xs'
            : 'text-ink-muted hover:text-ink'}"
          onclick={() => (mode = "new")}
        >
          <UserPlus class="size-3.5" />
          Create New Account
        </button>
      </div>
    {/if}

    {#if mode === "existing" && allUsers.length > 0}
      <div class="space-y-3">
        <div class="relative">
          <Search class="absolute left-2.5 top-2.5 size-4 text-ink-muted" />
          <input
            type="text"
            class="w-full rounded-md border border-line bg-surface py-2 pl-9 pr-3 text-sm text-ink placeholder:text-ink-faint focus:border-ink focus:outline-none"
            placeholder="Search users by name or email…"
            bind:value={userSearchQuery}
          />
        </div>

        {#if fieldErrors.selectedUserId}
          <p class="text-xs text-error">{fieldErrors.selectedUserId}</p>
        {/if}

        <div
          class="max-h-48 overflow-y-auto divide-y divide-line rounded-lg border border-line bg-surface"
        >
          {#if filteredUsers.length === 0}
            <div class="p-3 text-center text-xs text-ink-muted">
              No available users found. Switch to "Create New Account".
            </div>
          {:else}
            {#each filteredUsers as user (user.id)}
              <label
                class="flex items-center gap-3 p-2.5 hover:bg-surface-muted cursor-pointer transition-colors"
              >
                <input
                  type="radio"
                  name="selectedStaffUser"
                  value={user.id}
                  checked={selectedUserId === user.id}
                  onchange={() => (selectedUserId = user.id)}
                  class="size-4 text-ink focus:ring-ink"
                />
                <div class="min-w-0 flex-1">
                  <p class="text-xs font-medium text-ink">{user.name}</p>
                  <p class="text-xs text-ink-muted">{user.email}</p>
                </div>
              </label>
            {/each}
          {/if}
        </div>
      </div>
    {:else}
      <div class="space-y-3">
        <Field label="Full Name" error={fieldErrors.name} required>
          {#snippet children({ id, describedBy, invalid })}
            <Input
              {id}
              {describedBy}
              bind:value={name}
              error={invalid ? fieldErrors.name : null}
              autocomplete="name"
              placeholder="Jane Mwangi"
              required
            />
          {/snippet}
        </Field>

        <Field label="Email Address" error={fieldErrors.email} required>
          {#snippet children({ id, describedBy, invalid })}
            <Input
              {id}
              {describedBy}
              type="email"
              bind:value={email}
              error={invalid ? fieldErrors.email : null}
              autocomplete="email"
              placeholder="jane@property.com"
              required
            />
          {/snippet}
        </Field>

        <Field
          label="Temporary Password"
          error={fieldErrors.tempPassword}
          hint="At least 10 characters. User must change on first login."
          required
        >
          {#snippet children({ id, describedBy, invalid })}
            <Input
              {id}
              {describedBy}
              type="password"
              bind:value={tempPassword}
              error={invalid ? fieldErrors.tempPassword : null}
              autocomplete="off"
              required
            />
          {/snippet}
        </Field>
      </div>
    {/if}

    <Field label="Property Role" required>
      {#snippet children({ id, describedBy })}
        <Select {id} {describedBy} bind:value={role} options={roleOptions} />
      {/snippet}
    </Field>
  </form>

  {#snippet footer()}
    <div class="flex justify-end gap-2">
      <Button
        variant="secondary"
        onclick={() => (adding = false)}
        disabled={busy}
      >
        Cancel
      </Button>
      <Button
        form="add-staff-form"
        type="submit"
        loading={busy}
        disabled={busy || addReconciling}
      >
        Add to Roster
      </Button>
    </div>
  {/snippet}
</Modal>

<Modal
  title="Edit account details"
  open={editTarget !== null}
  onclose={() => {
    if (!editBusy) editTarget = null;
  }}
  width="max-w-lg"
>
  <form class="space-y-4" onsubmit={saveEdit}>
    <Field label="Name">
      <Input bind:value={editName} required maxlength={100} />
    </Field>
    <Field label="Email">
      <Input type="email" bind:value={editEmail} required />
    </Field>
    <Field label="Phone (Kenya)">
      <Input bind:value={editPhone} placeholder="0712 345 678" />
    </Field>
    <Field label="Profile picture">
      <label
        class="flex min-h-32 w-full cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-line bg-surface-muted px-5 py-5 text-center transition-colors hover:border-ink hover:bg-surface focus-within:outline-none focus-within:ring-2 focus-within:ring-ink {editImageDragOver
          ? 'border-ink bg-surface'
          : ''}"
        ondragover={(event) => {
          event.preventDefault();
          editImageDragOver = true;
        }}
        ondragleave={() => (editImageDragOver = false)}
        ondrop={(event) => {
          event.preventDefault();
          editImageDragOver = false;
          selectProfileImage(event.dataTransfer?.files?.[0] ?? null);
        }}
      >
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onchange={chooseProfileImage}
          class="sr-only"
          aria-label="Choose profile picture"
        />
        <span class="text-sm font-semibold text-ink"
          >{editImageFile
            ? "Image selected"
            : "Drop an image here or click to browse"}</span
        >
        <span class="mt-1 text-xs text-ink-muted"
          >JPEG, PNG, or WebP · up to 5 MB</span
        >
      </label>
      {#if editImageError}<p class="text-xs text-error">
          {editImageError}
        </p>{/if}
      {#if editImageFile}<p class="text-xs text-ink-muted">
          Selected: {editImageFile.name}
        </p>{/if}
      {#if editImagePreview}<img
          src={editImagePreview}
          alt="Profile preview"
          class="mt-3 size-24 rounded-full border border-line object-cover"
        />{/if}
    </Field>
    <div class="flex justify-end gap-2">
      <Button
        type="button"
        variant="ghost"
        onclick={() => (editTarget = null)}
        disabled={editBusy}
      >
        Cancel
      </Button>
      <Button type="submit" disabled={editBusy}>
        {editBusy ? "Saving…" : "Save details"}
      </Button>
    </div>
  </form>
</Modal>

<ConfirmDialog
  open={resetTarget !== null}
  title="Reset password"
  description={`Generate a temporary password for ${resetTarget?.member.name ?? "this member"}? Their current password will stop working immediately.`}
  confirmLabel="Reset password"
  loading={resetBusy}
  onconfirm={() => void resetPassword()}
  oncancel={() => (resetTarget = null)}
/>

<ConfirmDialog
  open={roleTarget !== null}
  title="Change staff role"
  description={roleTarget
    ? `Change ${roleTarget.member.name} from ${roleLabel(roleTarget.member.role)} to ${roleLabel(roleTarget.role)}?`
    : ""}
  confirmLabel="Change role"
  tone={roleTarget?.role === "owner" ? "danger" : "default"}
  loading={roleBusy}
  onconfirm={() => void applyRoleChange()}
  oncancel={() => (roleTarget = null)}
/>

<ConfirmDialog
  open={confirmRemove !== null}
  title="Remove from roster"
  description={`Remove ${confirmRemove?.member.name ?? "this member"} from this property? They will no longer have access.`}
  confirmLabel="Remove member"
  loading={removeBusy}
  onconfirm={() => void remove()}
  oncancel={() => (confirmRemove = null)}
/>

<ConfirmDialog
  open={banTarget !== null}
  title="Ban account"
  description={`Ban ${banTarget?.member.name ?? "this account"}? They will be signed out and unable to sign in.`}
  confirmLabel="Ban account"
  loading={banBusy}
  onconfirm={() => void banStaffAccount()}
  oncancel={() => (banTarget = null)}
/>

<ConfirmDialog
  open={unbanTarget !== null}
  title="Unban account"
  description={`Restore sign-in access for ${unbanTarget?.member.name ?? "this account"}?`}
  confirmLabel="Unban account"
  tone="default"
  loading={unbanBusy}
  onconfirm={() => void unbanStaffAccount()}
  oncancel={() => (unbanTarget = null)}
/>
