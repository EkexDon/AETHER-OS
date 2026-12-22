# AETHER-OS Design System (v0.4)

The base every view, feature and plugin builds on. Read this before adding
UI. Companions: `src/styles/tokens.css` (the source of truth for values),
`src/ui/README.md` (props) and `docs/dev/SWARM-CONTRACT.md` §4–5.

## 1. Direction

**The app is the sky; the work is the page.** Around the page is the sky of
the hour: window, dock and toolbar take its color, Today shows the day as an
arc. The page itself is quiet and neutral, so notes, code and pictures are
the most colorful thing on it.

1. **One place at a time.** Seven areas in the dock, their views as tabs.
   Nothing permanent that is not needed right now: no status bar, no closed
   panels with badges, no second toolbar.
2. **Few words, plain words.** Say what happens ("Move to trash"), not how
   ("Soft-delete"). Sentence case, no capitals for labels, no exclamation
   marks. "Notes folder", not "vault".
3. **Every state leads on.** Empty views offer the next step. Errors say
   what to do. What removes something asks, or can be undone.
4. **Mouse, right-click and keyboard are equals.** Actions are commands with
   a key; lists, trees and menus follow the arrow keys; focus is visible and
   returns to where it was.
5. **Color means something.** The accent marks the main action, the choice
   and the focus. Area colors live in the dock and in icons of an area.
6. **Motion shows where things come from.** Views arrive from the side of
   their tab or dock icon. 120–320 ms; `prefers-reduced-motion` is respected.

## 2. Color

All colors are semantic tokens per theme. Components never use raw hex
values. Fills and borders are translucent and fit any surface.

| Token | Dark | Light | Used for |
| --- | --- | --- | --- |
| `--color-bg` | `#1b1b1e` | `#ffffff` | The page |
| `--color-surface` | `#212125` | `#f6f6f8` | Sidebars, bars inside a view |
| `--color-elevated` | `#27272b` | `#ffffff` | Cards, inputs |
| `--color-overlay` | `#2c2c31` | `#ffffff` | Menus, popovers, dialogs |
| `--color-sunken` | `#141416` | `#f4f4f6` | Terminal, code |
| `--color-fg-primary` | `#f4f4f6` | `#1d1d1f` | Text (12:1 and more) |
| `--color-fg-secondary` | `#b6b6bd` | `#4c4c52` | Supporting text (6.8:1 and more) |
| `--color-fg-tertiary` | `#94949c` | `#6c6c73` | Details (4.6:1 and more) |

The contrast is the lowest one over all five surfaces. Text and state colors
stay above 4.5:1 (WCAG AA) in both themes and all four accents.

- **Accent**: teal, ember, cobalt or graphite (`<html data-accent>`), with
  `--color-accent`, `-hover`, `-fg`, `-text`, `-soft`, `-border`.
- **State**: `--color-success|warning|danger|info` with `-soft`.
- **Sky**: `<html data-sky="dawn|day|dusk|night">` sets `--sky-*`
  (`src/shell/sky.ts`). `data-sky` on any element gives that part its own hour.
- **Areas**: `data-area="today|notes|plan|code|files|web|system"` sets
  `--area`, the gradient of an icon tile.
- **Data**: `--color-cat-1 … -8` for graphs and labels. Colors people chose
  themselves stay as they are, mixed into a tint.

## 3. Typography

The font of the system comes first (San Francisco, Segoe UI), with IBM Plex
Sans as the bundled fallback; code is JetBrains Mono. Sizes: 10 · 11 · 12 ·
**13 (UI)** · 14 · 16 · 20 · 26 · 34 px. Titles are bold and tight
(`--tracking-tight`), numbers that change use `.tabular`.

## 4. Space, radius, elevation, motion

- **Space**: 4 px steps (`--space-1` … `-12`, halves `-1-5`, `-2-5`).
  Tight in controls, generous between sections.
- **Density**: `data-density="comfortable|compact"` changes control and row
  heights; use `--control-h-*` and `--row-h`.
- **Radius**: 5 (badges) · 7 (rows) · 9 (buttons, inputs) · 14 (cards) ·
  20 (dialogs); full for pills, dots and avatars.
- **Shadow**: `--shadow-sm|md|lg|pop`; controls use `--shadow-knob`,
  `--shadow-pressed`, `--shadow-well`.
