<script lang="ts">
  import { onMount } from "svelte";
  import { api, ApiError } from "$lib/api/client";
  import { session } from "$lib/api/session.svelte";
  import PageHeader from "$lib/components/shell/PageHeader.svelte";
  import Alert from "$lib/components/ui/Alert.svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import Field from "$lib/components/ui/Field.svelte";
  import Input from "$lib/components/ui/Input.svelte";

  let name = $state(session.user?.name ?? "");
  let phone = $state(session.user?.phone ?? "");
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  onMount(async () => {
    await session.load();
    name = session.user?.name ?? "";
    phone = session.user?.phone ?? "";
  });

  async function save(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    error = null;
    notice = null;
    try {
      await api.patch("/me/profile", {
        name: name.trim(),
        phone: phone.trim() || null,
      });
      await session.load();
      notice = "Your profile has been updated.";
    } catch (err) {
      error =
        err instanceof ApiError
          ? err.message
          : "Your profile could not be updated.";
    } finally {
      busy = false;
    }
  }
</script>

<div class="mx-auto max-w-2xl space-y-6">
  <PageHeader
    title="Your profile"
    description="Update the name and phone number associated with your account."
  />
  {#if error}<Alert tone="error">{error}</Alert>{/if}
  {#if notice}<Alert tone="success">{notice}</Alert>{/if}
  <form class="panel space-y-4 p-5" onsubmit={save}>
    <Field label="Full name" required>
      {#snippet children({ id, describedBy })}
        <Input
          {id}
          {describedBy}
          bind:value={name}
          required
          maxlength={100}
          autocomplete="name"
        />
      {/snippet}
    </Field>
    <Field
      label="Phone number"
      hint="Use a Kenyan mobile number, for example +254712345678."
    >
      {#snippet children({ id, describedBy })}
        <Input
          {id}
          {describedBy}
          bind:value={phone}
          type="tel"
          autocomplete="tel"
          placeholder="+254712345678"
        />
      {/snippet}
    </Field>
    <p class="text-sm text-ink-muted">
      Email: {session.user?.email} ·
      <a class="text-accent hover:underline" href="/verify-email"
        >{session.user?.emailVerified ? "Verified" : "Verify email"}</a
      >
    </p>
    <Button type="submit" loading={busy}>Save profile</Button>
  </form>
</div>
