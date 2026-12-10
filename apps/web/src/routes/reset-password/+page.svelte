<script lang="ts">
  import { onMount } from "svelte";
  import { replaceState } from "$app/navigation";
  import { page } from "$app/state";
  import { api, ApiError } from "$lib/api/client";
  import { session } from "$lib/api/session.svelte";
  import Alert from "$lib/components/ui/Alert.svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import Field from "$lib/components/ui/Field.svelte";
  import Input from "$lib/components/ui/Input.svelte";
  import Logo from "$lib/components/shell/Logo.svelte";

  let password = $state("");
  let confirmPassword = $state("");
  let busy = $state(false);
  let done = $state(false);
  let error = $state<string | null>(null);
  const token = $state(page.url.searchParams.get("token"));
  const invalidLink = $state(!token || page.url.searchParams.has("error"));

  onMount(() => {
    // Keep the token in memory only; remove it from browser history/referrers.
    if (page.url.search) replaceState(page.url.pathname, page.state);
  });

  async function reset(event: SubmitEvent) {
    event.preventDefault();
    error = null;
    if (!token || invalidLink) {
      error = "This reset link is invalid or has expired. Request a new one.";
      return;
    }
    if (password !== confirmPassword) {
      error = "The passwords do not match.";
      return;
    }
    busy = true;
    try {
      await api.post("/api/auth/reset-password", {
        token,
        newPassword: password,
      });
      await session.ready();
      session.clear();
      done = true;
      password = "";
      confirmPassword = "";
    } catch (err) {
      error =
        err instanceof ApiError
          ? err.message
          : "The password could not be changed. Request a new reset link and try again.";
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <meta name="referrer" content="no-referrer" />
</svelte:head>

<div class="flex min-h-dvh items-center justify-center px-4 py-12">
  <div class="w-full max-w-sm">
    <div class="mb-8 flex flex-col items-center text-center">
      <Logo size="lg" />
      <h1 class="mt-5 text-xl font-semibold tracking-tight text-ink">
        Reset your password
      </h1>
      <p class="mt-1.5 text-sm text-ink-muted">
        Choose a new password for your account.
      </p>
    </div>

    <div class="panel p-6">
      {#if done}
        <Alert tone="success"
          >Your password has been changed. Sign in with your new password.</Alert
        >
        <div class="mt-5">
          <Button href="/login" full>Back to sign in</Button>
        </div>
      {:else if invalidLink}
        <Alert tone="error"
          >This reset link is invalid or has expired. Request a new one.</Alert
        >
        <div class="mt-5">
          <Button href="/forgot-password" full>Request another link</Button>
        </div>
      {:else}
        {#if error}<div class="mb-4">
            <Alert tone="error">{error}</Alert>
          </div>{/if}
        <form class="space-y-4" onsubmit={reset}>
          <Field label="New password" required>
            {#snippet children({ id, describedBy })}
              <Input
                {id}
                {describedBy}
                type="password"
                bind:value={password}
                autocomplete="new-password"
                minlength={10}
                maxlength={100}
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
                autocomplete="new-password"
                minlength={10}
                maxlength={100}
                required
              />
            {/snippet}
          </Field>
          <Button type="submit" full size="lg" loading={busy}
            >{busy ? "Changing password…" : "Change password"}</Button
          >
        </form>
      {/if}
    </div>

    {#if !done}<p class="mt-5 text-center text-sm">
        <a class="text-accent hover:underline" href="/login">Back to sign in</a>
      </p>{/if}
  </div>
</div>