- **Icons**: `lucide-react` at 14, 16 or 18 px.
- **Layers**: dock 30 < toolbar 40 < dropdown 100 < overlay 300 < popover
  400 < toast 500 < tooltip 600.
- **Motion**: `--motion-fast` 120, `-base` 180, `-slow` 320 ms;
  `--ease-out` for arrivals, `--ease-spring` for small things that react to
  a touch. List the properties; never `transition: all`.
- **Focus**: 2 px `--color-focus`, 2 px away.

## 5. Theming

- `src/lib/theme.ts` — preference `system | light | dark` persisted as
  `aether-theme`; the resolved theme is written to `<html data-theme>`,
  `color-scheme` and `<meta name="theme-color">`; `system` follows
  `matchMedia("(prefers-color-scheme: dark)")` live. Switch: status
  menu, command "Toggle light / dark theme" (⌘⇧L), Settings →
  Appearance.
- `src/lib/appearance.ts` — accent (`aether-accent`), density
  (`aether-density`) and whether the notes sidebar is hidden.
- `index.html` applies all three before first paint (no flash).
- Canvas/JS surfaces read tokens through `src/lib/tokens.ts`
  (`readTokens`, `useTokens`, `onTokensChange`, `toHex`, `withAlpha`):
  xterm themes, Monaco themes (`aether-dark` / `aether-light`, regenerated
  on every theme/accent change), the knowledge graph canvas, monitor
  sparklines and mermaid diagrams all follow the theme.

## 6. Layout & shell

```
┌ toolbar 48 ──────── tabs of the area ──────── live · search · + · status · agent ┐
│ dock │ notes sidebar │ view-host: one view, or two with a line    │ agent panel  │
│ 84   │ only in Notes │ ViewHeader + .view-body                    │ when open    │
└──────┴───────────────┴────────────────────────────────────────────┴──────────────┘
```

- **Toolbar** (`src/shell/Toolbar.tsx`): empty parts drag the window; macOS
  draws its three buttons above the dock.
- **Dock** (`src/shell/Dock.tsx`): the areas of `src/views/areas.ts`.
  Right-click opens a view beside the current one or in its own window.
- **Width**: a view frame is a CSS container. Use `@container (max-width: …)`,
  never `@media`, because a view can have half the window.
- **Reading views** use `.view.is-column` (at most 1040 px, centered).
- **Views** render through `src/shell/ViewHost.tsx`: lazy views suspend
  with a spinner, `keepAlive` views stay mounted (hidden) after their first
  visit, each view sits in an error boundary that reports crashes via
  `reportFrontendError`.
- **Every view**: `<div className="view"><ViewHeader …/><div
  className="view-body">…</div></div>`; tool views with their own chrome
  (editor, terminal, browser, calendar, files) use a 36–56 px bar
  instead of a `ViewHeader`. Show an `EmptyState` when there is nothing,
  surface errors inline or with a toast.

## 7. Component inventory

Primitives (`src/ui`, see README): `Button`, `IconButton`, `Input`,
`Textarea`, `Select`, `Switch`, `Checkbox`, `Badge`, `Card`, `Tabs`,
`SegmentedControl`, `Modal`, `Popover`, `Tooltip`, `Kbd`, `EmptyState`,
`Spinner`, `Toast`/`ToastProvider`/`useToast`/`toast`, `ViewHeader`,
`ListRow`, `SearchField`, `Portal`, `Menu` (`MenuAction`, `MenuSeparator`),
`confirmAction` (asks before something is removed).

Shell (`src/shell`): `Dock`, `Toolbar`, `StatusMenu` (+
`statusbar/registry.ts`), `ViewHost`, `split`, `windows`, `sky`,
`ShellErrorBoundary`, `ShortcutsOverlay`, `NewNoteDialog`, `CreateHost`,
`useGlobalShortcuts`, `shellStore`.

Settings layout helpers (`src/settings/layout.tsx`): `SettingsPage`,
`SettingsGroup`, `SettingsRow`.

