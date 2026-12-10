<script lang="ts">
  import { api, ApiError } from "$lib/api/client";
  import Alert from "$lib/components/ui/Alert.svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import Field from "$lib/components/ui/Field.svelte";
  import Input from "$lib/components/ui/Input.svelte";
  import Logo from "$lib/components/shell/Logo.svelte";

  let email = $state("");
  let busy = $state(false);
  let sent = $state(false);
  let otpResetMode = $state(false);
  let otpSent = $state(false);
  let otp = $state("");
  let newPassword = $state("");
  let confirmPassword = $state("");
  let otpResetDone = $state(false);
  let error = $state<string | null>(null);

  async function requestReset(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    error = null;
    try {
      await api.post("/api/auth/request-password-reset", {
        email: email.trim(),
        redirectTo: `${window.location.origin}/reset-password`,
      });
      sent = true;
    } catch (err) {
      error =
        err instanceof ApiError
          ? err.message
          : "The password reset request could not be completed.";
    } finally {
      busy = false;
    }
  }

  async function requestResetOtp() {
    busy = true;
    error = null;
    try {
      await api.post("/api/auth/email-otp/request-password-reset", {
        email: email.trim(),
      });
      otpSent = true;
    } catch (err) {
      error =
        err instanceof ApiError
          ? err.message
          : "The reset code could not be sent.";
    } finally {
      busy = false;
    }
  }

  async function submitOtpReset(event: SubmitEvent) {
    event.preventDefault();
    if (!otpSent) {
      await requestResetOtp();
      return;
    }
    if (newPassword !== confirmPassword) {
      error = "The passwords do not match.";
      return;
    }
    busy = true;
    error = null;
    try {
      await api.post("/api/auth/email-otp/reset-password", {
        email: email.trim(),
        otp: otp.trim(),
        password: newPassword,
      });
      otpResetDone = true;
      otp = "";
      newPassword = "";
      confirmPassword = "";
    } catch (err) {
      error =
        err instanceof ApiError
          ? err.message
          : "The password reset could not be completed.";
    } finally {
      busy = false;
    }
  }

  async function resendResetOtp() {
    await requestResetOtp();
  }
</script>

<div class="flex min-h-dvh items-center justify-center px-4 py-12">
  <div class="w-full max-w-sm">
    <div class="mb-8 flex flex-col items-center text-center">
      <Logo size="lg" />
      <h1 class="mt-5 text-xl font-semibold tracking-tight text-ink">
        Forgot your password?
      </h1>
      <p class="mt-1.5 text-sm text-ink-muted">
        Enter your account email and we’ll send a reset link if it matches an
        account.
      </p>
    </div>

    <div class="panel p-6">
      {#if otpResetMode}
        {#if otpResetDone}
          <Alert tone="success"
            >Your password has been changed. Sign in with your new password.</Alert
          >
        {:else}
          {#if error}<div class="mb-4">
              <Alert tone="error">{error}</Alert>
            </div>{/if}
          <form class="space-y-4" onsubmit={submitOtpReset}>
            <Field label="Email address" required>
              {#snippet children({ id, describedBy })}
                <Input
                  {id}
                  {describedBy}
                  type="email"
                  bind:value={email}
                  autocomplete="email"
                  placeholder="you@example.com"
                  required
                  disabled={otpSent}
                />
              {/snippet}
            </Field>
            {#if otpSent}
              <Field label="Six-digit email code" required>
                {#snippet children({ id, describedBy })}
                  <Input
                    {id}
                    {describedBy}
                    bind:value={otp}
                    inputmode="numeric"
                    autocomplete="one-time-code"
                    maxlength={6}
                    required
                  />
                {/snippet}
              </Field>
              <Field label="New password" required>
                {#snippet children({ id, describedBy })}
                  <Input
                    {id}
                    {describedBy}
                    type="password"
                    bind:value={newPassword}
                    minlength={10}
                    maxlength={100}
                    autocomplete="new-password"
                    required
                  />
                {/snippet}
              </Field>
              <Field label="Confirm new password" required>
                {#snippet children({ id, describedBy })}
                  <Input
                    {id}
                    {describedBy}
                    type="password"
                    bind:value={confirmPassword}
                    minlength={10}
                    maxlength={100}
                    autocomplete="new-password"
                    required
                  />
                {/snippet}
              </Field>
            {/if}
            <Button type="submit" full size="lg" loading={busy}
              >{busy
                ? "Please wait…"
                : otpSent
                  ? "Reset password"
                  : "Send reset code"}</Button
            >
          </form>
          {#if otpSent}<button
              type="button"
              class="mt-3 text-sm text-accent hover:underline"
              onclick={resendResetOtp}
              disabled={busy}>Send a new code</button
            >{/if}
        {/if}
      {:else if sent}
        <Alert tone="success"
          >If an account uses that email address, a password reset link will
          arrive shortly.</Alert
        >
      {:else}
        {#if error}<div class="mb-4">
            <Alert tone="error">{error}</Alert>
          </div>{/if}
        <form class="space-y-4" onsubmit={requestReset}>
          <Field label="Email address" required>
            {#snippet children({ id, describedBy })}
              <Input
                {id}
                {describedBy}
                type="email"
                bind:value={email}
                autocomplete="email"
                placeholder="you@example.com"
                required
              />
            {/snippet}
          </Field>
          <Button type="submit" full size="lg" loading={busy}
            >{busy ? "Requesting link…" : "Send reset link"}</Button
          >
        </form>
        <button
          type="button"
          class="mt-4 text-sm text-accent hover:underline"
          onclick={() => {
            otpResetMode = true;
            error = null;
          }}>Reset with an email code instead</button
        >
      {/if}
    </div>

    <p class="mt-5 text-center text-sm">
      <a class="text-accent hover:underline" href="/login">Back to sign in</a>
    </p>
  </div>
</div>
