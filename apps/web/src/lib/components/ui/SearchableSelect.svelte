<!--
  src/lib/components/ui/SearchableSelect.svelte
  Accessible Select2-like searchable combobox following the WAI-ARIA APG
  Combobox + Listbox pattern with full keyboard navigation, screen-reader
  announcements, and WCAG 2.1 AA contrast & focus indicators.
-->
<script lang="ts">
  import { tick } from "svelte";
  import { Check, ChevronDown, Search, X } from "lucide-svelte";

  export type SelectOption = {
    value: string;
    label: string;
    disabled?: boolean;
  };

  type Props = {
    value?: string;
    options: SelectOption[];
    placeholder?: string;
    searchPlaceholder?: string;
    emptyMessage?: string;
    error?: string | null;
    disabled?: boolean;
    required?: boolean;
    clearable?: boolean;
    name?: string;
    id?: string;
    describedBy?: string;
    class?: string;
    size?: "sm" | "md";
    onchange?: (value: string) => void;
  };

  let {
    value = $bindable(""),
    options,
    placeholder = "Select an option…",
    searchPlaceholder = "Type to search…",
    emptyMessage = "No matching options",
    error = null,
    disabled = false,
    required = false,
    clearable = false,
    name,
    id,
    describedBy,
    class: className = "",
    size = "md",
    onchange,
  }: Props = $props();

  const uid = $props.id();
  const listboxId = `${uid}-listbox`;

  let containerEl: HTMLDivElement | undefined = $state();
  let triggerEl: HTMLButtonElement | undefined = $state();
  let searchEl: HTMLInputElement | undefined = $state();
  let listboxEl: HTMLUListElement | undefined = $state();

  let open = $state(false);
  let search = $state("");
  let activeIndex = $state(-1);
  let popupStyle = $state("");

  function updatePopupPosition() {
    if (!triggerEl || typeof window === "undefined") return;
    const rect = triggerEl.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const estimatedHeight = 292;
    const openAbove = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
    const width = Math.max(rect.width, 192);
    const left = Math.min(
      Math.max(8, rect.left),
      Math.max(8, window.innerWidth - width - 8),
    );
    if (openAbove) {
      popupStyle = `position: fixed; left: ${left}px; bottom: ${window.innerHeight - rect.top + 4}px; width: ${width}px;`;
    } else {
      popupStyle = `position: fixed; left: ${left}px; top: ${rect.bottom + 4}px; width: ${width}px;`;
    }
  }

  const selectedOption = $derived(
    options.find((opt) => opt.value === value) ?? null,
  );

  const filteredOptions = $derived.by(() => {
    const term = search.trim().toLowerCase();
    if (!term) return options;
    return options.filter((opt) => opt.label.toLowerCase().includes(term));
  });

  const activeOptionId = $derived(
    open && activeIndex >= 0 && activeIndex < filteredOptions.length
      ? `${listboxId}-opt-${activeIndex}`
      : undefined,
  );

  const liveAnnouncement = $derived.by(() => {
    if (!open) return "";
    if (filteredOptions.length === 0) return emptyMessage;
    return `${filteredOptions.length} ${
      filteredOptions.length === 1 ? "option" : "options"
    } available`;
  });

  function findNextEnabled(start: number, step: 1 | -1): number {
    const len = filteredOptions.length;
    if (len === 0) return -1;
    let idx = start;
    for (let count = 0; count < len; count++) {
      idx = (idx + step + len) % len;
      if (!filteredOptions[idx]?.disabled) return idx;
    }
    return -1;
  }

  function findEdgeEnabled(fromEnd: boolean): number {
    if (filteredOptions.length === 0) return -1;
    return fromEnd
      ? findNextEnabled(0, -1)
      : findNextEnabled(filteredOptions.length - 1, 1);
  }

  async function openMenu(initialSearch = "", preferLast = false) {
    if (disabled) return;
    search = initialSearch;
    updatePopupPosition();
    open = true;

    await tick();

    const selectedIdx = filteredOptions.findIndex(
      (opt) => opt.value === value && !opt.disabled,
    );
    if (selectedIdx !== -1 && !initialSearch) {
      activeIndex = selectedIdx;
    } else {
      activeIndex = findEdgeEnabled(preferLast);
    }

    searchEl?.focus();
    scrollActiveIntoView();
  }

  function closeMenu(restoreFocus = false) {
    open = false;
    search = "";
    activeIndex = -1;
    if (restoreFocus) {
      triggerEl?.focus();
    }
  }

  function selectOption(opt: SelectOption) {
    if (opt.disabled) return;
    if (opt.value !== value) {
      value = opt.value;
      onchange?.(opt.value);
    }
    closeMenu(true);
  }

  function clearSelection() {
    if (disabled) return;
    value = "";
    onchange?.("");
    triggerEl?.focus();
  }

  async function scrollActiveIntoView() {
    await tick();
    if (!listboxEl || activeIndex < 0) return;
    const item = listboxEl.querySelector<HTMLElement>(
      `#${CSS.escape(`${listboxId}-opt-${activeIndex}`)}`,
    );
    item?.scrollIntoView({ block: "nearest" });
  }

  function handleTriggerKeydown(event: KeyboardEvent) {
    if (disabled) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (open) {
        closeMenu(true);
      } else {
        void openMenu();
      }
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      void openMenu("", false);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      void openMenu("", true);
    } else if (
      event.key.length === 1 &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.preventDefault();
      void openMenu(event.key);
    }
  }

  function handleSearchKeydown(event: KeyboardEvent) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      activeIndex =
        activeIndex < 0
          ? findEdgeEnabled(false)
          : findNextEnabled(activeIndex, 1);
      void scrollActiveIntoView();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      activeIndex =
        activeIndex < 0
          ? findEdgeEnabled(true)
          : findNextEnabled(activeIndex, -1);
      void scrollActiveIntoView();
    } else if (event.key === "Home") {
      event.preventDefault();
      activeIndex = findEdgeEnabled(false);
      void scrollActiveIntoView();
    } else if (event.key === "End") {
      event.preventDefault();
      activeIndex = findEdgeEnabled(true);
      void scrollActiveIntoView();
    } else if (event.key === "Enter") {
      event.preventDefault();
      const opt = filteredOptions[activeIndex];
      if (opt && !opt.disabled) {
        selectOption(opt);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    } else if (event.key === "Tab") {
      closeMenu(false);
    }
  }

  function handleSearchInput() {
    activeIndex = findEdgeEnabled(false);
    void scrollActiveIntoView();
  }

  $effect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (containerEl && !containerEl.contains(event.target as Node)) {
        closeMenu(false);
      }
    }
    function onViewportChange() {
      updatePopupPosition();
    }
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("scroll", onViewportChange, true);
    window.addEventListener("resize", onViewportChange);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", onViewportChange, true);
      window.removeEventListener("resize", onViewportChange);
    };
  });

  const heightClass = $derived(size === "sm" ? "h-8 text-xs" : "h-9 text-sm");
