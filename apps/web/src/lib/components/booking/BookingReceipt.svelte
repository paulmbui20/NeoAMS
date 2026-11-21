<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import QRCode from "qrcode";
  import { api, ApiError } from "$lib/api/client";
  import { workspace } from "$lib/api/workspace.svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import Modal from "$lib/components/ui/Modal.svelte";
  import { formatMoney } from "$lib/ui/status";
  import { Printer } from "lucide-svelte";

  type Props = {
    bookingId: number;
    onclose: () => void;
  };

  type Receipt = {
    currency: string;
    issuedAt: string;
    verificationToken: string;
    property: {
      name: string;
      address: string | null;
      town: string;
      county: string;
      phone: string | null;
      email: string | null;
    };
    booking: {
      reference: string;
      status: string;
      guestName: string;
      guestPhone: string;
      servedBy: string | null;
      roomNumber: string;
      roomType: string;
      rateType: string;
      adults: number;
      children: number;
      checkInDate: string;
      checkOutDate: string;
    };
    roomChargesCents: number;
    services: {
      name: string;
      quantity: number;
      unitPriceCents: number;
      subtotalCents: number;
    }[];
    totalChargesCents: number;
    paidCents: number;
    refundedCents: number;
    balanceCents: number;
    payments: {
      id: number;
      type: string;
      status: string;
      amountCents: number;
      paymentMethod: string;
      transactionReferenceCode: string | null;
      paymentDate: string;
    }[];
  };

  let { bookingId, onclose }: Props = $props();
  let receipt = $state<Receipt | null>(null);
  let qrDataUrl = $state("");
  let loading = $state(true);
  let error = $state<string | null>(null);
  let paperWidth = $state<"58" | "80">("80");

  const dateTime = (value: string) =>
    new Intl.DateTimeFormat("en-KE", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Africa/Nairobi",
    }).format(new Date(value));

  async function loadReceipt() {
    const propertyId = workspace.currentId;
    if (propertyId === null) {
      error = "Choose a property before printing a receipt.";
      loading = false;
      return;
    }

    try {
      receipt = await api.get<Receipt>(
        `/properties/${propertyId}/bookings/${bookingId}/receipt`,
      );
      const url = new URL("/receipts/verify", window.location.origin);
      url.hash = new URLSearchParams({
        p: String(propertyId),
        t: receipt.verificationToken,
      }).toString();
      qrDataUrl = await QRCode.toDataURL(url.toString(), {
        errorCorrectionLevel: "M",
        margin: 1,
        width: 240,
      });
    } catch (err) {
      error =
        err instanceof ApiError
          ? err.message
          : "The receipt could not be prepared. Please try again.";
    } finally {
      loading = false;
    }
  }

  function printReceipt() {
    document.body.classList.add("printing-thermal-receipt");
    window.addEventListener(
      "afterprint",
      () => document.body.classList.remove("printing-thermal-receipt"),
      { once: true },
    );
    window.print();
  }

  onMount(() => {
    void loadReceipt();
  });

  onDestroy(() => {
    if (typeof document !== "undefined") {
      document.body.classList.remove("printing-thermal-receipt");
    }
  });
</script>

