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
  import Card from "$lib/components/ui/Card.svelte";
  import Empty from "$lib/components/ui/Empty.svelte";
  import Field from "$lib/components/ui/Field.svelte";
  import Input from "$lib/components/ui/Input.svelte";
  import Select from "$lib/components/ui/Select.svelte";
  import { toast } from "$lib/components/ui/toast.svelte";
  import { formatDate, roleLabel } from "$lib/ui/status";
  import { Plus, KeyRound, Ban, CheckCircle2 } from "lucide-svelte";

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

  async function load() {
    loading = true;
    error = null;
    try {
      const userResult = await api.get<{ data: Account[] }>("/admin/users", {
        query: { limit: 100, offset: 0 },
      });
      accounts = userResult.data;
    } catch (err) {
      error =
        err instanceof ApiError && err.status === 403
          ? "This area is for system administrators."
          : err instanceof ApiError
            ? err.message
            : "Accounts could not be loaded.";
      accounts = [];
    } finally {
      loading = false;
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

  async function setRole(account: Account, role: string) {
    try {
      await api.patch(`/admin/users/${account.id}`, { role });
      toast.success(`${account.name} is now ${roleLabel(role).toLowerCase()}`);
      await load();
    } catch (err) {
      toast.error(
        "Could not change role",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    }
  }

  async function ban(account: Account) {
    const reason = prompt(`Why is ${account.name} being banned?`);
    if (reason === null) return;
    try {
      await api.post(`/admin/users/${account.id}/ban`, { reason });
      toast.success(`${account.name} has been banned`);
      await load();
    } catch (err) {
      toast.error(
        "Could not ban user",
        err instanceof ApiError ? err.message : "Please try again.",
      );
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

  async function resetPassword(account: Account) {
    const generated = `Neo${Math.random().toString(36).slice(2, 8)}${Math.floor(
      Math.random() * 100,
    )}`;
    try {
      await api.post(`/admin/users/${account.id}/reset-password`, {
        newPassword: generated,
      });
      toast.success(`New password for ${account.name}`, generated);
    } catch (err) {
      toast.error(
        "Password could not be reset",
        err instanceof ApiError ? err.message : "Please try again.",
      );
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
    {#if !addingAccount}
      <Button onclick={() => (addingAccount = true)}>
        <Plus class="size-4 mr-1.5" />
        Create Account
      </Button>
    {/if}
  {/snippet}
</PageHeader>

{#if error}
  <div class="panel p-6">
    <p class="text-sm text-error">{error}</p>
  </div>
{:else}
  <div class="space-y-4">
    {#if addingAccount}
      <Card title="Create User Account">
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
      </Card>
    {/if}

    {#if loading && accounts.length === 0}
      <div class="panel p-6 text-center text-sm text-ink-muted">
        Loading accounts…
      </div>
    {:else if accounts.length === 0}
      <div class="panel">
        <Empty title="No accounts" description="Nobody has an account yet." />
      </div>
    {:else}
      <Card padded={false}>
        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-sm">
            <thead class="border-b border-line bg-surface-muted">
              <tr class="text-left">
                <th class="px-4 py-2.5 font-medium text-ink-700">Name</th>
                <th class="px-4 py-2.5 font-medium text-ink-700">Email</th>
                <th class="px-4 py-2.5 font-medium text-ink-700">Role</th>
                <th class="px-4 py-2.5 font-medium text-ink-700">Status</th>
                <th class="px-4 py-2.5 font-medium text-ink-700">Created</th>
                <th class="px-4 py-2.5 text-right font-medium text-ink-700"
                  >Actions</th
                >
              </tr>
            </thead>
            <tbody class="divide-y divide-line">
              {#each accounts as account (account.id)}
                <tr class="hover:bg-surface-muted">
                  <td class="px-4 py-3 font-medium text-ink">{account.name}</td>
                  <td class="px-4 py-3 text-ink-muted">{account.email}</td>
                  <td class="px-4 py-3">
                    <span class="inline-flex items-center gap-1.5">
                      <Badge
                        tone={account.role === "admin" ? "info" : "neutral"}
                      >
                        {roleLabel(account.role)}
                      </Badge>
                      {#if account.id !== session.user?.id}
                        <button
                          type="button"
                          class="text-xs text-ink-muted hover:text-ink underline cursor-pointer"
                          onclick={() =>
                            setRole(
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
                      <div class="flex justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          onclick={() => resetPassword(account)}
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
                            onclick={() => ban(account)}
                            title="Ban user"
                          >
                            <Ban class="size-3.5 mr-1 text-error" />
                            Ban
                          </Button>
                        {/if}
                      </div>
                    {/if}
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
