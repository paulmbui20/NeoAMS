export type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{
    outcome: "accepted" | "dismissed";
    platform: string;
  }>;
};

let deferredPrompt: InstallPromptEvent | null = null;

export function getInstallPrompt(): InstallPromptEvent | null {
  return deferredPrompt;
}

export function setInstallPrompt(event: InstallPromptEvent): void {
  deferredPrompt = event;
}

export function clearInstallPrompt(): void {
  deferredPrompt = null;
}