</script>

<div bind:this={containerEl} class="relative {className}">
  {#if name}
    <input type="hidden" {name} {value} />
  {/if}

  <div class="relative flex items-center">
    <button
      bind:this={triggerEl}
      {id}
      type="button"
      role="combobox"
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={listboxId}
      aria-describedby={describedBy}
      aria-invalid={error ? "true" : undefined}
      aria-required={required ? "true" : undefined}
      {disabled}
      onclick={() => (open ? closeMenu(true) : openMenu())}
      onkeydown={handleTriggerKeydown}
      class="flex w-full items-center justify-between gap-2 rounded-md border bg-surface pl-3 text-left transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:text-ink-muted {heightClass} {clearable &&
      value &&
      !disabled
        ? 'pr-14'
        : 'pr-8'} {error
        ? 'border-error'
        : open
          ? 'border-accent'
          : 'border-line-strong hover:border-ink-muted'}"
    >
      <span class="truncate {selectedOption ? 'text-ink' : 'text-ink-muted'}">
        {selectedOption ? selectedOption.label : placeholder}
      </span>
    </button>

    {#if clearable && value && !disabled}
      <button
        type="button"
        aria-label="Clear selection"
        onclick={clearSelection}
        class="absolute right-7 flex size-5 items-center justify-center rounded text-ink-muted hover:bg-surface-sunken hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
      >
        <X class="size-3.5" aria-hidden="true" />
      </button>
    {/if}

    <ChevronDown
      class="pointer-events-none absolute right-2.5 size-3.5 text-ink-muted transition-transform duration-150 {open
        ? 'rotate-180'
        : ''}"
      aria-hidden="true"
    />
  </div>

  {#if open}
    <div
      style={popupStyle}
      class="z-50 overflow-hidden rounded-md border border-line-strong bg-surface shadow-lg"
    >
      <div class="border-b border-line p-1.5">
        <div class="relative flex items-center">
          <Search
            class="pointer-events-none absolute left-2.5 size-3.5 text-ink-muted"
            aria-hidden="true"
          />
          <input
            bind:this={searchEl}
            type="text"
            bind:value={search}
            oninput={handleSearchInput}
            onkeydown={handleSearchKeydown}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            aria-autocomplete="list"
            aria-controls={listboxId}
            aria-activedescendant={activeOptionId}
            class="h-8 w-full rounded border border-line bg-surface-sunken pr-2.5 pl-8 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
          />
        </div>
      </div>

      <div class="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      <ul
        bind:this={listboxEl}
        id={listboxId}
        role="listbox"
        tabindex="-1"
        aria-label={placeholder}
        class="max-h-60 overflow-y-auto py-1"
      >
        {#if filteredOptions.length === 0}
          <li class="px-3 py-2 text-xs text-ink-muted">{emptyMessage}</li>
        {:else}
          {#each filteredOptions as option, idx (option.value)}
            {@const isSelected = option.value === value}
            {@const isActive = idx === activeIndex}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <li
              id={`${listboxId}-opt-${idx}`}
              role="option"
              aria-selected={isSelected}
              aria-disabled={option.disabled ? "true" : undefined}
              onmouseenter={() => {
                if (!option.disabled) activeIndex = idx;
              }}
              onclick={() => selectOption(option)}
              class="flex cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-sm transition-colors {option.disabled
                ? 'cursor-not-allowed text-ink-faint opacity-60'
                : isActive
                  ? 'bg-surface-sunken text-ink'
                  : 'text-ink hover:bg-surface-sunken'} {isSelected
                ? 'font-medium'
                : ''}"
            >
              <span class="truncate">{option.label}</span>
              {#if isSelected}
                <Check
                  class="size-3.5 shrink-0 text-accent"
                  aria-hidden="true"
                />
              {/if}
            </li>
          {/each}
        {/if}
      </ul>
    </div>
  {/if}
</div>
