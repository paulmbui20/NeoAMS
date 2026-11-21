<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import {
    BrowserMultiFormatReader,
    type IScannerControls,
  } from "@zxing/browser";
  import { ApiError, api } from "$lib/api/client";
  import Badge from "$lib/components/ui/Badge.svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import Card from "$lib/components/ui/Card.svelte";
  import Empty from "$lib/components/ui/Empty.svelte";
  import PageHeader from "$lib/components/shell/PageHeader.svelte";
  import { Camera, CameraOff, ShieldCheck } from "lucide-svelte";

  type Verification = {
    authentic: boolean;
    accessAllowed: boolean;
    checkedAt: string;
    booking: {
      reference: string;
      status: string;
      guestName: string;
      roomNumber: string;
      roomType: string;
      checkInDate: string;
      checkOutDate: string;
    };
    property: { name: string };
  };

  let videoElement: HTMLVideoElement | undefined = $state();
  let scannerControls: IScannerControls | null = null;
  let scanning = $state(false);
  let verifying = $state(false);
  let error = $state<string | null>(null);
  let result = $state<Verification | null>(null);

  const dateTime = (value: string) =>
    new Intl.DateTimeFormat("en-KE", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Africa/Nairobi",
    }).format(new Date(value));

  function parseQr(value: string) {
    try {
      const url = new URL(value, window.location.origin);
      if (url.pathname !== "/receipts/verify") return null;
      const fragment = new URLSearchParams(url.hash.slice(1));
      const propertyId = Number(
        fragment.get("p") ?? url.searchParams.get("propertyId"),
      );
      const token = fragment.get("t") ?? url.searchParams.get("token") ?? "";
      if (!Number.isSafeInteger(propertyId) || propertyId < 1 || !token)
        return null;
      return { propertyId, token };
    } catch {
      return null;
    }
  }

  async function verifyQr(value: string) {
    const parsed = parseQr(value);
    if (!parsed) {
      error = "This is not a NeoAMS booking receipt QR code.";
      result = null;
      return;
    }

    verifying = true;
    error = null;
    result = null;
    try {
      result = await api.post<Verification>(
        `/properties/${parsed.propertyId}/receipts/verify`,
        { token: parsed.token },
      );
    } catch (err) {
      error =
        err instanceof ApiError
          ? err.status === 404
            ? "This receipt could not be verified. Check that it is genuine and has not been altered."
            : err.message
          : "The receipt could not be verified. Check the connection and try again.";
    } finally {
      verifying = false;
    }
  }

  async function startCamera() {
    error = null;
    scanning = true;
    await tick();
    if (!videoElement) {
      scanning = false;
      error = "The camera preview could not be started.";
      return;
    }

    try {
      const reader = new BrowserMultiFormatReader();
      scannerControls = await reader.decodeFromVideoDevice(
        undefined,
        videoElement,
        (decoded, _scanError, controls) => {
          if (!decoded || verifying) return;
          controls.stop();
          scannerControls = null;
          scanning = false;
          void verifyQr(decoded.getText());
        },
      );
    } catch (err) {
      scanning = false;
      error =
        err instanceof Error
          ? `Camera could not start: ${err.message}`
          : "Camera could not start. Check the browser permission and try again.";
    }
  }

  function stopCamera() {
    scannerControls?.stop();
    scannerControls = null;
    scanning = false;
  }

  onMount(() => {
    const fromReceiptLink = window.location.hash;
    if (!fromReceiptLink) return;

    const params = new URLSearchParams(fromReceiptLink.slice(1));
    const propertyId = Number(params.get("p"));
    const token = params.get("t");
    if (Number.isSafeInteger(propertyId) && propertyId > 0 && token) {
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname,
      );
      void verifyQr(
        `${window.location.origin}/receipts/verify#${new URLSearchParams({
          p: String(propertyId),
          t: token,
        })}`,
      );
    }
  });

  onDestroy(() => {
    stopCamera();
  });
</script>

