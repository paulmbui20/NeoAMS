<script lang="ts">
  import { onMount } from "svelte";
  import { Download } from "lucide-svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import Modal from "$lib/components/ui/Modal.svelte";
  import {
    clearInstallPrompt,
    getInstallPrompt,
    setInstallPrompt,
  } from "./pwa-install.svelte";

  type InstallPromptEvent = Event & {
    prompt: () => Promise<void>;
    userChoice: Promise<{
      outcome: "accepted" | "dismissed";
      platform: string;
    }>;
  };

  function isInstallPromptEvent(event: Event): event is InstallPromptEvent {
    return (
      typeof Reflect.get(event, "prompt") === "function" &&
      "userChoice" in event
    );
  }

  let instructionsOpen = $state(false);
  let installed = $state(false);
  let promptFailed = $state(false);

  function handleBeforeInstallPrompt(event: Event) {
    if (!isInstallPromptEvent(event)) return;
    event.preventDefault();
    setInstallPrompt(event);
  }

  function handleAppInstalled() {
    installed = true;
    clearInstallPrompt();
  }

  async function installApp() {
    const prompt = getInstallPrompt();
    if (!prompt) {
      instructionsOpen = true;
      return;
    }

    clearInstallPrompt();
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice.outcome === "accepted") installed = true;
      else instructionsOpen = true;
    } catch {
      promptFailed = true;
      instructionsOpen = true;
    }
  }

  onMount(() => {
    const standalone = window.matchMedia("(display-mode: standalone)");
    const updateInstalledState = () => {
      installed =
        standalone.matches || Reflect.get(navigator, "standalone") === true;
    };

    updateInstalledState();
    standalone.addEventListener("change", updateInstalledState);
    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);

    return () => {
      standalone.removeEventListener("change", updateInstalledState);
      window.removeEventListener(
        "beforeinstallprompt",
        handleBeforeInstallPrompt,
      );
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  });
</script>

{#if !installed}
  <Button
    variant="ghost"
    size="sm"
    aria-label="Install app"
    onclick={() => void installApp()}
  >
    <Download class="size-4" aria-hidden="true" />
    <span class="hidden sm:inline">Install app</span>
  </Button>
{/if}

<Modal
  title="Install NeoAMS"
  open={instructionsOpen}
  onclose={() => (instructionsOpen = false)}
>
  <p class="mb-4 text-sm text-ink-muted">
    Installing adds NeoAMS to your apps or home screen and opens it in its own
    window. Browser installation menus vary by device.
  </p>
  {#if promptFailed}
    <p role="alert" class="mb-4 text-sm text-error">
      The browser could not open its install prompt. Use the instructions below
      to install from the browser menu.
    </p>
  {/if}
  <ul class="space-y-3 text-sm text-ink">
    <li>
      <strong>Chrome or Edge on desktop:</strong> use the install icon in the address
      bar, or choose the browser’s install-app option from its menu.
    </li>
    <li>
      <strong>Chrome or Edge on Android:</strong> open the browser menu and choose
      “Install app” or “Add to Home screen.”
    </li>
    <li>
      <strong>On iPhone or iPad:</strong> in Safari, Chrome, or Edge, tap Share, then
      “Add to Home Screen.”
    </li>
    <li>
      <strong>Safari on macOS Sonoma or newer:</strong> choose “Add to Dock” from
      the File menu.
    </li>
    <li>
      <strong>Firefox on Android:</strong> open the menu and choose “Install” or “Add
      to Home screen.”
    </li>
    <li>
      <strong>Firefox on desktop:</strong> Firefox does not currently offer native
      standalone PWA installation.
    </li>
  </ul>
  <p class="mt-4 rounded-md bg-surface-muted p-3 text-sm text-ink-muted">
    If you are offline, NeoAMS shows an offline page. Sign-in and all dashboard
    operations require a network connection. Private API data is not cached.
  </p>
</Modal>
