<script lang="ts">
  import { api, ApiError } from "$lib/api/client";
  import { session } from "$lib/api/session.svelte";
  import Alert from "$lib/components/ui/Alert.svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import Field from "$lib/components/ui/Field.svelte";
  import Input from "$lib/components/ui/Input.svelte";
  import PageHeader from "$lib/components/shell/PageHeader.svelte";

  let password = $state("");
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  async function updateTwoFactor(enable: boolean) {
    error = null;
    notice = null;
    busy = true;
    try {
      await api.post(`/api/auth/two-factor/${enable ? "enable" : "disable"}`, {
        password,
        ...(enable ? { method: "otp" } : {}),
      });
      await session.load();
      password = "";
      notice = enable
        ? "Email verification is now required when you sign in."
        : "Two-factor verification has been turned off.";
    } catch (err) {
      error =
        err instanceof ApiError
          ? err.message
          : "The security setting could not be changed.";
    } finally {
      busy = false;
    }
  }
</script>

<div class="mx-auto max-w-2xl space-y-6">
  <PageHeader
    title="Account security"
    description="Protect your account with an email verification code at sign-in."
  />
  {#if error}<Alert tone="error">{error}</Alert>{/if}
  {#if notice}<Alert tone="success">{notice}</Alert>{/if}
  <section class="panel space-y-4 p-5">
    <div>
      <h2 class="font-semibold text-ink">Two-factor authentication</h2>
      <p class="mt-1 text-sm text-ink-muted">
        Status: {session.user?.twoFactorEnabled ? "Enabled" : "Disabled"}.
        Enabling this sends a one-time code to {session.user?.email} after your password
        is accepted.
      </p>
    </div>
    <Field label="Current password" required>
      {#snippet children({ id, describedBy })}
        <Input
          {id}
          {describedBy}
          type="password"
          autocomplete="current-password"
          bind:value={password}
          required
        />
      {/snippet}
    </Field>
    <Button
      loading={busy}
      onclick={() => updateTwoFactor(!session.user?.twoFactorEnabled)}
    >
      {session.user?.twoFactorEnabled
        ? "Disable email verification"
        : "Enable email verification"}
    </Button>
  </section>
</div>
