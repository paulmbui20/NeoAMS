<!--
  src/routes/admin/accounts/+page.svelte
  Global administrator's view of all user accounts in the installation.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { goto } from "$app/navigation";
  import { api, ApiError } from "$lib/api/client";
  import { session } from "$lib/api/session.svelte";
  import PageHeader from "$lib/components/shell/PageHeader.svelte";
  import Badge from "$lib/components/ui/Badge.svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import ConfirmDialog from "$lib/components/ui/ConfirmDialog.svelte";
  import Empty from "$lib/components/ui/Empty.svelte";
  import Field from "$lib/components/ui/Field.svelte";
  import Input from "$lib/components/ui/Input.svelte";
  import Modal from "$lib/components/ui/Modal.svelte";
  import SearchField from "$lib/components/ui/SearchField.svelte";
  import Select from "$lib/components/ui/Select.svelte";
  import Table from "$lib/components/ui/Table.svelte";
  import { toast } from "$lib/components/ui/toast.svelte";
  import { formatDate, roleLabel } from "$lib/ui/status";
  import { Plus, KeyRound, Ban, CheckCircle2, RefreshCw } from "lucide-svelte";

  type Account = {
    id: string;
    name: string;
    email: string;
    role: string;
    banned: boolean;
    banReason: string | null;
    mustChangePassword: boolean;
    emailVerified: boolean;
    createdAt: string;
  };

  let accounts = $state<Account[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);

  let addingAccount = $state(false);
  let accountName = $state("");
  let accountEmail = $state("");
  let accountRole = $state("user");
  let accountPassword = $state("");
  let accountBusy = $state(false);

  let q = $state("");
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let loadSequence = 0;
  let resetTarget = $state<Account | null>(null);
  let resetBusy = $state(false);
  let roleTarget = $state<{ account: Account; role: string } | null>(null);
  let roleBusy = $state(false);
  let banTarget = $state<Account | null>(null);
  let banReason = $state("");
  let banBusy = $state(false);

  function searchAccounts() {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      void load();
    }, 250);
  }

  async function load() {
    const requestId = ++loadSequence;
    loading = true;
    error = null;
    try {
      const userResult = await api.get<{ data: Account[] }>("/admin/users", {
        query: { limit: 100, offset: 0, q: q.trim().slice(0, 60) || undefined },
      });
      if (requestId !== loadSequence) return;
      accounts = userResult.data;
    } catch (err) {
      if (requestId !== loadSequence) return;
      error =
        err instanceof ApiError && err.status === 403
          ? "This area is for system administrators."
          : err instanceof ApiError
            ? err.message
            : "Accounts could not be loaded.";
      accounts = [];
    } finally {
      if (requestId === loadSequence) loading = false;
    }
  }

  async function submitAddAccount(e: SubmitEvent) {
    e.preventDefault();
    if (!accountName.trim() || !accountEmail.trim()) {
      toast.error("Name and email are required");
      return;
    }
    accountBusy = true;
    try {
      await api.post("/admin/users", {
        name: accountName.trim(),
        email: accountEmail.trim(),
        role: accountRole,
        tempPassword: accountPassword || undefined,
      });
      toast.success(
        "Account created",
        accountPassword
          ? "User must change their temporary password."
          : "User account is active.",
      );
      accountName = "";
      accountEmail = "";
      accountRole = "user";
      accountPassword = "";
      addingAccount = false;
      await load();
    } catch (err) {
      toast.error(
        "Could not create account",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      accountBusy = false;
    }
  }

  function requestRoleChange(account: Account, role: string) {
    roleTarget = { account, role };
  }

  async function applyRoleChange() {
    const target = roleTarget;
    if (target === null) return;
    roleBusy = true;
    try {
      await api.patch(`/admin/users/${target.account.id}`, {
        role: target.role,
      });
      toast.success(
        `${target.account.name} is now ${roleLabel(target.role).toLowerCase()}`,
      );
      roleTarget = null;
      await load();
    } catch (err) {
      toast.error(
        "Could not change role",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      roleBusy = false;
    }
  }

  function requestBan(account: Account) {
    banTarget = account;
    banReason = "";
  }

  async function confirmBan() {
    const account = banTarget;
    if (account === null) return;
    banBusy = true;
    try {
      await api.post(`/admin/users/${account.id}/ban`, {
        reason: banReason.trim(),
      });
      toast.success(`${account.name} has been banned`);
      banTarget = null;
      banReason = "";
      await load();
    } catch (err) {
      toast.error(
        "Could not ban user",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      banBusy = false;
    }
  }

  async function unban(account: Account) {
    try {
      await api.post(`/admin/users/${account.id}/unban`);
      toast.success(`${account.name} unbanned`);
      await load();
    } catch (err) {
      toast.error(
        "Could not unban user",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    }
  }

  function requestPasswordReset(account: Account) {
    resetTarget = account;
  }

  async function resetPassword() {
    const account = resetTarget;
    if (account === null) return;
    resetBusy = true;
    const generated = `Neo${Math.random().toString(36).slice(2, 8)}${Math.floor(
      Math.random() * 100,
    )}`;
    try {
      await api.post(`/admin/users/${account.id}/reset-password`, {
        newPassword: generated,
      });
      toast.success(`New password for ${account.name}`, generated);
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
</script>

<PageHeader
  title="Accounts"
  description="Create user accounts, manage administrator roles, reset passwords, and suspend access."
>
  {#snippet actions()}
    <div class="flex items-center gap-2">
      <Button
        variant="secondary"
        onclick={() => void load()}
        disabled={loading}
        title="Refresh accounts"
      >
        <RefreshCw class="size-4 {loading ? 'animate-spin' : ''}" />
        <span class="sr-only">Refresh</span>
      </Button>
      <Button onclick={() => (addingAccount = true)}>
        <Plus class="size-4 mr-1.5" />
        Create Account
      </Button>
    </div>
  {/snippet}
</PageHeader>

{#if error}
  <div class="space-y-4">
    <div
      class="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <SearchField
        bind:value={q}
        oninput={searchAccounts}
        placeholder="Search name or email…"
        label="Search accounts"
        class="sm:max-w-xs"
        maxlength={60}
      />
    </div>
    <div class="panel p-6">
      <p class="text-sm text-error">{error}</p>
    </div>
  </div>
{:else}
  <div class="space-y-4">
    <div
      class="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <SearchField
        bind:value={q}
        oninput={searchAccounts}
        placeholder="Search name or email…"
        label="Search accounts"
        class="sm:max-w-xs"
        maxlength={60}
      />
      <p class="text-xs text-ink-muted">
        {accounts.length} account{accounts.length === 1 ? "" : "s"}
      </p>
    </div>

    {#if loading && accounts.length === 0}
      <div class="panel p-6 text-center text-sm text-ink-muted">
        Loading accounts…
      </div>
    {:else if accounts.length === 0}
      <div class="panel">
        <Empty
          title={q ? "No accounts match your search" : "No accounts"}
          description={q
            ? "Try a different name or email."
            : "Nobody has an account yet."}
        />
      </div>
    {:else}
      <Table
        label="User accounts"
        minWidth="60rem"
        columns={[
          { key: "name", label: "Name" },
          { key: "email", label: "Email" },
          { key: "role", label: "Role" },
          { key: "status", label: "Status" },
          { key: "created", label: "Created" },
          { key: "actions", label: "Actions", align: "right" },
        ]}
        rows={accounts}
      >
        {#snippet row(account)}
          <td class="px-4 py-3 font-medium text-ink">{account.name}</td>
          <td class="px-4 py-3 text-ink-muted">{account.email}</td>
          <td class="px-4 py-3">
            <span class="inline-flex items-center gap-1.5 whitespace-nowrap">
              <Badge tone={account.role === "admin" ? "info" : "neutral"}>
                {roleLabel(account.role)}
              </Badge>
              {#if account.id !== session.user?.id}
                <button
                  type="button"
                  class="text-xs text-ink-muted hover:text-ink underline cursor-pointer"
                  onclick={() =>
                    requestRoleChange(
                      account,
                      account.role === "admin" ? "user" : "admin",
                    )}
                >
                  Change
                </button>
              {/if}
            </span>
          </td>
          <td class="px-4 py-3">
            {#if account.banned}
              <Badge tone="error">Banned</Badge>
            {:else if account.mustChangePassword}
              <Badge tone="warning">Must change password</Badge>
            {:else}
              <Badge tone="success">Active</Badge>
            {/if}
          </td>
          <td class="px-4 py-3 text-xs text-ink-muted">
            {formatDate(account.createdAt)}
          </td>
          <td class="px-4 py-3 text-right">
            {#if account.id !== session.user?.id}
              <div class="flex justify-end gap-1.5 whitespace-nowrap">
                <Button
                  size="sm"
                  variant="secondary"
                  onclick={() => requestPasswordReset(account)}
                  title="Generate temporary password"
                >
                  <KeyRound class="size-3.5 mr-1" />
                  Reset
                </Button>
                {#if account.banned}
                  <Button
                    size="sm"
                    variant="secondary"
                    onclick={() => unban(account)}
                    title="Unban user"
                  >
                    <CheckCircle2 class="size-3.5 mr-1 text-success" />
                    Unban
                  </Button>
                {:else}
                  <Button
                    size="sm"
                    variant="secondary"
                    onclick={() => requestBan(account)}
                    title="Ban user"
                  >
                    <Ban class="size-3.5 mr-1 text-error" />
                    Ban
                  </Button>
                {/if}
              </div>
            {/if}
          </td>
        {/snippet}
      </Table>
    {/if}
  </div>
{/if}

<Modal
  open={addingAccount}
  title="Create User Account"
  onclose={() => (addingAccount = false)}
  width="max-w-xl"
>
  <form onsubmit={submitAddAccount} class="grid gap-3 sm:grid-cols-2">
    <Field label="Full Name" required>
      {#snippet children({ id, describedBy })}
        <Input
          {id}
          {describedBy}
          bind:value={accountName}
          placeholder="Jane Doe"
          required
        />
      {/snippet}
    </Field>

    <Field label="Email Address" required>
      {#snippet children({ id, describedBy })}
        <Input
          {id}
          {describedBy}
          type="email"
          bind:value={accountEmail}
          placeholder="jane@example.com"
          required
        />
      {/snippet}
    </Field>

    <Field label="Role" required>
      {#snippet children({ id, describedBy })}
        <Select
          {id}
          {describedBy}
          bind:value={accountRole}
          options={[
            { value: "user", label: "User (Staff / Property Manager)" },
            { value: "admin", label: "System Administrator" },
          ]}
        />
      {/snippet}
    </Field>

    <Field
      label="Temporary Password"
      hint="Leave blank to let system generate one"
    >
      {#snippet children({ id, describedBy })}
        <Input
          {id}
          {describedBy}
          type="password"
          bind:value={accountPassword}
          placeholder="Minimum 10 characters"
        />
      {/snippet}
    </Field>

    <div class="sm:col-span-2 flex justify-end gap-2 pt-2">
      <Button
        variant="secondary"
        onclick={() => (addingAccount = false)}
        disabled={accountBusy}
      >
        Cancel
      </Button>
      <Button type="submit" loading={accountBusy} disabled={accountBusy}>
        Create Account
      </Button>
    </div>
  </form>
</Modal>

<ConfirmDialog
  open={resetTarget !== null}
  title="Reset password"
  description={`Generate a temporary password for ${resetTarget?.name ?? "this account"}? Their current password will stop working immediately.`}
  confirmLabel="Reset password"
  loading={resetBusy}
  onconfirm={() => void resetPassword()}
  oncancel={() => (resetTarget = null)}
/>

<ConfirmDialog
  open={roleTarget !== null}
  title="Change account role"
  description={roleTarget
    ? `Change ${roleTarget.account.name} from ${roleLabel(roleTarget.account.role)} to ${roleLabel(roleTarget.role)}?`
    : ""}
  confirmLabel="Change role"
  tone={roleTarget?.role === "admin" ? "danger" : "default"}
  loading={roleBusy}
  onconfirm={() => void applyRoleChange()}
  oncancel={() => (roleTarget = null)}
/>

<ConfirmDialog
  open={banTarget !== null}
  title="Ban account"
  description={`Ban ${banTarget?.name ?? "this account"}? They will be signed out and unable to sign in.`}
  confirmLabel="Ban account"
  loading={banBusy}
  confirmDisabled={!banReason.trim()}
  onconfirm={() => void confirmBan()}
  oncancel={() => {
    banTarget = null;
    banReason = "";
  }}
>
  {#snippet children()}
    <Field label="Reason" required>
      {#snippet children({ id })}
        <Input
          {id}
          bind:value={banReason}
          placeholder="Explain why this account is being banned"
        />
      {/snippet}
    </Field>
  {/snippet}
</ConfirmDialog>
