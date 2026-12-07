<!--
  src/routes/bookings/+page.svelte
  The bookings of the property.

  Search by reference, name, or phone; filter by status; create and edit
  bookings with a multi-step draft-persisted modal.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { api, ApiError } from "$lib/api/client";
  import { session } from "$lib/api/session.svelte";
  import { workspace } from "$lib/api/workspace.svelte";
  import BookingReceipt from "$lib/components/booking/BookingReceipt.svelte";
  import PageHeader from "$lib/components/shell/PageHeader.svelte";
  import PropertyRequired from "$lib/components/shell/PropertyRequired.svelte";
  import Badge from "$lib/components/ui/Badge.svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import Empty from "$lib/components/ui/Empty.svelte";
  import Table from "$lib/components/ui/Table.svelte";
  import Field from "$lib/components/ui/Field.svelte";
  import Input from "$lib/components/ui/Input.svelte";
  import Select from "$lib/components/ui/Select.svelte";
  import Modal from "$lib/components/ui/Modal.svelte";
  import { toast } from "$lib/components/ui/toast.svelte";
  import {
    bookingLabel,
    bookingTone,
    centsToShillings,
    formatDate,
    formatMoney,
    shillingsToCents,
  } from "$lib/ui/status";
  import { dateInNairobi, shiftDate } from "$lib/ui/date";
  import { createDraft } from "$lib/utils/draft";
  import {
    Plus,
    Pencil,
    Search,
    CreditCard,
    Check,
    X,
    UserCheck,
    UserPlus,
    Calendar,
    BedDouble,
    Receipt,
    RotateCcw,
  } from "lucide-svelte";

  type Booking = {
    id: number;
    reference: string;
    status: string;
    rateType: string;
    checkInDate: string;
    checkOutDate: string;
    totalCostCents: number;
    balanceCents: number;
    depositRequiredCents: number;
    source: string;
    roomId: number;
    roomNumber: string;
    roomType: string;
    guestId: number;
    guestName: string;
    guestPhone: string;
    adults?: number;
    children?: number;
    specialRequests?: string | null;
  };

  type Room = {
    id: number;
    roomNumber: string;
    floor: string | null;
    status: string;
    roomTypeId: number;
    isActive: boolean;
    totalCents: number;
  };

  type RoomType = {
    id: number;
    name: string;
    pricePerNightCents: number;
  };

  type BookingService = {
    id: number;
    name: string;
    description: string | null;
    priceCents: number;
    isActive: boolean;
  };

  type BookingServiceLine = {
    id: number;
    name: string;
    quantity: number;
    unitPriceCents: number;
    subtotalCents: number;
    paidCents: number;
  };

  type BookingServiceDetail = {
    services: BookingServiceLine[];
    balance: {
      totalChargesCents: number;
      paidCents: number;
      refundedCents: number;
      netPaidCents: number;
      balanceCents: number;
    };
  };

  type Guest = {
    id: number;
    firstName: string;
    lastName: string;
    phone: string;
    email: string | null;
    country: string | null;
  };

  type BookingDraft = {
    step: number;
    guestMode: "existing" | "new";
    selectedGuestId: number | null;
    newGuestFirstName: string;
    newGuestLastName: string;
    newGuestPhone: string;
    newGuestEmail: string;
    newGuestCountry: string;
    roomId: number | null;
    rateType: "nightly" | "hourly";
    checkInDate: string;
    checkOutDate: string;
    adults: number;
    children: number;
    source: string;
    specialRequests: string;
    serviceSelections: Record<number, boolean>;
    serviceQuantities: Record<number, string>;
    recordInitialPayment: boolean;
    initialPaymentAmountShillings: number;
    paymentMethod: string;
    transactionReferenceCode: string;
  };

  const bookingDraft = createDraft<BookingDraft>("booking-new");

  const statusOptions = [
    { value: "", label: "Any state" },
    { value: "pending", label: "Pending" },
    { value: "confirmed", label: "Confirmed" },
    { value: "checked_in", label: "Checked in" },
    { value: "checked_out", label: "Checked out" },
    { value: "cancelled", label: "Cancelled" },
    { value: "no_show", label: "No show" },
  ];

  const sourceOptions = [
    { value: "walk_in", label: "Walk in" },
    { value: "phone", label: "Phone call" },
    { value: "website", label: "Website" },
    { value: "social_media", label: "Social Media" },
    { value: "other", label: "Other" },
  ];

  let bookings = $state<Booking[]>([]);
  let total = $state(0);
  let loading = $state(false);
  let error = $state<string | null>(null);

  // Search & filter
  let q = $state(page.url.searchParams.get("q") ?? "");
  let status = $state(page.url.searchParams.get("status") ?? "");

  // Available rooms & guests
  let availableRooms = $state<Room[]>([]);
  let roomTypes = $state<RoomType[]>([]);
  let availableServices = $state<BookingService[]>([]);
  let depositPercent = $state(30);
  let loadingAvailableRooms = $state(false);
  let availabilityRequest = 0;
  let existingGuests = $state<Guest[]>([]);
  let guestSearchQuery = $state("");
  let searchingGuests = $state(false);

  // Create Booking Modal state
  let addingBooking = $state(false);
  let bookingStep = $state(1);
  let hasRestoredDraft = $state(false);
  let bookingBusy = $state(false);
  let bookingErrors = $state<Record<string, string>>({});
  let serviceQuantityErrors = $state<Record<number, string>>({});

  function getTodayString(offsetDays = 0): string {
    return shiftDate(dateInNairobi(), offsetDays);
  }

  function normalizeServiceQuantities(
    quantities: Record<number, string | number> | undefined,
  ): Record<number, string> {
    return Object.entries(quantities ?? {}).reduce<Record<number, string>>(
      (normalized, [id, quantity]) => {
        normalized[Number(id)] = String(quantity);
        return normalized;
      },
      {},
    );
  }

  let bookingForm = $state<BookingDraft>({
    step: 1,
    guestMode: "existing",
    selectedGuestId: null,
    newGuestFirstName: "",
    newGuestLastName: "",
    newGuestPhone: "",
    newGuestEmail: "",
    newGuestCountry: "",
    roomId: null,
    rateType: "nightly",
    checkInDate: getTodayString(0),
    checkOutDate: getTodayString(1),
    adults: 1,
    children: 0,
    source: "walk_in",
    specialRequests: "",
    serviceSelections: {},
    serviceQuantities: {},
    recordInitialPayment: false,
    initialPaymentAmountShillings: 0,
    paymentMethod: "mpesa",
    transactionReferenceCode: "",
  });

  // Edit Booking Modal state
  let editingBooking = $state<Booking | null>(null);
  let editForm = $state({
    adults: 1,
    children: 0,
    specialRequests: "",
    depositRequiredShillings: 0,
    source: "walk_in",
  });
  let editStep = $state(1);
  let editBusy = $state(false);

  // Record Payment Modal state
  let payingBooking = $state<Booking | null>(null);
  let paymentForm = $state({
    type: "payment",
    amountShillings: 0,
    paymentMethod: "mpesa",
    transactionReferenceCode: "",
  });
  let paymentBusy = $state(false);
  let receiptBookingId = $state<number | null>(null);

  // Booking service manager
  let managingServices = $state<Booking | null>(null);
  let managedServiceLines = $state<BookingServiceLine[]>([]);
  let serviceManagerBalance = $state<BookingServiceDetail["balance"] | null>(
    null,
  );
  let serviceManagerLoading = $state(false);
  let serviceManagerBusy = $state(false);
  let serviceManagerRequestToken = 0;
  let serviceEditQuantities = $state<Record<number, string>>({});
  let newServiceId = $state("");
  let newServiceQuantity = $state("1");

  async function load() {
    const propertyId = workspace.currentId;
    if (propertyId === null) {
      bookings = [];
      return;
    }
    loading = true;
    error = null;
    try {
      const result = await api.get<{
        data: Booking[];
        meta: { total: number; limit: number; offset: number };
      }>(`/properties/${propertyId}/bookings`, {
        query: {
          q: q.trim() || undefined,
          status: status || undefined,
          limit: 50,
          offset: 0,
        },
      });
      bookings = result.data;
      total = result.meta.total;
    } catch (err) {
      error =
        err instanceof ApiError
          ? err.message
          : "The bookings could not be loaded.";
      bookings = [];
    } finally {
      loading = false;
    }
  }

  async function loadRoomsAndTypes() {
    const propertyId = workspace.currentId;
    if (propertyId === null) return;
    try {
      const [typesRes, servicesRes, propertyRes] = await Promise.all([
        api.get<{ data: RoomType[] }>(`/properties/${propertyId}/room-types`),
        api.get<{ data: BookingService[] }>(
          `/properties/${propertyId}/services`,
        ),
        api.get<{ depositPercent: number }>(`/properties/${propertyId}`),
      ]);
      roomTypes = typesRes.data;
      availableServices = servicesRes.data.filter(
        (service) => service.isActive,
      );
      depositPercent = propertyRes.depositPercent;
    } catch (err) {
      toast.error(
        "Could not load booking options",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    }
  }

  async function loadAvailableRooms() {
    const propertyId = workspace.currentId;
    if (propertyId === null) return;
    const request = ++availabilityRequest;
    if (
      !bookingForm.checkInDate ||
      !bookingForm.checkOutDate ||
      bookingForm.checkOutDate <= bookingForm.checkInDate
    ) {
      availableRooms = [];
      loadingAvailableRooms = false;
      return;
    }

    loadingAvailableRooms = true;
    try {
      const result = await api.get<{
        data: {
          id: number;
          roomNumber: string;
          floor: string | null;
          roomType: { id: number; name: string };
          totalCents: number;
        }[];
      }>(`/properties/${propertyId}/availability`, {
        query: {
          type: bookingForm.rateType,
          checkInDate: bookingForm.checkInDate,
          checkOutDate: bookingForm.checkOutDate,
        },
      });
      if (request !== availabilityRequest || propertyId !== workspace.currentId)
        return;
      availableRooms = result.data.map((room) => ({
        id: room.id,
        roomNumber: room.roomNumber,
        floor: room.floor,
        status: "available",
        roomTypeId: room.roomType.id,
        isActive: true,
        totalCents: room.totalCents,
      }));
      if (!availableRooms.some((room) => room.id === bookingForm.roomId)) {
        bookingForm.roomId = null;
      }
    } catch (err) {
      if (
        request === availabilityRequest &&
        propertyId === workspace.currentId
      ) {
        availableRooms = [];
        toast.error(
          "Could not load available rooms",
          err instanceof ApiError ? err.message : "Please try again.",
        );
      }
    } finally {
      if (request === availabilityRequest) loadingAvailableRooms = false;
    }
  }

  async function searchGuests(searchTerm: string) {
    const propertyId = workspace.currentId;
    if (propertyId === null) return;
    searchingGuests = true;
    try {
      const res = await api.get<{ data: Guest[] }>(
        `/properties/${propertyId}/guests`,
        { query: { q: searchTerm.trim() || undefined, limit: 20 } },
      );
      existingGuests = res.data;
    } catch {
      existingGuests = [];
    } finally {
      searchingGuests = false;
    }
  }

  function openCreateBookingModal() {
    void searchGuests("");

    const saved = bookingDraft.load();
    if (saved) {
      const serviceQuantities = normalizeServiceQuantities(
        saved.serviceQuantities,
      );
      const serviceSelections =
        saved.serviceSelections ??
        Object.entries(serviceQuantities).reduce<Record<number, boolean>>(
          (selections, [id, quantity]) => {
            selections[Number(id)] = Number(quantity) > 0;
            return selections;
          },
          {},
        );
      bookingForm = {
        ...bookingForm,
        ...saved,
        serviceSelections,
        serviceQuantities,
        recordInitialPayment: saved.recordInitialPayment ?? false,
        initialPaymentAmountShillings: saved.initialPaymentAmountShillings ?? 0,
        paymentMethod: saved.paymentMethod ?? "mpesa",
        transactionReferenceCode: saved.transactionReferenceCode ?? "",
        source: sourceOptions.some((option) => option.value === saved.source)
          ? saved.source
          : "walk_in",
      };
      bookingStep = saved.step || 1;
      hasRestoredDraft = true;
    } else {
      bookingForm = {
        step: 1,
        guestMode: "existing",
        selectedGuestId: null,
        newGuestFirstName: "",
        newGuestLastName: "",
        newGuestPhone: "",
        newGuestEmail: "",
        newGuestCountry: "",
        roomId: null,
        rateType: "nightly",
        checkInDate: getTodayString(0),
        checkOutDate: getTodayString(1),
        adults: 1,
        children: 0,
        source: "walk_in",
        specialRequests: "",
        serviceSelections: {},
        serviceQuantities: {},
        recordInitialPayment: false,
        initialPaymentAmountShillings: 0,
        paymentMethod: "mpesa",
        transactionReferenceCode: "",
      };
      bookingStep = 1;
      hasRestoredDraft = false;
    }
    bookingErrors = {};
    serviceQuantityErrors = {};
    addingBooking = true;
    void loadRoomsAndTypes();
    void loadAvailableRooms();
  }

  function saveBookingProgress() {
    bookingDraft.save({
      ...bookingForm,
      step: bookingStep,
    });
  }

  function discardBookingDraft() {
    bookingDraft.clear();
    hasRestoredDraft = false;
    bookingForm = {
      step: 1,
      guestMode: "existing",
      selectedGuestId: null,
      newGuestFirstName: "",
      newGuestLastName: "",
      newGuestPhone: "",
      newGuestEmail: "",
      newGuestCountry: "",
      roomId: null,
      rateType: "nightly",
      checkInDate: getTodayString(0),
      checkOutDate: getTodayString(1),
      adults: 1,
      children: 0,
      source: "walk_in",
      specialRequests: "",
      serviceSelections: {},
      serviceQuantities: {},
      recordInitialPayment: false,
      initialPaymentAmountShillings: 0,
      paymentMethod: "mpesa",
      transactionReferenceCode: "",
    };
    bookingStep = 1;
  }

  function validateBookingStep1(): boolean {
    const errs: Record<string, string> = {};
    if (bookingForm.guestMode === "existing") {
      if (!bookingForm.selectedGuestId) {
        errs.selectedGuestId = "Please pick a guest from the directory";
      }
    } else {
      if (!bookingForm.newGuestFirstName.trim()) {
        errs.newGuestFirstName = "First name is required";
      }
      if (!bookingForm.newGuestLastName.trim()) {
        errs.newGuestLastName = "Last name is required";
      }
      if (!bookingForm.newGuestPhone.trim()) {
        errs.newGuestPhone = "Phone number is required";
      }
    }
    bookingErrors = errs;
    return Object.keys(errs).length === 0;
  }

  function validateBookingStep2(): boolean {
    const errs: Record<string, string> = {};
    if (
      !bookingForm.roomId ||
      !availableRooms.some((room) => room.id === bookingForm.roomId)
    ) {
      errs.roomId = "Please choose an available room";
    }
    if (!bookingForm.checkInDate) {
      errs.checkInDate = "Check-in date is required";
    }
    if (!bookingForm.checkOutDate) {
      errs.checkOutDate = "Check-out date is required";
    } else if (bookingForm.checkOutDate <= bookingForm.checkInDate) {
      errs.checkOutDate = "Check-out must be after check-in";
    }
    if (
      !Number.isInteger(bookingForm.adults) ||
      bookingForm.adults < 1 ||
      bookingForm.adults > 20
    ) {
      errs.adults = "At least 1 adult required";
    }
    const children = bookingForm.children ?? 0;
    if (!Number.isInteger(children) || children < 0 || children > 20) {
      errs.children = "Children must be between 0 and 20";
    }
    bookingErrors = errs;
    return Object.keys(errs).length === 0;
  }

  function validateBookingServices(): boolean {
    const errors: Record<number, string> = {};
    for (const service of availableServices) {
      if (!bookingForm.serviceSelections[service.id]) continue;
      const value = bookingForm.serviceQuantities[service.id] ?? "1";
      const error = serviceQuantityError(value);
      if (error) errors[service.id] = error;
    }
    serviceQuantityErrors = errors;
    const firstInvalidServiceId = Object.keys(errors)[0];
    if (firstInvalidServiceId) {
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLInputElement>(
            `[data-booking-service-quantity="${firstInvalidServiceId}"]`,
          )
          ?.focus();
      });
    }
    return firstInvalidServiceId === undefined;
  }

  function serviceQuantityError(value: string): string | null {
    const quantity = Number(value);
    return !value.trim() ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > 100
      ? "Enter a whole quantity from 1 to 100."
      : null;
  }

  function validateInitialPayment(): boolean {
    if (!bookingForm.recordInitialPayment) return true;
    const amountCents = shillingsToCents(
      bookingForm.initialPaymentAmountShillings,
    );
    if (
      !Number.isFinite(bookingForm.initialPaymentAmountShillings) ||
      amountCents <= 0 ||
      amountCents < requiredDepositCents ||
      amountCents > bookingGrandTotalCents ||
      amountCents > 100_000_000
    ) {
      bookingErrors = {
        initialPaymentAmountShillings:
          amountCents <= 0
            ? "Enter an amount greater than zero."
            : amountCents < requiredDepositCents
              ? `At least ${formatMoney(requiredDepositCents)} is required.`
              : "Enter a valid payment amount no greater than the booking total.",
      };
      return false;
    }
    bookingErrors = {};
    return true;
  }

  function nextBookingStep() {
    if (bookingStep === 1) {
      if (!validateBookingStep1()) return;
      bookingStep = 2;
      saveBookingProgress();
    } else if (bookingStep === 2) {
      if (!validateBookingStep2()) return;
      bookingStep = 3;
      saveBookingProgress();
    } else if (bookingStep === 3) {
      if (!validateBookingServices()) return;
      bookingStep = 4;
      saveBookingProgress();
    } else if (bookingStep === 4) {
      bookingStep = 5;
      saveBookingProgress();
    }
  }

  function prevBookingStep() {
    bookingStep = Math.max(1, bookingStep - 1);
    saveBookingProgress();
  }

  async function submitCreateBooking() {
    if (
      !validateBookingStep1() ||
      !validateBookingStep2() ||
      !validateBookingServices() ||
      !validateInitialPayment()
    ) {
      return;
    }
    const propertyId = workspace.currentId;
    if (propertyId === null) return;

    bookingBusy = true;
    try {
      const payload: Record<string, unknown> = {
        roomId: bookingForm.roomId,
        stay: {
          type: bookingForm.rateType,
          checkInDate: bookingForm.checkInDate,
          checkOutDate: bookingForm.checkOutDate,
        },
        adults: bookingForm.adults,
        children: bookingForm.children || 0,
        source: bookingForm.source,
        specialRequests: bookingForm.specialRequests.trim() || undefined,
        services: selectedServiceLines,
      };
      if (bookingForm.recordInitialPayment) {
        payload.initialPayment = {
          type: "deposit",
          amountCents: shillingsToCents(
            bookingForm.initialPaymentAmountShillings,
          ),
          paymentMethod: bookingForm.paymentMethod,
          transactionReferenceCode:
            bookingForm.transactionReferenceCode.trim() || undefined,
        };
      }

      if (bookingForm.guestMode === "existing" && bookingForm.selectedGuestId) {
        payload.guestId = bookingForm.selectedGuestId;
      } else {
        payload.guest = {
          firstName: bookingForm.newGuestFirstName.trim(),
          lastName: bookingForm.newGuestLastName.trim(),
          phone: bookingForm.newGuestPhone.trim(),
          email: bookingForm.newGuestEmail.trim() || undefined,
          country: bookingForm.newGuestCountry.trim() || undefined,
        };
      }

      await api.post(`/properties/${propertyId}/bookings`, payload);
      bookingDraft.clear();
      toast.success("Booking created", "The reservation is saved.");
      addingBooking = false;
      await load();
    } catch (err) {
      toast.error(
        "Could not create booking",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      bookingBusy = false;
    }
  }

  async function openEditBooking(b: Booking) {
    const propertyId = workspace.currentId;
    if (propertyId === null) return;
    editBusy = true;
    try {
      const detail = await api.get<{
        booking: {
          adults: number;
          children: number;
          specialRequests: string | null;
          depositRequiredCents: number;
          source: string;
        };
      }>(`/properties/${propertyId}/bookings/${b.id}`);
      editingBooking = {
        ...b,
        adults: detail.booking.adults,
        children: detail.booking.children,
        specialRequests: detail.booking.specialRequests,
        depositRequiredCents: detail.booking.depositRequiredCents,
        source: detail.booking.source,
      };
      editForm = {
        adults: detail.booking.adults,
        children: detail.booking.children,
        specialRequests: detail.booking.specialRequests ?? "",
        depositRequiredShillings: centsToShillings(
          detail.booking.depositRequiredCents,
        ),
        source: detail.booking.source,
      };
      editStep = 1;
    } catch (err) {
      toast.error(
        "Could not load booking",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      editBusy = false;
    }
  }

  function closeEditBooking() {
    editingBooking = null;
  }

  async function submitEditBooking() {
    if (!editingBooking) return;
    const propertyId = workspace.currentId;
    if (propertyId === null) return;
    const depositShillings = editForm.depositRequiredShillings ?? 0;
    const depositRequiredCents = shillingsToCents(depositShillings);
    if (
      !Number.isFinite(depositShillings) ||
      depositRequiredCents < 0 ||
      depositRequiredCents > 100_000_000
    ) {
      toast.error("Please enter a valid deposit amount.");
      return;
    }

    editBusy = true;
    try {
      await api.patch(
        `/properties/${propertyId}/bookings/${editingBooking.id}`,
        {
          adults: editForm.adults,
          children: editForm.children,
          specialRequests: editForm.specialRequests.trim() || undefined,
          depositRequiredCents,
          source: editForm.source,
        },
      );

      toast.success(
        "Booking updated",
        `${editingBooking.reference} has been saved.`,
      );
      closeEditBooking();
      await load();
    } catch (err) {
      toast.error(
        "Could not update booking",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      editBusy = false;
    }
  }

  async function transition(booking: Booking, action: string) {
    const propertyId = workspace.currentId;
    if (propertyId === null) return;
    try {
      await api.post(
        `/properties/${propertyId}/bookings/${booking.id}/${action}`,
      );
      toast.success(
        `${booking.reference} — ${action.replace("-", " ")}`,
        "The booking state has been updated.",
      );
      await load();
    } catch (err) {
      toast.error(
        "Action failed",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    }
  }

  function openRecordPayment(b: Booking) {
    payingBooking = b;
    paymentForm = {
      type: "payment",
      amountShillings: centsToShillings(Math.max(0, b.balanceCents)),
      paymentMethod: "mpesa",
      transactionReferenceCode: "",
    };
  }

  function closeRecordPayment() {
    payingBooking = null;
  }

  async function submitRecordPayment() {
    if (!payingBooking) return;
    const propertyId = workspace.currentId;
    if (propertyId === null) return;

    const amountCents = shillingsToCents(paymentForm.amountShillings);
    if (
      !Number.isFinite(paymentForm.amountShillings) ||
      amountCents <= 0 ||
      amountCents > payingBooking.balanceCents ||
      amountCents > 100_000_000
    ) {
      toast.error(
        amountCents > payingBooking.balanceCents
          ? `The remaining balance is ${formatMoney(payingBooking.balanceCents)}.`
          : "Please enter a valid amount",
      );
      return;
    }

    paymentBusy = true;
    try {
      await api.post(
        `/properties/${propertyId}/bookings/${payingBooking.id}/payments`,
        {
          type: paymentForm.type,
          amountCents,
          paymentMethod: paymentForm.paymentMethod,
          transactionReferenceCode:
            paymentForm.transactionReferenceCode.trim() || undefined,
        },
      );

      toast.success(
        "Payment recorded",
        `${formatMoney(amountCents)} received for ${payingBooking.reference}.`,
      );
      closeRecordPayment();
      await load();
    } catch (err) {
      toast.error(
        "Could not record payment",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      paymentBusy = false;
    }
  }

  async function openManageServices(booking: Booking) {
    const propertyId = workspace.currentId;
    if (propertyId === null) return;
    const requestToken = ++serviceManagerRequestToken;
    managingServices = booking;
    serviceManagerLoading = true;
    managedServiceLines = [];
    serviceManagerBalance = null;
    try {
      const [detail, serviceList] = await Promise.all([
        api.get<BookingServiceDetail>(
          `/properties/${propertyId}/bookings/${booking.id}`,
        ),
        api.get<{ data: BookingService[] }>(
          `/properties/${propertyId}/services`,
        ),
      ]);
      if (requestToken !== serviceManagerRequestToken) return;
      availableServices = serviceList.data.filter(
        (service) => service.isActive,
      );
      managedServiceLines = detail.services;
      serviceManagerBalance = detail.balance;
      serviceEditQuantities = Object.fromEntries(
        detail.services.map((line) => [line.id, String(line.quantity)]),
      );
      newServiceId = availableServices[0]
        ? String(availableServices[0].id)
        : "";
      newServiceQuantity = "1";
    } catch (err) {
      if (requestToken !== serviceManagerRequestToken) return;
      managingServices = null;
      toast.error(
        "Could not load booking services",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      if (requestToken === serviceManagerRequestToken) {
        serviceManagerLoading = false;
      }
    }
  }

  function closeManageServices() {
    if (serviceManagerBusy) return;
    serviceManagerRequestToken++;
    managingServices = null;
  }

  function applyServiceDetail(detail: BookingServiceDetail) {
    managedServiceLines = detail.services;
    serviceManagerBalance = detail.balance;
    serviceEditQuantities = Object.fromEntries(
      detail.services.map((line) => [line.id, String(line.quantity)]),
    );
  }

  async function addBookingService() {
    if (!managingServices) return;
    const propertyId = workspace.currentId;
    const serviceId = Number(newServiceId);
    const quantity = Number(newServiceQuantity);
    if (
      propertyId === null ||
      !Number.isInteger(serviceId) ||
      serviceId < 1 ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > 100
    ) {
      toast.error("Choose a service and enter a quantity from 1 to 100.");
      return;
    }
    serviceManagerBusy = true;
    try {
      const detail = await api.post<BookingServiceDetail>(
        `/properties/${propertyId}/bookings/${managingServices.id}/services`,
        { serviceId, quantity },
      );
      applyServiceDetail(detail);
      toast.success("Service added", `${managingServices.reference} updated.`);
      await load();
    } catch (err) {
      toast.error(
        "Could not add service",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      serviceManagerBusy = false;
    }
  }

  async function updateBookingService(line: BookingServiceLine) {
    if (!managingServices) return;
    const propertyId = workspace.currentId;
    const quantity = Number(serviceEditQuantities[line.id]);
    if (
      propertyId === null ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > 100
    ) {
      toast.error("Enter a whole quantity from 1 to 100.");
      return;
    }
    if (quantity === line.quantity) return;
    serviceManagerBusy = true;
    try {
      const detail = await api.patch<BookingServiceDetail>(
        `/properties/${propertyId}/bookings/${managingServices.id}/services/${line.id}`,
        { quantity },
      );
      applyServiceDetail(detail);
      toast.success(
        "Service updated",
        `${managingServices.reference} updated.`,
      );
      await load();
    } catch (err) {
      toast.error(
        "Could not update service",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      serviceManagerBusy = false;
    }
  }

  async function removeBookingService(line: BookingServiceLine) {
    if (!managingServices) return;
    const propertyId = workspace.currentId;
    if (propertyId === null) return;
    serviceManagerBusy = true;
    try {
      const detail = await api.delete<BookingServiceDetail>(
        `/properties/${propertyId}/bookings/${managingServices.id}/services/${line.id}`,
      );
      applyServiceDetail(detail);
      toast.success(
        "Service removed",
        `${managingServices.reference} updated.`,
      );
      await load();
    } catch (err) {
      toast.error(
        "Could not remove service",
        err instanceof ApiError ? err.message : "Please try again.",
      );
    } finally {
      serviceManagerBusy = false;
    }
  }

  async function search(e?: SubmitEvent) {
    e?.preventDefault();
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    if (status) params.set("status", status);
    const query = params.toString();
    await goto(`/bookings${query ? `?${query}` : ""}`, {
      replaceState: true,
      keepFocus: true,
    });
    await load();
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
    if (id !== null && session.isSignedIn) void load();
  });

  function nextActions(booking: Booking): { label: string; action: string }[] {
    switch (booking.status) {
      case "pending":
        return [{ label: "Confirm", action: "confirm" }];
      case "confirmed":
        return [{ label: "Check in", action: "check-in" }];
      case "checked_in":
        return [{ label: "Check out", action: "check-out" }];
      default:
        return [];
    }
  }

  const selectedGuestObj = $derived(
    existingGuests.find((g) => g.id === bookingForm.selectedGuestId),
  );

  const selectedRoomObj = $derived(
    availableRooms.find((r) => r.id === bookingForm.roomId),
  );

  const selectedRoomTypeObj = $derived(
    roomTypes.find((t) => t.id === selectedRoomObj?.roomTypeId),
  );
  const selectedServiceLines = $derived.by(() =>
    availableServices.flatMap((service) => {
      if (!bookingForm.serviceSelections[service.id]) return [];
      const quantity = Number(bookingForm.serviceQuantities[service.id] ?? "1");
      return Number.isInteger(quantity) && quantity >= 1 && quantity <= 100
        ? [{ serviceId: service.id, quantity }]
        : [];
    }),
  );
  const selectedServiceCount = $derived(
    availableServices.filter(
      (service) => bookingForm.serviceSelections[service.id],
    ).length,
  );
  const selectedServicesTotalCents = $derived(
    selectedServiceLines.reduce((total, line) => {
      const service = availableServices.find(({ id }) => id === line.serviceId);
      return total + (service?.priceCents ?? 0) * line.quantity;
    }, 0),
  );
  const bookingGrandTotalCents = $derived(
    (selectedRoomObj?.totalCents ?? 0) + selectedServicesTotalCents,
  );
  const requiredDepositCents = $derived(
    Math.ceil(((selectedRoomObj?.totalCents ?? 0) * depositPercent) / 100),
  );
</script>

<PageHeader
  title="Bookings"
  description={total > 0
    ? `${total} booking${total === 1 ? "" : "s"} found.`
    : "The reservations of this property."}
/>

{#if !workspace.ready}
  <div class="panel p-6 text-center text-sm text-ink-muted">Loading…</div>
{:else if !workspace.currentId}
  <PropertyRequired />
{:else}
  <!-- Header controls -->
  <div
    class="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
  >
    <form class="flex flex-1 flex-col gap-2 sm:flex-row" onsubmit={search}>
      <div class="flex-1">
        <Input
          bind:value={q}
          placeholder="Reference, guest name or phone"
          aria-label="Search bookings"
        />
      </div>
      <div class="sm:w-44">
        <Select bind:value={status} options={statusOptions} />
      </div>
      <Button type="submit" {loading}>
        <Search class="size-4 mr-1.5" />
        Search
      </Button>
      {#if q || status}
        <Button
          variant="ghost"
          onclick={() => {
            q = "";
            status = "";
            void search();
          }}
        >
          Clear
        </Button>
      {/if}
    </form>

    <Button onclick={openCreateBookingModal}>
      <Plus class="size-4 mr-1.5" />
      New Booking
    </Button>
  </div>

  {#if error}
    <div class="panel p-6">
      <p class="text-sm text-error">{error}</p>
    </div>
  {:else if loading && bookings.length === 0}
    <div class="panel p-6 text-center text-sm text-ink-muted">
      Loading bookings…
    </div>
  {:else if bookings.length === 0}
    <div class="panel">
      <Empty
        title="No bookings found"
        description={q || status
          ? "No reservations match your search filter."
          : "There are no bookings recorded in this property yet."}
      />
    </div>
  {:else}
    <Table
      label="Bookings"
      minWidth="64rem"
      columns={[
        { key: "reference", label: "Reference" },
        { key: "guest", label: "Guest" },
        { key: "room", label: "Room" },
        { key: "dates", label: "Dates" },
        { key: "total", label: "Total", align: "right" },
        { key: "status", label: "Status" },
        { key: "actions", label: "Actions", align: "right" },
      ]}
      rows={bookings}
    >
      {#snippet row(booking)}
        <td class="px-4 py-3">
          <span class="font-medium text-ink">{booking.reference}</span>
          <span class="mt-0.5 block text-xs text-ink-muted">
            {booking.source.replace(/_/g, " ")}
          </span>
        </td>
        <td class="px-4 py-3">
          <span class="text-ink font-medium">{booking.guestName}</span>
          <span class="mt-0.5 block text-xs text-ink-muted">
            {booking.guestPhone}
          </span>
        </td>
        <td class="px-4 py-3">
          <span class="text-ink font-medium">Room {booking.roomNumber}</span>
          <span class="mt-0.5 block text-xs text-ink-muted">
            {booking.roomType}
          </span>
        </td>
        <td class="px-4 py-3 text-xs text-ink-muted whitespace-nowrap">
          {formatDate(booking.checkInDate)}
          <span class="mx-1">→</span>
          {formatDate(booking.checkOutDate)}
        </td>
        <td
          class="px-4 py-3 text-right font-medium text-ink tabular-nums"
          data-numeric
        >
          {formatMoney(booking.totalCostCents)}
        </td>
        <td class="px-4 py-3">
          <Badge tone={bookingTone(booking.status)}>
            {bookingLabel(booking.status)}
          </Badge>
        </td>
        <td class="px-4 py-3 text-right">
          <div class="flex justify-end items-center gap-1.5 whitespace-nowrap">
            <Button
              size="sm"
              variant="secondary"
              onclick={() => (receiptBookingId = booking.id)}
              title="Print booking receipt"
              aria-label={`Print receipt for ${booking.reference}`}
            >
              <Receipt class="size-3.5" />
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onclick={() => openManageServices(booking)}
              title="Manage booking services"
            >
              <Plus class="size-3.5" />
              Services
            </Button>
            {#if booking.balanceCents > 0}
              <Button
                size="sm"
                variant="secondary"
                onclick={() => openRecordPayment(booking)}
                title="Record payment"
              >
                <CreditCard class="size-3.5 mr-1" />
                Pay
              </Button>
            {/if}
            <Button
              size="sm"
              variant="secondary"
              onclick={() => openEditBooking(booking)}
              title="Edit reservation"
            >
              <Pencil class="size-3.5" />
            </Button>
            {#each nextActions(booking) as act (act.action)}
              <Button
                size="sm"
                variant="secondary"
                onclick={() => transition(booking, act.action)}
              >
                {act.label}
              </Button>
            {/each}
          </div>
        </td>
      {/snippet}
    </Table>
  {/if}
{/if}

<!-- Multi-Step Create Booking Modal -->
<Modal
  title="Create Booking"
  open={addingBooking}
  onclose={() => (addingBooking = false)}
  totalSteps={5}
  currentStep={bookingStep}
  width="max-w-2xl"
>
  {#if hasRestoredDraft}
    <div
      class="mb-4 flex items-center justify-between rounded-lg bg-surface-muted p-2.5 text-xs border border-line"
    >
      <span class="text-ink-muted"
        >Saved booking draft restored from your browser.</span
      >
      <button
        type="button"
        class="text-error font-medium hover:underline cursor-pointer"
        onclick={discardBookingDraft}
      >
        Discard draft
      </button>
    </div>
  {/if}

  {#if bookingStep === 1}
    <div class="space-y-4">
      <div>
        <p class="text-xs text-ink-muted">Step 1: Guest Selection</p>
        <p class="mt-0.5 text-sm text-ink">
          Select an existing guest from your directory or register a new one.
        </p>
      </div>

      <!-- Guest mode toggle -->
      <div class="flex rounded-lg border border-line bg-surface-muted p-1">
        <button
          type="button"
          class="flex-1 flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors cursor-pointer {bookingForm.guestMode ===
          'existing'
            ? 'bg-surface text-ink shadow-xs'
            : 'text-ink-muted hover:text-ink'}"
          onclick={() => {
            bookingForm.guestMode = "existing";
            saveBookingProgress();
          }}
        >
          <UserCheck class="size-3.5" />
          Pick Existing Guest
        </button>
        <button
          type="button"
          class="flex-1 flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors cursor-pointer {bookingForm.guestMode ===
          'new'
            ? 'bg-surface text-ink shadow-xs'
            : 'text-ink-muted hover:text-ink'}"
          onclick={() => {
            bookingForm.guestMode = "new";
            saveBookingProgress();
          }}
        >
          <UserPlus class="size-3.5" />
          New Guest
        </button>
      </div>

      {#if bookingForm.guestMode === "existing"}
        <div class="space-y-3">
          <div class="relative">
            <Search class="absolute left-2.5 top-2.5 size-4 text-ink-muted" />
            <input
              type="text"
              class="w-full rounded-md border border-line bg-surface py-2 pl-9 pr-3 text-sm text-ink placeholder:text-ink-faint focus:border-ink focus:outline-none"
              placeholder="Search by name, email, or phone…"
              bind:value={guestSearchQuery}
              oninput={() => searchGuests(guestSearchQuery)}
            />
          </div>

          {#if bookingErrors.selectedGuestId}
            <p class="text-xs text-error">{bookingErrors.selectedGuestId}</p>
          {/if}

          <div
            class="max-h-56 overflow-y-auto divide-y divide-line rounded-lg border border-line bg-surface"
          >
            {#if searchingGuests}
              <div class="p-4 text-center text-xs text-ink-muted">
                Searching guests…
              </div>
            {:else if existingGuests.length === 0}
              <div class="p-4 text-center text-xs text-ink-muted">
                No guests found. Switch to "New Guest" to create one.
              </div>
            {:else}
              {#each existingGuests as g (g.id)}
                <label
                  class="flex items-center gap-3 p-3 hover:bg-surface-muted cursor-pointer transition-colors"
                >
                  <input
                    type="radio"
                    name="selectedGuest"
                    value={g.id}
                    checked={bookingForm.selectedGuestId === g.id}
                    onchange={() => {
                      bookingForm.selectedGuestId = g.id;
                      saveBookingProgress();
                    }}
                    class="size-4 text-ink focus:ring-ink"
                  />
                  <div class="min-w-0 flex-1">
                    <p class="text-sm font-medium text-ink">
                      {g.firstName}
                      {g.lastName}
                    </p>
                    <p class="text-xs text-ink-muted">
                      {g.phone}{g.email ? ` · ${g.email}` : ""}
                    </p>
                  </div>
                  {#if g.country}
                    <Badge tone="neutral">{g.country}</Badge>
                  {/if}
                </label>
              {/each}
            {/if}
          </div>
        </div>
      {:else}
        <div class="grid gap-3 sm:grid-cols-2">
          <Field
            label="First Name"
            error={bookingErrors.newGuestFirstName}
            required
          >
            {#snippet children({ id, describedBy, invalid })}
              <Input
                {id}
                {describedBy}
                bind:value={bookingForm.newGuestFirstName}
                placeholder="Jane"
                error={invalid ? bookingErrors.newGuestFirstName : null}
                oninput={saveBookingProgress}
              />
            {/snippet}
          </Field>

          <Field
            label="Last Name"
            error={bookingErrors.newGuestLastName}
            required
          >
            {#snippet children({ id, describedBy, invalid })}
              <Input
                {id}
                {describedBy}
                bind:value={bookingForm.newGuestLastName}
                placeholder="Mwangi"
                error={invalid ? bookingErrors.newGuestLastName : null}
                oninput={saveBookingProgress}
              />
            {/snippet}
          </Field>

          <Field
            label="Phone Number"
            error={bookingErrors.newGuestPhone}
            required
          >
            {#snippet children({ id, describedBy, invalid })}
              <Input
                {id}
                {describedBy}
                type="tel"
                bind:value={bookingForm.newGuestPhone}
                placeholder="+254 712 345 678"
                error={invalid ? bookingErrors.newGuestPhone : null}
                oninput={saveBookingProgress}
              />
            {/snippet}
          </Field>

          <Field label="Email Address">
            {#snippet children({ id, describedBy })}
              <Input
                {id}
                {describedBy}
                type="email"
                bind:value={bookingForm.newGuestEmail}
                placeholder="jane@example.com"
                oninput={saveBookingProgress}
              />
            {/snippet}
          </Field>

          <div class="sm:col-span-2">
            <Field label="Country of Residence">
              {#snippet children({ id, describedBy })}
                <Input
                  {id}
                  {describedBy}
                  bind:value={bookingForm.newGuestCountry}
                  placeholder="e.g. Kenya"
                  oninput={saveBookingProgress}
                />
              {/snippet}
            </Field>
          </div>
        </div>
      {/if}
    </div>
  {:else if bookingStep === 2}
    <div class="space-y-4">
      <div>
        <p class="text-xs text-ink-muted">Step 2: Room & Dates</p>
        <p class="mt-0.5 text-sm text-ink">
          Select an available room, stay dates, and party details.
        </p>
      </div>

      <!-- Room Selection -->
      <Field label="Select Room" error={bookingErrors.roomId} required>
        {#snippet children({ id, describedBy })}
          <div class="grid gap-2 sm:grid-cols-2 max-h-48 overflow-y-auto p-1">
            {#if loadingAvailableRooms}
              <p class="text-xs text-ink-muted sm:col-span-2">
                Checking room availability…
              </p>
            {:else if availableRooms.length === 0}
              <p class="text-xs text-ink-muted sm:col-span-2">
                No bookable rooms are available for these dates.
              </p>
            {:else}
              {#each availableRooms as room (room.id)}
                {@const type = roomTypes.find((t) => t.id === room.roomTypeId)}
                <label
                  class="flex items-center gap-3 p-2.5 rounded-lg border border-line hover:bg-surface-muted cursor-pointer transition-colors {bookingForm.roomId ===
                  room.id
                    ? 'border-ink bg-surface-muted'
                    : ''}"
                >
                  <input
                    type="radio"
                    name="bookingRoom"
                    value={room.id}
                    checked={bookingForm.roomId === room.id}
                    onchange={() => {
                      bookingForm.roomId = room.id;
                      saveBookingProgress();
                    }}
                    class="size-4 text-ink focus:ring-ink"
                  />
                  <div class="min-w-0 flex-1">
                    <p class="text-xs font-semibold text-ink">
                      Room {room.roomNumber}
                      {#if room.floor}
                        <span class="text-ink-muted font-normal"
                          >({room.floor})</span
                        >
                      {/if}
                    </p>
                    <p class="text-xs text-ink-muted truncate">
                      {type?.name ?? "Room"}
                      · {formatMoney(room.totalCents)} for this stay
                    </p>
                  </div>
                </label>
              {/each}
            {/if}
          </div>
        {/snippet}
      </Field>

      <div class="grid gap-3 sm:grid-cols-2">
        <Field label="Check-in Date" error={bookingErrors.checkInDate} required>
          {#snippet children({ id, describedBy, invalid })}
            <Input
              {id}
              {describedBy}
              type="date"
              bind:value={bookingForm.checkInDate}
              error={invalid ? bookingErrors.checkInDate : null}
              onchange={() => {
                bookingForm.roomId = null;
                saveBookingProgress();
                void loadAvailableRooms();
              }}
            />
          {/snippet}
        </Field>

        <Field
          label="Check-out Date"
          error={bookingErrors.checkOutDate}
          required
        >
          {#snippet children({ id, describedBy, invalid })}
            <Input
              {id}
              {describedBy}
              type="date"
              bind:value={bookingForm.checkOutDate}
              error={invalid ? bookingErrors.checkOutDate : null}
              onchange={() => {
                bookingForm.roomId = null;
                saveBookingProgress();
                void loadAvailableRooms();
              }}
            />
          {/snippet}
        </Field>

        <Field label="Adults" error={bookingErrors.adults} required>
          {#snippet children({ id, describedBy, invalid })}
            <Input
              {id}
              {describedBy}
              type="number"
              min="1"
              max="20"
              bind:value={bookingForm.adults}
              error={invalid ? bookingErrors.adults : null}
              oninput={saveBookingProgress}
            />
          {/snippet}
        </Field>

        <Field label="Children" error={bookingErrors.children}>
          {#snippet children({ id, describedBy, invalid })}
            <Input
              {id}
              {describedBy}
              type="number"
              min="0"
              max="20"
              bind:value={bookingForm.children}
              error={invalid ? bookingErrors.children : null}
              oninput={saveBookingProgress}
            />
          {/snippet}
        </Field>
      </div>
    </div>
  {:else if bookingStep === 3}
    <div class="space-y-4">
      <div>
        <p class="text-xs text-ink-muted">Step 3: Add Services</p>
        <p class="mt-0.5 text-sm text-ink">
          Offer optional extras to your guest. Select any services they want to
          add.
        </p>
      </div>

      {#if availableServices.length === 0}
        <div
          class="rounded-lg border border-line bg-surface-muted p-4 text-sm text-ink-muted"
        >
          No active services are offered for this property.
        </div>
      {:else}
        <fieldset class="space-y-3">
          <legend class="text-sm font-semibold text-ink">
            Available services
          </legend>
          <p id="services-help" class="text-xs text-ink-muted">
            Select extras to add them to the booking. Quantities can be changed
            at any time.
          </p>
          <div class="grid gap-3">
            {#each availableServices as service (service.id)}
              {@const selected =
                bookingForm.serviceSelections[service.id] ?? false}
              {@const quantity =
                bookingForm.serviceQuantities[service.id] ??
                (selected ? "1" : "")}
              <div
                class="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-3 rounded-xl border p-4 transition-colors focus-within:border-ink/40 hover:border-line-strong sm:grid-cols-[auto_minmax(0,1fr)_auto_9rem] sm:items-center {selected
                  ? 'border-ink bg-surface-muted'
                  : 'border-line bg-surface'}"
              >
                <input
                  id={`service-${service.id}-select`}
                  type="checkbox"
                  checked={selected}
                  aria-describedby={service.description
                    ? `services-help service-${service.id}-description`
                    : "services-help"}
                  onchange={(event) => {
                    if (
                      event.currentTarget.checked &&
                      !bookingForm.serviceQuantities[service.id]
                    ) {
                      bookingForm.serviceQuantities = {
                        ...bookingForm.serviceQuantities,
                        [service.id]: "1",
                      };
                    }
                    bookingForm.serviceSelections = {
                      ...bookingForm.serviceSelections,
                      [service.id]: event.currentTarget.checked,
                    };
                    serviceQuantityErrors = {
                      ...serviceQuantityErrors,
                      [service.id]: "",
                    };
                    saveBookingProgress();
                  }}
                  class="mt-1 size-4 rounded border-line text-ink focus:ring-ink sm:mt-0"
                />
                <div class="min-w-0">
                  <label
                    for={`service-${service.id}-select`}
                    class="cursor-pointer text-sm font-semibold text-ink"
                  >
                    {service.name}
                  </label>
                  {#if service.description}
                    <p
                      id={`service-${service.id}-description`}
                      class="mt-1 text-xs leading-5 text-ink-muted"
                    >
                      {service.description}
                    </p>
                  {/if}
                </div>
                <span
                  class="col-start-2 row-start-2 text-sm font-semibold tabular-nums text-ink sm:col-auto sm:row-auto"
                >
                  {formatMoney(service.priceCents)}
                  <span class="font-normal text-ink-muted"> each</span>
                </span>
                <Field
                  label={`Quantity of ${service.name}`}
                  hint="Per booking, 1–100."
                  error={selected ? serviceQuantityErrors[service.id] : null}
                  required={selected}
                  class="col-start-2 row-start-3 min-w-0 sm:col-auto sm:row-auto"
                >
                  {#snippet children({ id, describedBy, invalid })}
                    <Input
                      {id}
                      {describedBy}
                      type="number"
                      min="1"
                      max="100"
                      step="1"
                      value={quantity}
                      data-booking-service-quantity={service.id}
                      error={invalid ? serviceQuantityErrors[service.id] : null}
                      oninput={(event) => {
                        const nextValue = event.currentTarget.value;
                        bookingForm.serviceQuantities = {
                          ...bookingForm.serviceQuantities,
                          [service.id]: nextValue,
                        };
                        if (selected) {
                          serviceQuantityErrors = {
                            ...serviceQuantityErrors,
                            [service.id]: serviceQuantityError(nextValue) ?? "",
                          };
                        }
                        saveBookingProgress();
                      }}
                    />
                  {/snippet}
                </Field>
              </div>
            {/each}
          </div>
        </fieldset>
      {/if}
      {#if Object.values(serviceQuantityErrors).some(Boolean)}
        <p class="text-sm text-error" role="alert">
          Correct the selected service quantities before continuing.
        </p>
      {/if}
      <div
        class="flex items-center justify-between rounded-xl border border-line bg-surface-muted px-4 py-3 text-sm"
        aria-live="polite"
        aria-atomic="true"
      >
        <span class="text-ink-muted">
          {selectedServiceCount} service{selectedServiceCount === 1 ? "" : "s"} selected
        </span>
        <span class="font-semibold tabular-nums text-ink">
          {formatMoney(selectedServicesTotalCents)}
        </span>
      </div>
    </div>
  {:else if bookingStep === 4}
    <div class="space-y-4">
      <div>
        <p class="text-xs text-ink-muted">Step 4: Reservation Details</p>
        <p class="mt-0.5 text-sm text-ink">
          Review the reservation summary and enter booking source or notes.
        </p>
      </div>

      <!-- Booking summary card -->
      <div class="rounded-lg border border-line bg-surface-muted p-4 space-y-3">
        <div
          class="flex items-center justify-between border-b border-line pb-2.5"
        >
          <span class="text-xs text-ink-muted">Guest</span>
          <span class="text-xs font-semibold text-ink">
            {#if bookingForm.guestMode === "existing"}
              {selectedGuestObj?.firstName}
              {selectedGuestObj?.lastName} ({selectedGuestObj?.phone})
            {:else}
              {bookingForm.newGuestFirstName}
              {bookingForm.newGuestLastName} ({bookingForm.newGuestPhone})
            {/if}
          </span>
        </div>

        <div
          class="flex items-center justify-between border-b border-line pb-2.5"
        >
          <span class="text-xs text-ink-muted">Assigned Room</span>
          <span class="text-xs font-semibold text-ink">
            Room {selectedRoomObj?.roomNumber ?? "—"} · {selectedRoomTypeObj?.name ??
              "Standard"}
          </span>
        </div>

        <div
          class="flex items-center justify-between border-b border-line pb-2.5"
        >
          <span class="text-xs text-ink-muted">Stay Dates</span>
          <span class="text-xs font-semibold text-ink">
            {formatDate(bookingForm.checkInDate)} → {formatDate(
              bookingForm.checkOutDate,
            )}
          </span>
        </div>

        <div class="flex items-center justify-between">
          <span class="text-xs text-ink-muted">Party Size</span>
          <span class="text-xs font-semibold text-ink">
            {bookingForm.adults} adult{bookingForm.adults === 1 ? "" : "s"}
            {#if bookingForm.children > 0}
              , {bookingForm.children} child{bookingForm.children === 1
                ? ""
                : "ren"}
            {/if}
          </span>
        </div>
        {#if selectedServicesTotalCents > 0}
          <div
            class="flex items-center justify-between border-t border-line pt-2.5"
          >
            <span class="text-xs text-ink-muted">Services</span>
            <span class="text-xs font-semibold text-ink">
              {formatMoney(selectedServicesTotalCents)}
            </span>
          </div>
        {/if}
        <div
          class="flex items-center justify-between border-t border-line pt-2.5"
        >
          <span class="text-xs text-ink-muted">Booking Total</span>
          <span class="text-xs font-semibold text-ink">
            {formatMoney(bookingGrandTotalCents)}
          </span>
        </div>
      </div>

      <div class="grid gap-3 sm:grid-cols-2">
        <Field label="Reservation Source">
          {#snippet children({ id, describedBy })}
            <Select
              {id}
              {describedBy}
              bind:value={bookingForm.source}
              options={sourceOptions}
              onchange={saveBookingProgress}
            />
          {/snippet}
        </Field>

        <div class="sm:col-span-2">
          <Field label="Special Requests / Staff Notes">
            {#snippet children({ id, describedBy })}
              <Input
                {id}
                {describedBy}
                bind:value={bookingForm.specialRequests}
                placeholder="Late check-in, dietary preferences, extra bedding…"
                oninput={saveBookingProgress}
              />
            {/snippet}
          </Field>
        </div>
      </div>
    </div>
  {:else if bookingStep === 5}
    <div class="space-y-4">
      <div>
        <p class="text-xs text-ink-muted">Step 5: Payment</p>
        <p class="mt-0.5 text-sm text-ink">
          The minimum payment is due before check-in. You can record it now or
          later.
        </p>
      </div>
      <div class="rounded-lg border border-line bg-surface-muted p-4 space-y-2">
        <div class="flex justify-between text-sm">
          <span class="text-ink-muted">Booking total</span>
          <span class="font-semibold text-ink"
            >{formatMoney(bookingGrandTotalCents)}</span
          >
        </div>
        <div class="flex justify-between text-sm">
          <span class="text-ink-muted">Minimum required payment</span>
          <span class="font-semibold text-ink"
            >{formatMoney(requiredDepositCents)}</span
          >
        </div>
      </div>
      <label class="flex items-start gap-2 text-sm text-ink">
        <input
          type="checkbox"
          checked={bookingForm.recordInitialPayment}
          onchange={(event) => {
            bookingForm.recordInitialPayment = event.currentTarget.checked;
            if (
              bookingForm.recordInitialPayment &&
              bookingForm.initialPaymentAmountShillings === 0
            ) {
              bookingForm.initialPaymentAmountShillings =
                centsToShillings(requiredDepositCents);
            }
            bookingErrors = {};
            saveBookingProgress();
          }}
          class="mt-0.5 size-4 rounded border-line text-ink focus:ring-ink"
        />
        <span>Record a payment now</span>
      </label>
      {#if bookingForm.recordInitialPayment}
        <div class="grid gap-3 sm:grid-cols-2">
          <Field
            label="Amount received (KES)"
            error={bookingErrors.initialPaymentAmountShillings}
            required
          >
            {#snippet children({ id, describedBy, invalid })}
              <Input
                {id}
                {describedBy}
                type="number"
                min={centsToShillings(requiredDepositCents)}
                max={centsToShillings(bookingGrandTotalCents)}
                step="0.01"
                bind:value={bookingForm.initialPaymentAmountShillings}
                error={invalid
                  ? bookingErrors.initialPaymentAmountShillings
                  : null}
                oninput={saveBookingProgress}
              />
            {/snippet}
          </Field>
          <Field label="Payment Method" required>
            {#snippet children({ id, describedBy })}
              <Select
                {id}
                {describedBy}
                bind:value={bookingForm.paymentMethod}
                options={[
                  { value: "mpesa", label: "M-PESA" },
                  { value: "cash", label: "Cash" },
                  { value: "card", label: "Credit / Debit Card" },
                  { value: "bank_transfer", label: "Bank Transfer" },
                  { value: "airtel_money", label: "Airtel Money" },
                  { value: "other", label: "Other" },
                ]}
              />
            {/snippet}
          </Field>
          <div class="sm:col-span-2">
            <Field label="Transaction / Receipt Reference">
              {#snippet children({ id, describedBy })}
                <Input
                  {id}
                  {describedBy}
                  bind:value={bookingForm.transactionReferenceCode}
                  placeholder="Optional reference"
                  oninput={saveBookingProgress}
                />
              {/snippet}
            </Field>
          </div>
        </div>
      {/if}
    </div>
  {/if}

  {#snippet footer()}
    <div class="flex items-center justify-between">
      {#if bookingStep > 1}
        <Button
          variant="secondary"
          onclick={prevBookingStep}
          disabled={bookingBusy}
        >
          Back
        </Button>
      {:else}
        <div></div>
      {/if}

      <div class="flex gap-2">
        <Button
          variant="secondary"
          onclick={() => (addingBooking = false)}
          disabled={bookingBusy}
        >
          Cancel
        </Button>
        {#if bookingStep < 5}
          <Button onclick={nextBookingStep}>Next Step</Button>
        {:else}
          <Button
            onclick={submitCreateBooking}
            loading={bookingBusy}
            disabled={bookingBusy}
          >
            Confirm Reservation
          </Button>
        {/if}
      </div>
    </div>
  {/snippet}
</Modal>

{#if receiptBookingId !== null}
  <BookingReceipt
    bookingId={receiptBookingId}
    onclose={() => (receiptBookingId = null)}
  />
{/if}

<!-- Edit Booking Modal -->
<Modal
  title="Edit Booking"
  open={editingBooking !== null}
  onclose={closeEditBooking}
  totalSteps={2}
  currentStep={editStep}
  width="max-w-xl"
>
  {#if editingBooking}
    <div class="space-y-3">
      <div class="rounded-lg bg-surface-muted p-3 text-xs border border-line">
        <div class="flex justify-between py-1">
          <span class="text-ink-muted">Booking Reference:</span>
          <span class="font-mono font-medium text-ink"
            >{editingBooking.reference}</span
          >
        </div>
        <div class="flex justify-between py-1">
          <span class="text-ink-muted">Guest:</span>
          <span class="font-medium text-ink">{editingBooking.guestName}</span>
        </div>
        <div class="flex justify-between py-1">
          <span class="text-ink-muted">Dates:</span>
          <span class="font-medium text-ink">
            {formatDate(editingBooking.checkInDate)} → {formatDate(
              editingBooking.checkOutDate,
            )}
          </span>
        </div>
      </div>

      {#if editStep === 1}
        <div class="space-y-3">
          <div>
            <p class="text-xs text-ink-muted">Step 1: Guest & requests</p>
            <p class="mt-0.5 text-xs text-ink-muted">
              Room and stay dates cannot be changed after booking; cancel and
              rebook to change them.
            </p>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <Field label="Adults" required>
              {#snippet children({ id, describedBy })}
                <Input
                  {id}
                  {describedBy}
                  type="number"
                  min="1"
                  max="20"
                  required
                  bind:value={editForm.adults}
                />
              {/snippet}
            </Field>

            <Field label="Children">
              {#snippet children({ id, describedBy })}
                <Input
                  {id}
                  {describedBy}
                  type="number"
                  min="0"
                  max="20"
                  bind:value={editForm.children}
                />
              {/snippet}
            </Field>
          </div>

          <Field label="Special Requests">
            {#snippet children({ id, describedBy })}
              <Input
                {id}
                {describedBy}
                bind:value={editForm.specialRequests}
                placeholder="Notes…"
              />
            {/snippet}
          </Field>
        </div>
      {:else}
        <div class="space-y-3">
          <p class="text-xs text-ink-muted">
            Step 2: Reservation & payment terms
          </p>
          <Field label="Reservation Source">
            {#snippet children({ id, describedBy })}
              <Select
                {id}
                {describedBy}
                bind:value={editForm.source}
                options={sourceOptions}
              />
            {/snippet}
          </Field>

          <Field label="Minimum Payment Required (KES)">
            {#snippet children({ id, describedBy })}
              <Input
                {id}
                {describedBy}
                type="number"
                min="0"
                step="0.01"
                max="1000000"
                bind:value={editForm.depositRequiredShillings}
              />
            {/snippet}
          </Field>
          <p class="text-xs text-ink-muted">
            This minimum must be paid before the guest can check in.
          </p>
        </div>
      {/if}
    </div>
  {/if}

  {#snippet footer()}
    <div class="flex items-center justify-between gap-2">
      {#if editStep === 2}
        <Button
          variant="secondary"
          onclick={() => (editStep = 1)}
          disabled={editBusy}
        >
          Back
        </Button>
      {:else}
        <div></div>
      {/if}
      <div class="flex gap-2">
        <Button
          variant="secondary"
          onclick={closeEditBooking}
          disabled={editBusy}
        >
          Cancel
        </Button>
        {#if editStep === 1}
          <Button onclick={() => (editStep = 2)} disabled={editBusy}>
            Next Step
          </Button>
        {:else}
          <Button
            onclick={submitEditBooking}
            loading={editBusy}
            disabled={editBusy}
          >
            Save Changes
          </Button>
        {/if}
      </div>
    </div>
  {/snippet}
</Modal>

<!-- Booking Services Modal -->
<Modal
  title="Manage Booking Services"
  open={managingServices !== null}
  onclose={closeManageServices}
  width="max-w-2xl"
>
  {#if managingServices}
    <div class="space-y-4">
      <div class="rounded-lg bg-surface-muted p-3 text-xs border border-line">
        <p class="font-medium text-ink">
          {managingServices.reference} · {managingServices.guestName}
        </p>
        {#if serviceManagerBalance}
          <div class="mt-2 grid grid-cols-3 gap-2">
            <div>
              <span class="block text-ink-muted">Total charges</span>
              <span class="font-medium text-ink">
                {formatMoney(serviceManagerBalance.totalChargesCents)}
              </span>
            </div>
            <div>
              <span class="block text-ink-muted">Net paid</span>
              <span class="font-medium text-ink">
                {formatMoney(serviceManagerBalance.netPaidCents)}
              </span>
            </div>
            <div>
              <span class="block text-ink-muted">Balance</span>
              <span class="font-medium text-ink">
                {formatMoney(serviceManagerBalance.balanceCents)}
              </span>
            </div>
          </div>
        {/if}
      </div>

      {#if serviceManagerLoading}
        <p class="py-6 text-center text-sm text-ink-muted">
          Loading booking services…
        </p>
      {:else}
        <section class="space-y-3">
          <h3 class="text-sm font-semibold text-ink">Current services</h3>
          {#if managedServiceLines.length === 0}
            <p class="rounded-lg border border-line p-3 text-sm text-ink-muted">
              No services have been added to this booking.
            </p>
          {:else}
            <div class="divide-y divide-line rounded-lg border border-line">
              {#each managedServiceLines as line (line.id)}
                <div
                  class="space-y-2 p-3 sm:flex sm:items-center sm:justify-between sm:gap-4 sm:space-y-0"
                >
                  <div class="min-w-0 flex-1">
                    <p class="truncate text-sm font-medium text-ink">
                      {line.name}
                    </p>
                    <p class="mt-0.5 text-xs text-ink-muted">
                      {formatMoney(line.unitPriceCents)} each · Subtotal
                      {formatMoney(line.subtotalCents)}
                    </p>
                    {#if line.paidCents > 0}
                      <p class="mt-1 text-xs text-error">
                        {formatMoney(line.paidCents)} paid. Issue a refund before
                        changing or removing this service.
                      </p>
                    {/if}
                  </div>
                  <div class="flex items-end gap-2">
                    <Field label="Quantity">
                      {#snippet children({ id, describedBy })}
                        <Input
                          {id}
                          {describedBy}
                          type="number"
                          min="1"
                          max="100"
                          bind:value={serviceEditQuantities[line.id]}
                          disabled={line.paidCents > 0 || serviceManagerBusy}
                        />
                      {/snippet}
                    </Field>
                    <Button
                      size="sm"
                      variant="secondary"
                      onclick={() => updateBookingService(line)}
                      disabled={line.paidCents > 0 ||
                        serviceManagerBusy ||
                        Number(serviceEditQuantities[line.id]) ===
                          line.quantity}
                    >
                      Save
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onclick={() => removeBookingService(line)}
                      disabled={line.paidCents > 0 || serviceManagerBusy}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              {/each}
            </div>
          {/if}
        </section>

        <section class="space-y-3 border-t border-line pt-4">
          <h3 class="text-sm font-semibold text-ink">Add a service</h3>
          {#if availableServices.length === 0}
            <p class="text-sm text-ink-muted">
              No active services are available. Add one in the service catalog
              first.
            </p>
          {:else}
            <div class="grid gap-3 sm:grid-cols-[1fr_8rem_auto] sm:items-end">
              <Field label="Service">
                {#snippet children({ id, describedBy })}
                  <Select
                    {id}
                    {describedBy}
                    bind:value={newServiceId}
                    options={availableServices.map((service) => ({
                      value: String(service.id),
                      label: `${service.name} · ${formatMoney(service.priceCents)}`,
                    }))}
                  />
                {/snippet}
              </Field>
              <Field label="Quantity">
                {#snippet children({ id, describedBy })}
                  <Input
                    {id}
                    {describedBy}
                    type="number"
                    min="1"
                    max="100"
                    bind:value={newServiceQuantity}
                    disabled={serviceManagerBusy}
                  />
                {/snippet}
              </Field>
              <Button
                onclick={addBookingService}
                loading={serviceManagerBusy}
                disabled={serviceManagerBusy}
              >
                <Plus class="size-4" />
                Add service
              </Button>
            </div>
          {/if}
          <p class="text-xs text-ink-muted">
            Paid amounts are applied to room charges first, then services in the
            order they were added. Paid service lines require a refund before
            they can be changed or removed.
          </p>
        </section>
      {/if}
    </div>
  {/if}

  {#snippet footer()}
    <div class="flex justify-end">
      <Button
        variant="secondary"
        onclick={closeManageServices}
        disabled={serviceManagerBusy}
      >
        Done
      </Button>
    </div>
  {/snippet}
</Modal>

<!-- Record Payment Modal -->
<Modal
  title="Record Payment"
  open={payingBooking !== null}
  onclose={closeRecordPayment}
  width="max-w-md"
>
  {#if payingBooking}
    <div class="space-y-3">
      <div class="rounded-lg bg-surface-muted p-3 text-xs border border-line">
        <p class="font-medium text-ink">
          {payingBooking.reference} · {payingBooking.guestName}
        </p>
        <p class="text-ink-muted mt-0.5">
          Total reservation cost: {formatMoney(payingBooking.totalCostCents)}
        </p>
        <p class="text-ink-muted mt-0.5">
          Remaining balance: {formatMoney(payingBooking.balanceCents)}
        </p>
      </div>

      <Field label="Payment Type" required>
        {#snippet children({ id, describedBy })}
          <Select
            {id}
            {describedBy}
            bind:value={paymentForm.type}
            options={[
              { value: "payment", label: "Payment (Room / Services)" },
              { value: "deposit", label: "Initial Deposit" },
            ]}
          />
        {/snippet}
      </Field>

      <Field label="Amount (KES)" required>
        {#snippet children({ id, describedBy })}
          <Input
            {id}
            {describedBy}
            type="number"
            min="0.01"
            max={centsToShillings(payingBooking?.balanceCents ?? 0)}
            step="0.01"
            required
            bind:value={paymentForm.amountShillings}
          />
        {/snippet}
      </Field>

      <Field label="Payment Method" required>
        {#snippet children({ id, describedBy })}
          <Select
            {id}
            {describedBy}
            bind:value={paymentForm.paymentMethod}
            options={[
              { value: "mpesa", label: "M-PESA" },
              { value: "cash", label: "Cash" },
              { value: "card", label: "Credit / Debit Card" },
              { value: "bank_transfer", label: "Bank Transfer" },
              { value: "airtel_money", label: "Airtel Money" },
              { value: "other", label: "Other" },
            ]}
          />
        {/snippet}
      </Field>

      <Field
        label="Transaction / Receipt Reference"
        hint="e.g. M-PESA Confirmation Code"
      >
        {#snippet children({ id, describedBy })}
          <Input
            {id}
            {describedBy}
            bind:value={paymentForm.transactionReferenceCode}
            placeholder="QJH58X912K"
          />
        {/snippet}
      </Field>
    </div>
  {/if}

  {#snippet footer()}
    <div class="flex justify-end gap-2">
      <Button
        variant="secondary"
        onclick={closeRecordPayment}
        disabled={paymentBusy}
      >
        Cancel
      </Button>
      <Button
        onclick={submitRecordPayment}
        loading={paymentBusy}
        disabled={paymentBusy}
      >
        Record Payment
      </Button>
    </div>
  {/snippet}
</Modal>
