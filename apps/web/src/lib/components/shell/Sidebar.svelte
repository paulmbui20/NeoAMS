<!--
  src/lib/components/shell/Sidebar.svelte
  The navigation. It lists what the person may actually do, so there
  are no dead ends, with collapsible dropdown groups for multi-page sections.
-->
<script lang="ts">
  import { page } from "$app/state";
  import { rolePermissions, type Permission } from "@neoams/shared";
  import { session } from "$lib/api/session.svelte";
  import { workspace } from "$lib/api/workspace.svelte";
  import {
    Home,
    CalendarDays,
    Users,
    BedDouble,
    DollarSign,
    Package,
    BadgeCheck,
    Settings,
    ScrollText,
    ScanLine,
    ChevronDown,
    MapPin,
    ShieldCheck,
    CircleUserRound,
  } from "lucide-svelte";

  type Props = {
    onNavigate?: () => void;
  };

  let { onNavigate }: Props = $props();

  type SubItem = {
    href: string;
    label: string;
    requires?: Permission;
    adminOnly?: boolean;
    ownerOnly?: boolean;
    exact?: boolean;
  };

  type NavItem = {
    label: string;
    icon: typeof Home;
    href?: string;
    exact?: boolean;
    requires?: Permission;
    adminOnly?: boolean;
    ownerOnly?: boolean;
    children?: SubItem[];
  };

  const items: NavItem[] = [
    { href: "/profile", label: "Your profile", icon: CircleUserRound },
    { href: "/security", label: "Account security", icon: ShieldCheck },
    {
      href: "/",
      label: "Today",
      icon: Home,
      requires: "booking:read",
      exact: true,
    },
    {
      href: "/bookings",
      label: "Bookings",
      icon: CalendarDays,
      requires: "booking:read",
    },
    {
      href: "/receipts/verify",
      label: "Verify receipt",
      icon: ScanLine,
      requires: "booking:read",
    },
    { href: "/guests", label: "Guests", icon: Users, requires: "guest:read" },
    {
      label: "Rooms",
      icon: BedDouble,
      requires: "booking:read",
      children: [
        { href: "/rooms", label: "Rooms", exact: true },
        { href: "/rooms/types", label: "Room Types" },
      ],
    },
    {
      label: "Catalog",
      icon: Package,
      requires: "catalog:manage",
      children: [
        { href: "/catalog/services", label: "Services" },
        { href: "/catalog/amenities", label: "Amenities", ownerOnly: true },
        { href: "/catalog/images", label: "Images" },
      ],
    },
    {
      label: "Finance",
      icon: DollarSign,
      requires: "report:read",
      children: [
        { href: "/finance", label: "Overview & Payments", exact: true },
        { href: "/finance/expenses", label: "Expenses" },
        { href: "/finance/categories", label: "Expense Categories" },
        {
          href: "/finance/payment-methods",
          label: "Payment Methods",
          ownerOnly: true,
        },
      ],
    },
    {
      href: "/logs",
      label: "Audit Logs",
      icon: ScrollText,
      requires: "booking:read",
    },
    {
      href: "/staff",
      label: "Staff",
      icon: BadgeCheck,
      requires: "staff:manage",
    },
    {
      label: "Location",
      icon: MapPin,
      adminOnly: true,
      children: [
        { href: "/admin/locations/counties", label: "Counties" },
        { href: "/admin/locations/towns", label: "Towns" },
      ],
    },
    {
      label: "Administration",
      icon: Settings,
      adminOnly: true,
      children: [
        { href: "/admin/properties", label: "Properties" },
        { href: "/admin/legacy-desk-guests", label: "Legacy desk guests" },
      ],
    },
  ];

  function canAccess(item: {
    requires?: Permission;
    adminOnly?: boolean;
    ownerOnly?: boolean;
  }): boolean {
    if (item.adminOnly) return session.isAdmin;
    if (item.ownerOnly) {
      if (session.isAdmin) return true;
      const role = workspace.current?.role;
      return !role || role === "owner";
    }
    if (!item.requires || session.isAdmin) return true;
    const role = workspace.current?.role;
    if (!role) return true;
    const allowed = rolePermissions[role as keyof typeof rolePermissions];
    return allowed ? allowed.has(item.requires) : true;
  }

  function isActive(href: string, exact = false): boolean {
    if (exact || href === "/") {
      return page.url.pathname === href;
    }
    return (
      page.url.pathname === href || page.url.pathname.startsWith(href + "/")
    );
  }

  /**
   * What the person may actually do.
   *
   * The role at the property being worked in decides, and the global
   * administrator may do everything. Until a property is chosen the links
   * are left alone: the page itself explains what is needed.
   */
  const visible = $derived(
    items
      .filter((item) => canAccess(item))
      .map((item) =>
        item.children
          ? {
              ...item,
              children: item.children.filter((child) => canAccess(child)),
            }
          : item,
      )
      .filter((item) => !item.children || item.children.length > 0),
  );

  let openGroups = $state<Record<string, boolean>>({});

  function hasActiveChild(item: NavItem): boolean {
    return (
      item.children?.some((child) => isActive(child.href, child.exact)) ?? false
    );
  }

  $effect(() => {
    // Only keep the group containing the current route open on navigation.
    const _path = page.url.pathname;
    const next: Record<string, boolean> = {};
    for (const item of visible) {
      if (item.children) {
        next[item.label] = hasActiveChild(item);
      }
    }
    openGroups = next;
  });

  function isExpanded(item: NavItem): boolean {
    return openGroups[item.label] ?? hasActiveChild(item);
  }

  function toggleGroup(label: string, currentExpanded: boolean) {
    openGroups[label] = !currentExpanded;
  }
