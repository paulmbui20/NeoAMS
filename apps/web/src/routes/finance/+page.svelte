<!--
  src/routes/finance/+page.svelte
  Financial overview, cash flow trends, and payment verification/refunds.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { goto } from "$app/navigation";
  import { api, ApiError } from "$lib/api/client";
  import { session } from "$lib/api/session.svelte";
  import { workspace } from "$lib/api/workspace.svelte";
  import PageHeader from "$lib/components/shell/PageHeader.svelte";
  import PropertyRequired from "$lib/components/shell/PropertyRequired.svelte";
  import Badge from "$lib/components/ui/Badge.svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import Card from "$lib/components/ui/Card.svelte";
  import Empty from "$lib/components/ui/Empty.svelte";
  import Field from "$lib/components/ui/Field.svelte";
  import Input from "$lib/components/ui/Input.svelte";
  import SearchField from "$lib/components/ui/SearchField.svelte";
  import Select from "$lib/components/ui/Select.svelte";
  import Modal from "$lib/components/ui/Modal.svelte";
  import Table from "$lib/components/ui/Table.svelte";
  import { LineChart } from "layerchart";
  import { toast } from "$lib/components/ui/toast.svelte";
  import {
    centsToShillings,
    formatDate,
    formatMoney,
    paymentLabel,
    paymentTone,
    shillingsToCents,
  } from "$lib/ui/status";
  import { RotateCcw, Check, X, RefreshCw } from "lucide-svelte";

  type Summary = {
    roomRevenueCents: number;
    collectedCents: number;
    expenseCents: number;
    netCents: number;
    bookings: number;
  };

  type Revenue = {
    groupBy: string;
    data: {
      period: string;
      totalCents: number;
      collectedCents: number;
      expenseCents: number;
      bookings: number;
    }[];
  };

  type Payment = {
    id: number;
    bookingId: number;
    bookingReference: string;
    guestName: string;
    type: string;
    status: string;
    amountCents: number;
    refundOfPaymentId: number | null;
    refundedCents: number;
    paymentMethod: string | null;
    transactionReferenceCode: string | null;
    proofMessage: string | null;
    submittedByGuest: boolean;
    paymentDate: string;
  };

  const today = new Date();
  const monthStart = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1),
  )
    .toISOString()
    .slice(0, 10);
  const todayString = today.toISOString().slice(0, 10);

  let from = $state(monthStart);
  let to = $state(todayString);

  let summary = $state<Summary | null>(null);
  let revenue = $state<Revenue | null>(null);
  let payments = $state<Payment[]>([]);
  let paymentTotal = $state(0);
  let loading = $state(false);
  let error = $state<string | null>(null);

  // Process Refund Modal state
  let refundingPayment = $state<Payment | null>(null);
  let refundForm = $state({
    amountShillings: 0,
    paymentMethod: "mpesa",
    reason: "",
    transactionReferenceCode: "",
  });
  let refundBusy = $state(false);

  let q = $state("");

  const filteredPayments = $derived.by(() => {
    const term = q.trim().toLowerCase();
    if (!term) return payments;
    return payments.filter((payment) =>
      [
        payment.bookingReference,
        payment.guestName,
        payment.paymentMethod?.replace(/_/g, " ") ?? "",
        payment.transactionReferenceCode ?? "",
        paymentLabel(payment.status),
        paymentLabel(payment.type),
      ]
        .join(" ")
        .toLowerCase()
        .includes(term),
    );
  });

  const paymentMethodOptions = [
    { value: "mpesa", label: "M-PESA" },
    { value: "cash", label: "Cash" },
    { value: "card", label: "Card" },
    { value: "bank_transfer", label: "Bank Transfer" },
    { value: "airtel_money", label: "Airtel Money" },
    { value: "other", label: "Other" },
  ];

  async function load() {
    const propertyId = workspace.currentId;
    if (propertyId === null) {
      summary = null;
      revenue = null;
      payments = [];
      paymentTotal = 0;
      return;
    }
    if (from && to && from > to) {
      error = "The start date must be on or before the end date.";
      summary = null;
      revenue = null;
      payments = [];
      paymentTotal = 0;
      return;
    }
    loading = true;
    error = null;
    try {
      const rangeDays =
        from && to
          ? (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
            86_400_000
          : 0;
      const groupBy = rangeDays > 62 ? "month" : "day";
      const [summaryResult, revenueResult, paymentResult] = await Promise.all([
        api.get<Summary>(`/properties/${propertyId}/reports/summary`, {
          query: { from, to },
        }),
        api.get<Revenue>(`/properties/${propertyId}/reports/revenue`, {
          query: { from, to, groupBy },
        }),
        api.get<{
          data: Payment[];
          meta: { total: number };
        }>(`/properties/${propertyId}/payments`, {
          query: { from, to, limit: 50, offset: 0 },
        }),
      ]);
      summary = summaryResult;
      revenue = revenueResult;
      payments = paymentResult.data;
      paymentTotal = paymentResult.meta.total;
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        error =
          "You are not authorized to view financial reports for this property.";
      } else {
        error =
          err instanceof ApiError
            ? err.message
            : "The financial figures could not be loaded.";
      }
      summary = null;
      revenue = null;
      payments = [];
      paymentTotal = 0;
    } finally {
      loading = false;
    }
  }

  async function review(payment: Payment, approve: boolean) {
    const propertyId = workspace.currentId;
    if (propertyId === null) return;
    try {
      await api.post(
        `/properties/${propertyId}/payments/${payment.id}/review`,
        { decision: approve ? "succeeded" : "failed" },
      );
      toast.success(
        approve ? "Payment accepted" : "Payment declined",
        `${payment.bookingReference} · ${formatMoney(payment.amountCents)}`,
      );
      await load();
    } catch (err) {
      toast.error(
        "Could not review payment",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    }
  }

  function openRefund(p: Payment) {
    refundingPayment = p;
    refundForm = {
      amountShillings: centsToShillings(
        Math.max(0, p.amountCents - p.refundedCents),
      ),
      paymentMethod: p.paymentMethod ?? "mpesa",
      reason: "",
      transactionReferenceCode: "",
    };
  }

  function closeRefund() {
    refundingPayment = null;
  }

  async function submitRefund() {
    if (!refundingPayment) return;
    const propertyId = workspace.currentId;
    if (propertyId === null) return;

    const amountCents = shillingsToCents(refundForm.amountShillings);
    if (
      !refundForm.reason.trim() ||
      !Number.isFinite(refundForm.amountShillings) ||
      amountCents <= 0 ||
      amountCents >
        Math.max(
          0,
          refundingPayment.amountCents - refundingPayment.refundedCents,
        ) ||
      amountCents > 100_000_000
    ) {
      toast.error("Enter a valid refund amount and reason.");
      return;
    }

    refundBusy = true;
    try {
      await api.post(
        `/properties/${propertyId}/payments/${refundingPayment.id}/refund`,
        {
          amountCents,
          paymentMethod: refundForm.paymentMethod,
          reason: refundForm.reason.trim(),
          transactionReferenceCode:
            refundForm.transactionReferenceCode.trim() || undefined,
        },
      );
      toast.success(
        "Refund processed",
        `${formatMoney(amountCents)} for ${refundingPayment.bookingReference}`,
      );
      closeRefund();
      await load();
    } catch (err) {
      toast.error(
        "Could not process refund",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      refundBusy = false;
    }
  }

  onMount(async () => {
    if (!session.loading && !session.isSignedIn) {
      await goto("/login", { replaceState: true });
      return;
    }
    await workspace.load();
  });

  $effect(() => {
    const id = workspace.currentId;
    if (id !== null && session.isSignedIn) {
      void load();
    }
  });

  const financialTrend = $derived.by(() => {
    if (!revenue) return [];
    const valuesByPeriod = new Map(
      revenue.data.map((row) => [row.period, row]),
    );
    if (!from || !to || from > to) {
      return revenue.data.map((row) => ({
        period: row.period,
        roomRevenue: row.totalCents / 100,
        collectedCash: row.collectedCents / 100,
        expenses: row.expenseCents / 100,
      }));
    }

    const periods: string[] = [];
    const start = new Date(`${from}T00:00:00Z`);
    const end = new Date(`${to}T00:00:00Z`);
    if (revenue.groupBy === "month") {
      start.setUTCDate(1);
      end.setUTCDate(1);
      for (
        const cursor = new Date(start);
        cursor <= end;
        cursor.setUTCMonth(cursor.getUTCMonth() + 1)
      ) {
        periods.push(cursor.toISOString().slice(0, 7));
      }
    } else {
      for (
        const cursor = new Date(start);
        cursor <= end;
        cursor.setUTCDate(cursor.getUTCDate() + 1)
      ) {
        periods.push(cursor.toISOString().slice(0, 10));
      }
    }

    return periods.map((period) => {
      const row = valuesByPeriod.get(period);
      return {
        period,
        roomRevenue: (row?.totalCents ?? 0) / 100,
        collectedCash: (row?.collectedCents ?? 0) / 100,
        expenses: (row?.expenseCents ?? 0) / 100,
      };
    });
  });
</script>

<PageHeader
  title="Overview & Payments"
  description="Cash flow, revenue analytics, and guest payment verification."
/>

{#if !workspace.ready}
  <div class="panel p-6 text-center text-sm text-ink-muted">Loading…</div>
{:else if !workspace.currentId}
  <PropertyRequired />
{:else}
  <div
    class="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between"
  >
    <form
      class="grid min-w-0 grid-cols-2 items-end gap-2 sm:flex"
      onsubmit={(e) => {
        e.preventDefault();
        void load();
      }}
    >
      <div class="min-w-0 sm:w-40">
        <label class="label" for="from">From</label>
        <Input id="from" type="date" bind:value={from} />
      </div>
      <div class="min-w-0 sm:w-40">
        <label class="label" for="to">To</label>
        <Input id="to" type="date" bind:value={to} />
      </div>
      <Button
        type="submit"
        {loading}
        class="col-span-2 w-full sm:col-span-1 sm:w-auto"
      >
        Filter
      </Button>
    </form>
  </div>

  {#if error}
    <div class="panel p-6">
      <p class="text-sm text-error">{error}</p>
    </div>
  {:else if summary}
    <!-- Metrics Grid -->
    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div class="panel min-w-0 p-4">
        <p class="text-xs font-medium text-ink-muted">Room Revenue</p>
        <p
          class="mt-1.5 text-xl font-semibold text-ink tabular-nums sm:text-2xl"
          data-numeric
        >
          {formatMoney(summary.roomRevenueCents)}
        </p>
        <p class="mt-0.5 text-xs text-ink-muted">
          from {summary.bookings} completed
          {summary.bookings === 1 ? "stay" : "stays"}
        </p>
      </div>

      <div class="panel min-w-0 p-4">
        <p class="text-xs font-medium text-ink-muted">Collected Cash</p>
        <p
          class="mt-1.5 text-xl font-semibold text-ink tabular-nums sm:text-2xl"
          data-numeric
        >
          {formatMoney(summary.collectedCents)}
        </p>
        <p class="mt-0.5 text-xs text-ink-muted">
          Successful payments less refunds
        </p>
      </div>

      <div class="panel min-w-0 p-4">
        <p class="text-xs font-medium text-ink-muted">Expenses</p>
        <p
          class="mt-1.5 text-xl font-semibold text-ink tabular-nums sm:text-2xl"
          data-numeric
        >
          {formatMoney(summary.expenseCents)}
        </p>
      </div>

      <div class="panel min-w-0 p-4">
        <p class="text-xs font-medium text-ink-muted">Net Cash Flow</p>
        <p
          class="mt-1.5 text-xl font-semibold tabular-nums sm:text-2xl {summary.netCents <
          0
            ? 'text-error'
            : 'text-success'}"
          data-numeric
        >
          {formatMoney(summary.netCents)}
        </p>
        <p class="mt-0.5 text-xs text-ink-muted">Collections less expenses</p>
      </div>
    </div>

    <!-- Financial activity chart -->
    {#if revenue && financialTrend.length > 0}
      <div class="mt-4">
        <Card
          title={revenue.groupBy === "month"
            ? "Monthly financial activity"
            : "Daily financial activity"}
          description="Room revenue is recognized at checkout; collections include successful payments less refunds. Values are in KES."
        >
          <div class="min-w-0" role="img" aria-label="Financial activity trend">
            <LineChart
              data={financialTrend}
              x="period"
              series={[
                {
                  key: "roomRevenue",
                  label: "Room revenue",
                  color: "var(--color-blue-500)",
                },
                {
                  key: "collectedCash",
                  label: "Collected cash",
                  color: "var(--color-emerald-500)",
                },
                {
                  key: "expenses",
                  label: "Expenses",
                  color: "var(--color-orange-500)",
                },
              ]}
              height={280}
              legend
            />
          </div>
        </Card>
      </div>
    {/if}

    <!-- Payments List -->
    <div class="mt-6">
      <div
        class="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
      >
        <h2 class="text-base font-semibold text-ink">
          Payments ({paymentTotal})
        </h2>
        <div class="flex items-center gap-2">
          <SearchField
            bind:value={q}
            placeholder="Search payments…"
            label="Search payments"
            class="sm:w-64"
          />
          <Button
            variant="secondary"
            size="sm"
            onclick={() => void load()}
            disabled={loading}
            title="Refresh payments"
          >
            <RefreshCw class="size-4 {loading ? 'animate-spin' : ''}" />
            <span class="sr-only">Refresh</span>
          </Button>
        </div>
      </div>

      {#if q && payments.length < paymentTotal}
        <p class="mb-3 text-xs text-ink-muted">
          Search covers the {payments.length} most recent of {paymentTotal}
          payments in this period. Narrow the dates to search older records.
        </p>
      {/if}

      {#if payments.length === 0}
        <div class="panel">
          <Empty
            title="No payments found"
            description="Guest payments and desk transactions will appear here."
          />
        </div>
      {:else if filteredPayments.length === 0}
        <div class="panel">
          <Empty
            title="No loaded payments match your search"
            description={payments.length < paymentTotal
              ? `Only the ${payments.length} most recent of ${paymentTotal} payments were searched. Try a different term or narrow the date range to include older payments.`
              : "Try a different booking reference, guest or reference code."}
          />
        </div>
      {:else}
        <Table
          label="Payments"
          minWidth="64rem"
          columns={[
            { key: "reference", label: "Booking ref" },
            { key: "guest", label: "Guest" },
            { key: "type", label: "Type" },
            { key: "method", label: "Method" },
            { key: "amount", label: "Amount", align: "right" },
            { key: "status", label: "Status" },
            { key: "actions", label: "Actions", align: "right" },
          ]}
          rows={filteredPayments}
        >
          {#snippet row(payment)}
            <td class="px-4 py-3">
              <span class="font-medium text-ink font-mono">
                {payment.bookingReference}
              </span>
              <span class="mt-0.5 block text-xs text-ink-muted">
                {formatDate(payment.paymentDate)}
              </span>
            </td>
            <td class="px-4 py-3">
              <span class="text-ink">{payment.guestName}</span>
              {#if payment.submittedByGuest}
                <span class="mt-0.5 block text-xs text-ink-muted">
                  Submitted via guest portal
                </span>
              {/if}
            </td>
            <td class="px-4 py-3 capitalize text-ink-muted">
              {payment.type}
            </td>
            <td class="px-4 py-3 text-ink-muted">
              <span class="capitalize">
                {payment.paymentMethod?.replace(/_/g, " ") ?? "—"}
              </span>
              {#if payment.transactionReferenceCode}
                <span class="mt-0.5 block font-mono text-xs text-ink-faint">
                  {payment.transactionReferenceCode}
                </span>
              {/if}
            </td>
            <td
              class="px-4 py-3 text-right font-medium text-ink tabular-nums"
              data-numeric
            >
              {#if payment.type === "refund"}−{/if}{formatMoney(
                payment.amountCents,
              )}
              {#if payment.refundedCents > 0}
                <span class="mt-0.5 block text-xs text-error">
                  Refunded {formatMoney(payment.refundedCents)}
                </span>
              {/if}
            </td>
            <td class="px-4 py-3">
              <Badge tone={paymentTone(payment.status)}>
                {paymentLabel(payment.status)}
              </Badge>
            </td>
            <td class="px-4 py-3 text-right">
              <div
                class="flex justify-end items-center gap-1.5 whitespace-nowrap"
              >
                {#if payment.status === "pending"}
                  <Button size="sm" onclick={() => review(payment, true)}>
                    <Check class="size-3.5 mr-1" />
                    Accept
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onclick={() => review(payment, false)}
                  >
                    <X class="size-3.5 mr-1" />
                    Reject
                  </Button>
                {/if}
                {#if payment.status === "succeeded" && payment.type !== "refund" && payment.amountCents > payment.refundedCents}
                  <Button
                    size="sm"
                    variant="secondary"
                    onclick={() => openRefund(payment)}
                    title="Process refund"
                  >
                    <RotateCcw class="size-3.5 mr-1" />
                    Refund
                  </Button>
                {/if}
              </div>
            </td>
          {/snippet}
        </Table>
      {/if}
    </div>
  {/if}
{/if}

<!-- Process Refund Modal -->
<Modal
  title="Process Payment Refund"
  open={refundingPayment !== null}
  onclose={closeRefund}
  width="max-w-md"
>
  {#if refundingPayment}
    <div class="space-y-3">
      <div class="rounded-lg bg-surface-muted p-3 text-xs border border-line">
        <p class="font-medium text-ink">
          {refundingPayment.bookingReference} · {refundingPayment.guestName}
        </p>
        <p class="text-ink-muted mt-0.5">
          Original transaction: {formatMoney(refundingPayment.amountCents)} via {refundingPayment.paymentMethod}
        </p>
        <p class="mt-0.5 text-ink-muted">
          Remaining refundable: {formatMoney(
            Math.max(
              0,
              refundingPayment.amountCents - refundingPayment.refundedCents,
            ),
          )}
        </p>
      </div>

      <Field label="Refund Amount (KES)" required>
        {#snippet children({ id, describedBy })}
          <Input
            {id}
            {describedBy}
            type="number"
            min="0.01"
            max={centsToShillings(
              Math.max(
                0,
                (refundingPayment?.amountCents ?? 0) -
                  (refundingPayment?.refundedCents ?? 0),
              ),
            )}
            step="0.01"
            required
            bind:value={refundForm.amountShillings}
          />
        {/snippet}
      </Field>

      <Field label="Refund Method" required>
        {#snippet children({ id, describedBy })}
          <Select
            {id}
            {describedBy}
            bind:value={refundForm.paymentMethod}
            options={paymentMethodOptions}
          />
        {/snippet}
      </Field>

      <Field label="Reason for Refund" required>
        {#snippet children({ id, describedBy })}
          <Input
            {id}
            {describedBy}
            bind:value={refundForm.reason}
            required
            placeholder="Cancellation, room change, overpayment…"
          />
        {/snippet}
      </Field>

      <Field label="Transaction Reference Code">
        {#snippet children({ id, describedBy })}
          <Input
            {id}
            {describedBy}
            bind:value={refundForm.transactionReferenceCode}
            placeholder="M-PESA / Bank reversal ref"
          />
        {/snippet}
      </Field>
    </div>
  {/if}

  {#snippet footer()}
    <div class="flex justify-end gap-2">
      <Button variant="secondary" onclick={closeRefund} disabled={refundBusy}>
        Cancel
      </Button>
      <Button onclick={submitRefund} loading={refundBusy} disabled={refundBusy}>
        Confirm Refund
      </Button>
    </div>
  {/snippet}
</Modal>