<PageHeader
  title="Verify booking receipt"
  description="Scan the receipt QR to check that the booking is genuine and whether the guest is currently checked in."
/>

<div class="mx-auto grid max-w-3xl gap-4">
  <Card title="Scan a receipt">
    <div class="space-y-4">
      {#if scanning}
        <video
          bind:this={videoElement}
          class="aspect-video w-full rounded-lg bg-ink-950 object-cover"
          autoplay
          playsinline
          aria-label="Camera preview for scanning a booking receipt"
        ></video>
        <Button variant="secondary" onclick={stopCamera}>
          <CameraOff class="size-4" />
          Stop camera
        </Button>
      {:else}
        <div
          class="rounded-lg border border-dashed border-line-strong bg-surface-muted p-6 text-center"
        >
          <Camera class="mx-auto size-8 text-ink-muted" aria-hidden="true" />
          <p class="mt-2 text-sm font-medium text-ink">
            Scan the QR code printed on the guest's receipt
          </p>
          <p class="mt-1 text-xs text-ink-muted">
            Camera access is requested only after you start scanning. You can
            also open a receipt QR link directly on this device.
          </p>
          <Button class="mt-4" onclick={startCamera} disabled={verifying}>
            <Camera class="size-4" />
            Start camera
          </Button>
        </div>
      {/if}
      {#if error}
        <p class="rounded-md bg-error-soft p-3 text-sm text-error" role="alert">
          {error}
        </p>
      {/if}
      {#if verifying}
        <p class="text-sm text-ink-muted" aria-live="polite">
          Verifying receipt…
        </p>
      {/if}
    </div>
  </Card>

  {#if result}
    <Card title="Verification result">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <ShieldCheck class="size-5 text-success" aria-hidden="true" />
          <p class="font-semibold text-ink">Authentic NeoAMS receipt</p>
        </div>
        <Badge tone={result.accessAllowed ? "success" : "warning"}>
          {result.accessAllowed
            ? "Active stay"
            : result.booking.status.replace(/_/g, " ")}
        </Badge>
      </div>
      <dl class="mt-4 grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt class="text-xs text-ink-muted">Property</dt>
          <dd class="font-medium text-ink">{result.property.name}</dd>
        </div>
        <div>
          <dt class="text-xs text-ink-muted">Booking reference</dt>
          <dd class="font-mono font-medium text-ink">
            {result.booking.reference}
          </dd>
        </div>
        <div>
          <dt class="text-xs text-ink-muted">Guest</dt>
          <dd class="font-medium text-ink">{result.booking.guestName}</dd>
        </div>
        <div>
          <dt class="text-xs text-ink-muted">Room</dt>
          <dd class="font-medium text-ink">
            {result.booking.roomNumber} · {result.booking.roomType}
          </dd>
        </div>
        <div>
          <dt class="text-xs text-ink-muted">Check in</dt>
          <dd class="font-medium text-ink">
            {dateTime(result.booking.checkInDate)}
          </dd>
        </div>
        <div>
          <dt class="text-xs text-ink-muted">Check out</dt>
          <dd class="font-medium text-ink">
            {dateTime(result.booking.checkOutDate)}
          </dd>
        </div>
      </dl>
      <p
        class="mt-4 rounded-md p-3 text-sm {result.accessAllowed
          ? 'bg-success-soft text-success'
          : 'bg-warning-soft text-warning'}"
      >
        {#if result.accessAllowed}
          This booking is checked in and the stay has not reached its checkout
          time. The receipt may be accepted for re-entry.
        {:else}
          The receipt is genuine, but this booking is not currently an active
          checked-in stay. Confirm its status before allowing entry.
        {/if}
      </p>
      <p class="mt-2 text-xs text-ink-muted">
        Verified {dateTime(result.checkedAt)} (Africa/Nairobi)
      </p>
    </Card>
  {:else if !error && !verifying}
    <Empty
      title="No receipt scanned yet"
      description="The booking details will appear here after a valid QR code is scanned."
    />
  {/if}
</div>