</script>

<nav class="flex flex-col gap-0.5" aria-label="Main">
  {#each visible as item (item.label)}
    {#if item.children}
      {@const expanded = isExpanded(item)}
      {@const activeGroup = hasActiveChild(item)}
      <div>
        <button
          type="button"
          onclick={() => toggleGroup(item.label, expanded)}
          aria-expanded={expanded}
          class="flex w-full items-center justify-between rounded-md px-2.5 py-2 text-sm transition-colors duration-100 cursor-pointer {activeGroup
            ? 'font-medium text-ink'
            : 'text-ink-600 hover:bg-ink-100 hover:text-ink'}"
        >
          <span class="flex items-center gap-2.5">
            <span
              class="flex size-5 shrink-0 items-center justify-center"
              aria-hidden="true"
            >
              <item.icon class="size-4" />
            </span>
            {item.label}
          </span>
          <ChevronDown
            class="size-4 shrink-0 text-ink-muted transition-transform duration-150 {expanded
              ? 'rotate-0'
              : '-rotate-90'}"
            aria-hidden="true"
          />
        </button>

        {#if expanded}
          <div
            class="ml-4 mt-0.5 flex flex-col gap-0.5 border-l border-line pl-2.5"
          >
            {#each item.children as child (child.href)}
              <a
                href={child.href}
                onclick={onNavigate}
                aria-current={isActive(child.href, child.exact)
                  ? "page"
                  : undefined}
                class="flex items-center rounded-md px-2.5 py-1.5 text-sm transition-colors duration-100 {isActive(
                  child.href,
                  child.exact,
                )
                  ? 'bg-ink-900 font-medium text-ink-50'
                  : 'text-ink-600 hover:bg-ink-100 hover:text-ink'}"
              >
                {child.label}
              </a>
            {/each}
          </div>
        {/if}
      </div>
    {:else if item.href}
      <a
        href={item.href}
        onclick={onNavigate}
        aria-current={isActive(item.href, item.exact) ? "page" : undefined}
        class="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors duration-100 {isActive(
          item.href,
          item.exact,
        )
          ? 'bg-ink-900 font-medium text-ink-50'
          : 'text-ink-600 hover:bg-ink-100 hover:text-ink'}"
      >
        <span
          class="flex size-5 shrink-0 items-center justify-center"
          aria-hidden="true"
        >
          <item.icon class="size-4" />
        </span>
        {item.label}
      </a>
    {/if}
  {/each}
</nav>
