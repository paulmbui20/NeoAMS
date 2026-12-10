<!--
  src/routes/+layout.svelte
  The frame around every page: the navigation, the header and the
  notices.

  The sign-in and the first-run installation have no frame, so they ask
  for one by being outside the group.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import "../app.css";
  import { session, setupStatus } from "$lib/api/session.svelte";
  import { workspace } from "$lib/api/workspace.svelte";
  import Logo from "$lib/components/shell/Logo.svelte";
  import PropertyPicker from "$lib/components/shell/PropertyPicker.svelte";
  import PwaInstall from "$lib/components/shell/PwaInstall.svelte";
  import Sidebar from "$lib/components/shell/Sidebar.svelte";
  import Toaster from "$lib/components/ui/Toaster.svelte";
  import { ChevronDown, Menu, Moon, Sun } from "lucide-svelte";

  let { children } = $props();

  // The pages that stand on their own: no navigation, no frame.
  const bare = $derived(
    page.url.pathname === "/login" ||
      page.url.pathname === "/forgot-password" ||
      page.url.pathname === "/reset-password" ||
      page.url.pathname === "/setup" ||
      page.url.pathname === "/change-password",
  );

  let mobileOpen = $state(false);
  let accountMenuOpen = $state(false);
  let emailNoticeDismissed = $state(false);
  let isOnline = $state(true);
  // Read initial dark state from the class the inline script already applied.
  let isDark = $state(
    typeof document !== "undefined"
      ? document.documentElement.classList.contains("dark")
      : false,
  );

  onMount(() => {
    const updateOnlineState = () => {
      isOnline = navigator.onLine;
    };
    updateOnlineState();
    window.addEventListener("online", updateOnlineState);
    window.addEventListener("offline", updateOnlineState);

    return () => {
      window.removeEventListener("online", updateOnlineState);
      window.removeEventListener("offline", updateOnlineState);
    };
  });

  onMount(async () => {
    await session.load();
    const currentUser = session.user;
    if (currentUser) {
      emailNoticeDismissed =
        localStorage.getItem(
          `neoams-email-verification-dismissed:${currentUser.id}:${currentUser.email}`,
        ) === "true";
    }
    // Re-read in case the reactive assignment above ran during SSR.
    isDark = document.documentElement.classList.contains("dark");
  });

  /**
   * Where the person may be, given the session.
   *
   * This is an effect rather than a one-off, because the session changes
   * while the frame is standing: somebody signs in, signs out, or is told
   * to change their password.
   */
  $effect(() => {
    if (session.loading) return;
    const path = page.url.pathname;

    if (!session.isSignedIn) {
      // The two entry pages are the only places a signed-out person may be.
      if (
        ["/login", "/forgot-password", "/reset-password", "/setup"].includes(
          path,
        )
      )
        return;
      // A system that has never been installed asks for its first
      // administrator before anything else.
      void setupStatus()
        .then((status) => {
          goto(status.needsSetup ? "/setup" : "/login", { replaceState: true });
        })
        .catch(() => goto("/login", { replaceState: true }));
      return;
    }

    // A person who has to change their password goes there first, and
    // cannot go anywhere else until they have.
    if (session.mustChangePassword && path !== "/change-password") {
      void goto("/change-password");
    }
  });

  /** The list of properties depends on the session, so it is read after. */
  $effect(() => {
    if (!session.current) return;
    void workspace.load();
  });

  function toggleDarkModeNative() {
    const html = document.documentElement;
    const dark = html.classList.toggle("dark");
    localStorage.setItem("neoams-dark-mode", dark ? "true" : "false");
    isDark = dark;
  }

  function dismissEmailNotice() {
    const currentUser = session.user;
    if (currentUser) {
      localStorage.setItem(
        `neoams-email-verification-dismissed:${currentUser.id}:${currentUser.email}`,
        "true",
      );
    }
    emailNoticeDismissed = true;
  }
</script>

<svelte:head>
  <title>NeoAMS — Staff Dashboard</title>
  <meta
    name="description"
    content="Accommodation management for guesthouses, bed and breakfasts and boutique hotels."
  />
</svelte:head>