CSS utilities: `.ui-field`, `.ui-field-label`, `.ui-field-hint`,
`.ui-field-error`, `.ui-field-row`, `.ui-section-label`, `.ui-notice`
(`-danger|-success|-warning`), `.ui-menu-item`, `.context-menu`,
`.sr-only`, `.tabular`, `.mono`. Legacy classes used by older markup
(`.btn*`, `.settings-input`, `.event-editor-*`, `.engine-badge`) are
mapped onto the tokens in `components/legacy.css`; new code uses the
primitives.

## 8. Files

```
src/styles/
  index.css            entry: fonts → tokens → base → components → shell → views
  tokens.css           all tokens, both themes, accents, density
  base.css             reset, typography, focus, scrollbars, keyframes
  shell.css            toolbar, dock, notes sidebar, view frames, split view, status menu
  components/*.css     one file per primitive group + legacy.css + markdown.css
  views/*.css          one file per view (feature views add their own)
```

## 9. Recipes

### Add a view

1. Add the mode to `ViewMode` in `src/views/modes.ts` above your
   `// @anchor:mode:<feature>`.
2. In `src/views/registry.tsx`, import your component (or declare a
   `lazy(() => import(...))`) above `// @anchor:view-import:<feature>` and
   add one entry above `// @anchor:view:<feature>`:

```tsx
{ mode: "clipboard", label: "Clipboard", icon: ClipboardList, group: "system",
  component: ClipboardView, description: "Clipboard history" },
```

The rail, the palette ("Go to Clipboard") and the shortcuts overlay pick
it up automatically. `mod+1…9` are taken; leave `shortcut` empty or ask
the orchestrator.

3. Build the view as `.view` → `ViewHeader` → `.view-body`. Put its styles
   in `src/styles/views/<feature>.css` and add one `@import` line to the
   "Feature views" block of `src/styles/index.css` — every stylesheet is
   imported exactly once there (components never import CSS, so styles are
   present before a lazy view's first render; `src/styles/styles.test.ts`
   checks it).

### Add a command

In `src/lib/commands/registry.ts` add the import above
`// @anchor:command-import:<feature>` and `...clipboardCommands,` above
`// @anchor:command:<feature>`:

```ts
export const clipboardCommands: CommandContribution[] = [{
  id: "clipboard.open", title: "Open clipboard history", group: "Clipboard",
  icon: ClipboardList, shortcut: "mod+shift+v", keywords: ["paste", "history"],
  run: (ctx) => ctx.setView("clipboard"),
}];
```

Runtime registration is also possible: `registerCommands([...])` returns an
unregister function. Shortcuts are global only as modifier combos and are
ignored when an editor already handled the key (`defaultPrevented`).

### Add a settings section

Import above `// @anchor:settings-import:<feature>`, add above
`// @anchor:settings:<feature>` in `src/settings/registry.tsx`:

```tsx
{ id: "sync", title: "Sync & Backup", icon: RefreshCw, order: 60, component: SyncSettings, keywords: ["backup"] },
```

Build the component with `SettingsPage` / `SettingsGroup` / `SettingsRow`.
Open it programmatically with `useShellStore.getState().openSettings("sync")`
or from a command via `ctx.openSettings("sync")`.

### Add a status entry

Import above `// @anchor:status-import:<feature>` and register above
`// @anchor:status:<feature>` in `src/shell/statusbar/registry.ts`:

```ts
registerStatusItem({ id: "home.focus", order: 300, component: FocusTimerStatus, align: "right" });
```

Render a `<button className="statusbar-item">` (icon 14 px +
`.statusbar-muted` text) wrapped in a `Tooltip`. Items are isolated by an
error boundary.

### Add an always-mounted feature host

Overlays, start-up work and event subscriptions that must live for the
whole session (the onboarding wizard, the note-task quick-add dialog, the
plugin host bootstrap, the quit confirmation) go into `FEATURE_HOSTS` in
`src/shell/FeatureHosts.tsx`:

```ts
{ id: "onboarding.host", component: OnboardingHost },
```

`App` renders them once, outside the view host, each in its own error
boundary. Do not mount them through invisible status entries.

### Checklist before shipping UI

- Only tokens — no hex/rgb in TSX or CSS (data colors excepted).
- Works in light and dark, with every accent and in compact density.
- Keyboard: reachable with Tab, visible focus, Escape closes overlays,
  primary actions registered as commands.
- Empty, loading and error states designed.
- No overflow at 1024×700 with sidebar and agent panel open.
