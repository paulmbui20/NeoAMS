<script lang="ts">
  import { api, ApiError } from "$lib/api/client";
  import { session } from "$lib/api/session.svelte";
  import PageHeader from "$lib/components/shell/PageHeader.svelte";
  import Alert from "$lib/components/ui/Alert.svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import Field from "$lib/components/ui/Field.svelte";
  import Input from "$lib/components/ui/Input.svelte";

  let otp = $state("");
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  async function sendCode() {
    busy = true;
    error = null;
    notice = null;
    try {
      await api.post("/me/email-verification/send", {});
      notice = `A verification code was sent to ${session.user?.email}.`;
    } catch (err) {
      error =
        err instanceof ApiError
          ? err.message
          : "The verification code could not be sent.";
    } finally {
      busy = false;
    }
  }

  async function verify(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    error = null;
    try {
      await api.post("/me/email-verification/verify", { otp: otp.trim() });
      await session.load();
      notice = "Your email address is verified.";
    } catch (err) {
      error =
        err instanceof ApiError
          ? err.message
          : "The code could not be verified.";
    } finally {
      busy = false;
    }
  }
</script>

<div class="mx-auto max-w-2xl space-y-6">
  <PageHeader
    title="Verify your email"
    description={`Confirm ${session.user?.email} with a one-time code.`}
  />
  {#if error}<Alert tone="error">{error}</Alert>{/if}
  {#if notice}<Alert tone="success">{notice}</Alert>{/if}
  {#if !session.user?.emailVerified}
    <section class="panel space-y-4 p-5">
      <Button variant="secondary" loading={busy} onclick={sendCode}
        >Send verification code</Button
      >
      <form class="space-y-4" onsubmit={verify}>
        <Field label="Six-digit verification code" required>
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
        <Button type="submit" loading={busy}>Verify email</Button>
      </form>
    </section>
  {:else}
    <Alert tone="success">Your email address is already verified.</Alert>
  {/if}
</div>