{#if bare}
  {@render children()}
  <div class="fixed right-3 top-3 z-40">
    <PwaInstall />
  </div>
{:else}
  <div class="flex min-h-dvh">
    <!-- The navigation. -->
    <aside
      class="fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-line bg-surface transition-transform duration-200 lg:static lg:translate-x-0 {mobileOpen
        ? 'translate-x-0'
        : '-translate-x-full'}"
    >
      <div
        class="flex h-14 items-center justify-between border-b border-line px-4"
      >
        <Logo />
        <button
          id="dark-mode-toggle"
          class="p-2 rounded-md hover:bg-surface-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-ink cursor-pointer"
          onclick={() => {
            toggleDarkModeNative();
            isDark = document.documentElement.classList.contains("dark");
          }}
          title={isDark ? "Switch to light mode" : "Switch to dark mode"}
        >
          <span class="sr-only">Toggle dark mode</span>
          {#if isDark}
            <Moon class="size-4" />
          {:else}
            <Sun class="size-4" />
          {/if}
        </button>
      </div>

      <div class="flex-1 overflow-y-auto px-3 py-4">
        <Sidebar onNavigate={() => (mobileOpen = false)} />
      </div>
    </aside>

    {#if mobileOpen}
      <button
        type="button"
        class="fixed inset-0 z-30 bg-ink-950/30 lg:hidden"
        onclick={() => (mobileOpen = false)}
        aria-label="Close the navigation"
      ></button>
    {/if}

    <!-- The content. -->
    <div class="flex min-w-0 flex-1 flex-col">
      <header
        class="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line bg-surface/90 px-3 backdrop-blur sm:gap-3 sm:px-6"
      >
        <button
          type="button"
          class="-ml-1 rounded-md p-1.5 text-ink-600 hover:bg-ink-100 hover:text-ink cursor-pointer lg:hidden"
          onclick={() => (mobileOpen = true)}
          aria-label="Open the navigation"
        >
          <Menu class="size-5" />
        </button>

        <PropertyPicker
          properties={workspace.properties.map((p) => ({
            id: p.id,
            name: p.name,
            slug: p.slug,
            role: p.role ?? "staff",
          }))}
          current={workspace.currentId}
          isAdmin={session.isAdmin}
          onchange={(id) => workspace.select(id)}
        />

        <div class="flex-1"></div>
        <PwaInstall />

        <button
          type="button"
          class="p-2 rounded-md hover:bg-surface-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-ink cursor-pointer lg:hidden"
          onclick={() => {
            toggleDarkModeNative();
            isDark = document.documentElement.classList.contains("dark");
          }}
          title={isDark ? "Switch to light mode" : "Switch to dark mode"}
        >
          <span class="sr-only">Toggle dark mode</span>
          {#if isDark}
            <Moon class="size-4" />
          {:else}
            <Sun class="size-4" />
          {/if}
        </button>

        {#if session.user}
          <div class="relative">
            <button
              type="button"
              class="flex max-w-52 items-center gap-2 rounded-md p-1.5 text-left hover:bg-ink-100"
              aria-haspopup="menu"
              aria-expanded={accountMenuOpen}
              onclick={() => (accountMenuOpen = !accountMenuOpen)}
            >
              <span
                class="flex size-8 shrink-0 items-center justify-center rounded-full bg-ink-900 text-xs font-semibold text-ink-50"
                aria-hidden="true"
              >
                {session.user.name.slice(0, 2).toUpperCase()}
              </span>
              <span class="hidden min-w-0 sm:block">
                <span class="block truncate text-sm font-medium text-ink"
                  >{session.user.name}</span
                >
                <span class="block truncate text-xs text-ink-muted"
                  >{session.user.email}</span
                >
              </span>
              <ChevronDown
                class="size-4 shrink-0 text-ink-muted"
                aria-hidden="true"
              />
            </button>
            {#if accountMenuOpen}
              <div
                class="absolute right-0 top-full z-50 mt-2 w-56 rounded-lg border border-line bg-surface p-1.5 shadow-lg"
                role="menu"
                aria-label="Account"
              >
                <a
                  href="/profile"
                  role="menuitem"
                  onclick={() => (accountMenuOpen = false)}
                  class="block rounded-md px-3 py-2 text-sm hover:bg-ink-100"
                  >Profile</a
                >
                <a
                  href="/security"
                  role="menuitem"
                  onclick={() => (accountMenuOpen = false)}
                  class="block rounded-md px-3 py-2 text-sm hover:bg-ink-100"
                  >Account security</a
                >
                <a
                  href="/change-password"
                  role="menuitem"
                  onclick={() => (accountMenuOpen = false)}
                  class="block rounded-md px-3 py-2 text-sm hover:bg-ink-100"
                  >Change password</a
                >
                {#if !session.user.emailVerified}
                  <a
                    href="/verify-email"
                    role="menuitem"
                    onclick={() => (accountMenuOpen = false)}
                    class="block rounded-md px-3 py-2 text-sm hover:bg-ink-100"
                    >Verify email</a
                  >
                {/if}
                <div class="my-1 border-t border-line"></div>
                <button
                  type="button"
                  role="menuitem"
                  class="block w-full rounded-md px-3 py-2 text-left text-sm text-danger hover:bg-danger-soft"
                  onclick={() => {
                    accountMenuOpen = false;
                    void session.signOut();
                  }}>Sign out</button
                >
              </div>
            {/if}
          </div>
        {/if}
      </header>

      {#if !isOnline}
        <div
          role="status"
          class="border-b border-warning-line bg-warning-soft px-4 py-2 text-sm text-warning sm:px-6"
        >
          You’re offline. Dashboard data and actions need a network connection;
          private API data is not stored for offline use.
        </div>
      {/if}

      {#if session.user && !session.user.emailVerified && !emailNoticeDismissed}
        <div
          class="flex items-center gap-3 border-b border-warning-line bg-warning-soft px-4 py-2 text-sm text-warning sm:px-6"
        >
          <span class="flex-1"
            >Your email address is not verified. Verify it to help secure your
            account.</span
          >
          <a class="shrink-0 font-medium underline" href="/verify-email"
            >Verify email</a
          >
          <button
            type="button"
            class="shrink-0 rounded px-1 text-lg leading-none hover:bg-warning-line"
            aria-label="Dismiss email verification notice"
            onclick={dismissEmailNotice}>×</button
          >
        </div>
      {/if}

      <main class="flex-1 px-4 py-6 sm:px-6 sm:py-8">
        {@render children()}
      </main>
    </div>
  </div>
{/if}

<Toaster />