<Modal title="Booking receipt" open={true} {onclose} width="max-w-md">
  {#if loading}
    <div class="py-8 text-center text-sm text-ink-muted">
      Preparing receipt…
    </div>
  {:else if error}
    <p class="rounded-md bg-error-soft p-3 text-sm text-error">{error}</p>
  {:else if receipt}
    <div class="mb-3 flex items-center justify-between gap-3">
      <label class="text-xs font-medium text-ink-muted" for="receipt-width">
        Thermal paper width
      </label>
      <select
        id="receipt-width"
        class="h-9 rounded-md border border-line-strong bg-surface px-2 text-sm text-ink"
        bind:value={paperWidth}
      >
        <option value="58">58 mm</option>
        <option value="80">80 mm</option>
      </select>
    </div>

    <article
      class="thermal-receipt thermal-receipt--{paperWidth}"
      aria-label="Printable booking receipt"
    >
      <header class="receipt-center">
        <h2 class="receipt-property">{receipt.property.name}</h2>
        {#if receipt.property.address}
          <p>{receipt.property.address}</p>
        {/if}
        <p>{receipt.property.town}, {receipt.property.county}</p>
        {#if receipt.property.phone}
          <p>{receipt.property.phone}</p>
        {/if}
        <p class="receipt-title">BOOKING RECEIPT</p>
      </header>

      <hr />
      <dl class="receipt-pairs">
        <dt>Booking</dt>
        <dd>{receipt.booking.reference}</dd>
        <dt>Guest</dt>
        <dd>{receipt.booking.guestName}</dd>
        <dt>Served by</dt>
        <dd>{receipt.booking.servedBy ?? "Not recorded"}</dd>
        <dt>Phone</dt>
        <dd>{receipt.booking.guestPhone}</dd>
        <dt>Room</dt>
        <dd>{receipt.booking.roomNumber} · {receipt.booking.roomType}</dd>
        <dt>Check in</dt>
        <dd>{dateTime(receipt.booking.checkInDate)}</dd>
        <dt>Check out</dt>
        <dd>{dateTime(receipt.booking.checkOutDate)}</dd>
        <dt>Guests</dt>
        <dd>
          {receipt.booking.adults} adult{receipt.booking.adults === 1
            ? ""
            : "s"}
          {#if receipt.booking.children > 0}
            · {receipt.booking.children} child{receipt.booking.children === 1
              ? ""
              : "ren"}
          {/if}
        </dd>
        <dt>Issued</dt>
        <dd>{dateTime(receipt.issuedAt)}</dd>
      </dl>

      <hr />
      <div class="receipt-line">
        <span>Room charges</span>
        <span>{formatMoney(receipt.roomChargesCents)}</span>
      </div>
      {#each receipt.services as service}
        <div class="receipt-line">
          <span>{service.name} × {service.quantity}</span>
          <span>{formatMoney(service.subtotalCents)}</span>
        </div>
      {/each}
      <hr />
      <div class="receipt-line receipt-strong">
        <span>Total charges</span>
        <span>{formatMoney(receipt.totalChargesCents)}</span>
      </div>

      <h3 class="receipt-section">Payment history</h3>
      {#if receipt.payments.length === 0}
        <p>No payments recorded.</p>
      {:else}
        {#each receipt.payments as payment (payment.id)}
          <div class="receipt-payment">
            <div class="receipt-line">
              <span>
                {payment.type === "refund" ? "Refund" : payment.type}
                · {payment.paymentMethod.replace(/_/g, " ")}
              </span>
              <span>
                {payment.type === "refund" ? "−" : ""}
                {formatMoney(payment.amountCents)}
              </span>
            </div>
            <p>
              {payment.status} · {dateTime(payment.paymentDate)}
              {#if payment.transactionReferenceCode}
                · Ref {payment.transactionReferenceCode}
              {/if}
            </p>
          </div>
        {/each}
      {/if}

      <hr />
      <div class="receipt-line">
        <span>Successful payments</span>
        <span>{formatMoney(receipt.paidCents)}</span>
      </div>
      {#if receipt.refundedCents > 0}
        <div class="receipt-line">
          <span>Refunds</span>
          <span>−{formatMoney(receipt.refundedCents)}</span>
        </div>
      {/if}
      <div class="receipt-line receipt-strong">
        <span>Balance due</span>
        <span>{formatMoney(receipt.balanceCents)}</span>
      </div>

      <div class="receipt-center receipt-qr">
        {#if qrDataUrl}
          <img
            src={qrDataUrl}
            alt={`Scan to verify booking ${receipt.booking.reference}`}
          />
          <p>Scan in NeoAMS to verify this booking</p>
        {/if}
        <p class="receipt-muted">
          Booking/payment receipt only. Not a tax invoice.
        </p>
      </div>
    </article>
  {/if}

  {#snippet footer()}
    <div class="flex justify-end gap-2">
      <Button variant="secondary" onclick={onclose}>Close</Button>
      <Button
        onclick={printReceipt}
        disabled={loading || error !== null || !qrDataUrl}
      >
        <Printer class="size-4" />
        Print receipt
      </Button>
    </div>
  {/snippet}
</Modal>
