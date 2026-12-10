<!--
  src/routes/login/+page.svelte
  Signing in.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { goto } from "$app/navigation";
  import { api, ApiError } from "$lib/api/client";
  import { session, setupStatus } from "$lib/api/session.svelte";
  import Alert from "$lib/components/ui/Alert.svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import Field from "$lib/components/ui/Field.svelte";
  import Input from "$lib/components/ui/Input.svelte";
  import Logo from "$lib/components/shell/Logo.svelte";

  let email = $state("");
  let password = $state("");
  let busy = $state(false);
  let error = $state<string | null>(null);
  let tooMany = $state(false);
  let awaitingTwoFactor = $state(false);
  let emailOtpMode = $state(false);
  let emailOtpRequested = $state(false);
  let otp = $state("");
  let resendNotice = $state<string | null>(null);

  onMount(async () => {
    // A system that has never been installed sends the person to the setup.
    try {
      const status = await setupStatus();
      if (status.needsSetup) await goto("/setup", { replaceState: true });
    } catch {
      /* the sign-in form is still worth showing */
    }
    // Somebody who is already signed in has no business here.
    if (session.isSignedIn) await goto("/", { replaceState: true });
  });

  async function signIn(event: SubmitEvent) {
    event.preventDefault();
    error = null;
    tooMany = false;
    busy = true;
    try {
      const result = await api.post<{ twoFactorRedirect?: boolean }>(
        "/api/auth/sign-in/email",
        {
          email: email.trim(),
          password,
        },
      );
      if (result.twoFactorRedirect) {
        awaitingTwoFactor = true;
        await api.post("/api/auth/two-factor/send-otp", {});
        return;
      }
      await completeSignIn();
    } catch (err) {
      showSignInError(err);
    } finally {
      busy = false;
    }
  }

  async function verifyTwoFactor(event: SubmitEvent) {
    event.preventDefault();
    error = null;
    busy = true;
    try {
      await api.post("/api/auth/two-factor/verify-otp", { code: otp.trim() });
      await completeSignIn();
    } catch (err) {
      showSignInError(err, true);
    } finally {
      busy = false;
    }
  }

  async function sendEmailSignInCode(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    error = null;
    try {
      await api.post("/api/auth/email-otp/send-verification-otp", {
        email: email.trim(),
        type: "sign-in",
      });
      emailOtpRequested = true;
      resendNotice =
        "If this account can sign in with email codes, a code has been sent.";
    } catch (err) {
      showSignInError(err, true);
    } finally {
      busy = false;
    }
  }

  async function signInWithEmailCode(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    error = null;
    try {
      await api.post("/api/auth/sign-in/email-otp", {
        email: email.trim(),
        otp: otp.trim(),
      });
      await completeSignIn();
    } catch (err) {
      showSignInError(err, true);
    } finally {
      busy = false;
    }
  }

  async function resendTwoFactorCode() {
    error = null;
    resendNotice = null;
    busy = true;
    try {
      if (emailOtpMode) {
        await api.post("/api/auth/email-otp/send-verification-otp", {
          email: email.trim(),
          type: "sign-in",
        });
      } else {
        await api.post("/api/auth/two-factor/send-otp", {});
      }
      resendNotice = "A new verification code has been sent.";
    } catch (err) {
      showSignInError(err, true);
    } finally {
      busy = false;
    }
  }

  async function completeSignIn() {
    await session.load();
    if (session.mustChangePassword) {
      await goto("/change-password", { replaceState: true });
    } else {
      await goto("/", { replaceState: true });
    }
  }

  function showSignInError(err: unknown, challenge = false) {
    if (err instanceof ApiError) {
      if (err.status === 429) {
        tooMany = true;
        error = "Too many sign-in attempts. Wait a moment and try again.";
      } else if (err.status === 401 && !challenge) {
        error = "That email address and password do not match.";
      } else if (challenge) {
        error =
          "That code could not be verified. Check it and try again, or request a new code.";
      } else {
        error = err.message;
      }
    } else {
      error = "The sign-in could not be completed.";
    }
  }

  function useDifferentAccount() {
    awaitingTwoFactor = false;
    emailOtpRequested = false;
    emailOtpMode = false;
    otp = "";
    resendNotice = null;
    error = null;
  }
</script>

<div class="flex min-h-dvh items-center justify-center px-4 py-12">
  <div class="w-full max-w-sm">
    <div class="mb-8 flex flex-col items-center text-center">
      <Logo size="lg" />
      <h1 class="mt-5 text-xl font-semibold tracking-tight text-ink">
        Sign in
      </h1>
      <p class="mt-1.5 text-sm text-ink-muted">
        The staff dashboard of your property.
      </p>
    </div>

    <form
      class="panel p-6"
      onsubmit={awaitingTwoFactor
        ? verifyTwoFactor
        : emailOtpMode
          ? emailOtpRequested
            ? signInWithEmailCode
            : sendEmailSignInCode
          : signIn}
      novalidate
    >
      {#if error}
        <div class="mb-4">
          <Alert tone={tooMany ? "warning" : "error"}>{error}</Alert>
        </div>
      {/if}

      {#if awaitingTwoFactor || (emailOtpMode && emailOtpRequested)}
        <p class="mb-4 text-sm text-ink-muted">
          {awaitingTwoFactor
            ? "A verification code was sent to your email. Enter it to finish signing in."
            : "Enter the sign-in code sent to your email."}
        </p>
        {#if resendNotice}<p class="mb-3 text-sm text-success">
            {resendNotice}
          </p>{/if}
        <Field label="Verification code" required>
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
        <button
          type="button"
          class="mt-3 text-sm text-accent hover:underline"
          onclick={resendTwoFactorCode}
          disabled={busy}>Send a new code</button
        >
        <button
          type="button"
          class="ml-4 mt-3 text-sm text-ink-muted hover:text-ink hover:underline"
          onclick={useDifferentAccount}
          disabled={busy}>Use a different account</button
        >
      {:else}
        <div class="space-y-4">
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

          {#if !emailOtpMode}
            <Field label="Password" required>
              {#snippet children({ id, describedBy })}
                <Input
                  {id}
                  {describedBy}
                  type="password"
                  bind:value={password}
                  autocomplete="current-password"
                  required
                />
              {/snippet}
            </Field>
          {/if}
        </div>
        <button
          type="button"
          class="mt-3 text-sm text-accent hover:underline"
          onclick={() => {
            emailOtpMode = !emailOtpMode;
            emailOtpRequested = false;
            otp = "";
            error = null;
          }}
        >
          {emailOtpMode ? "Use password instead" : "Sign in with an email code"}
        </button>
      {/if}

      <div class="mt-6">
        <Button type="submit" full size="lg" loading={busy}>
          {busy
            ? "Please wait…"
            : awaitingTwoFactor || (emailOtpMode && emailOtpRequested)
              ? "Verify code"
              : emailOtpMode
                ? "Send sign-in code"
                : "Sign in"}
        </Button>
      </div>
    </form>

    <p class="mt-4 text-center text-sm">
      <a class="text-accent hover:underline" href="/forgot-password"
        >Forgot your password?</a
      >
    </p>

    <p class="mt-6 text-center text-xs text-ink-muted">
      Accounts are created by an administrator. There is no public sign-up.
    </p>
  </div>
</div>
