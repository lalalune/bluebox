# Bluebox Design System

A calm, modern page for people who never used such a tool: the system font, one blue, white cards with soft shadows on a pale ground, big buttons and a lot of room. It is made for a phone first.

- **Surfaces.** `background` is the page, `card` a sheet on it, `popover` what floats above. `muted` and `secondary` are quiet areas inside a card; `accent` marks hover and what is chosen.
- **Text.** `foreground` by default, `muted-foreground` for what matters less. Every `x-foreground` on `x` and every semantic text color on `background` and `card` meets WCAG AA (>= 4.5:1) in light and in dark.
- **Letters.** Every device shows its own system font: nothing to load, no jump, and people read what they are used to. The widest ones are a sixth wider than the narrowest, and many people set larger letters, so nothing may depend on the width of a word. The name in the top row leaves when there is no room, and side room never grows past what a screen of 320 pixels can spare.
- **Edges.** `border` draws quiet lines between things. `input` edges and the focus `ring` stand at least 3:1 off `background` and `card` in both (WCAG 1.4.11).
- **Meaning.** `primary` is the one blue. A page has one `primary` button, for the next step. `info` is the same blue for words and small marks. `destructive`, `ok` and `warn` say how something went, never decoration.
- **Shape.** Round corners (`radius`, 0.875rem) and three soft shadows. No gradients, no pictures of machines, no emoji.
- **Motion.** `fast` for a press, `base` for a change of state, `slow` for something that opens.
- **Dark.** Token values define light and dark (`.dark` / `prefers-color-scheme: dark`, previewed in `@repo/ui` Storybook), and `apps/console` follows what the visitor's device is set to.

Name a value by its token (`bg-primary`, `var(--primary)`), never by its literal color. Where a literal color is unavoidable, explain why on the line above:
`// eslint-disable-next-line design-system/no-literal-colors -- <reason>`.

## Changing it

`tokens.json` is the source; the CSS in `generated/` and the table below are built from it.

- `pnpm --filter @repo/design-system build` regenerates `generated/tokens.css`, `generated/theme.css`, and the table below.
- `pnpm --filter @repo/design-system check` fails on invalid tokens, WCAG AA contrast violations, or a stale table.

<!-- tokens:start -->
| Color | Light | Dark |
| --- | --- | --- |
| `background` | oklch(0.982 0.004 255) | oklch(0.165 0.013 262) |
| `foreground` | oklch(0.21 0.022 262) | oklch(0.95 0.006 258) |
| `card` | oklch(1 0 0) | oklch(0.212 0.016 262) |
| `card-foreground` | oklch(0.21 0.022 262) | oklch(0.95 0.006 258) |
| `popover` | oklch(1 0 0) | oklch(0.235 0.017 262) |
| `popover-foreground` | oklch(0.21 0.022 262) | oklch(0.95 0.006 258) |
| `primary` | oklch(0.51 0.2 260) | oklch(0.74 0.13 256) |
| `primary-foreground` | oklch(1 0 0) | oklch(0.165 0.013 262) |
| `secondary` | oklch(0.95 0.009 257) | oklch(0.275 0.018 262) |
| `secondary-foreground` | oklch(0.21 0.022 262) | oklch(0.95 0.006 258) |
| `muted` | oklch(0.963 0.007 257) | oklch(0.245 0.016 262) |
| `muted-foreground` | oklch(0.47 0.022 260) | oklch(0.745 0.016 260) |
| `accent` | oklch(0.935 0.024 258) | oklch(0.31 0.035 260) |
| `accent-foreground` | oklch(0.21 0.022 262) | oklch(0.95 0.006 258) |
| `destructive` | oklch(0.51 0.19 27) | oklch(0.72 0.15 25) |
| `destructive-foreground` | oklch(1 0 0) | oklch(0.165 0.013 262) |
| `border` | oklch(0.905 0.01 258) | oklch(0.315 0.018 262) |
| `input` | oklch(0.63 0.022 258) | oklch(0.56 0.022 260) |
| `ring` | oklch(0.51 0.2 260) | oklch(0.74 0.13 256) |
| `ok` | oklch(0.48 0.12 152) | oklch(0.78 0.14 154) |
| `warn` | oklch(0.5 0.11 68) | oklch(0.82 0.12 78) |
| `info` | oklch(0.49 0.2 260) | oklch(0.77 0.11 256) |

| Token | Value |
| --- | --- |
| `radius` | 0.875rem |
| `font.sans` | system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif |
| `font.mono` | ui-monospace, "SF Mono", Menlo, Consolas, monospace |
| `shadow.sm` | 0 1px 2px oklch(0.21 0.022 262 / 0.05), 0 2px 8px oklch(0.21 0.022 262 / 0.04) |
| `shadow.md` | 0 2px 6px oklch(0.21 0.022 262 / 0.06), 0 8px 24px oklch(0.21 0.022 262 / 0.06) |
| `shadow.lg` | 0 4px 12px oklch(0.21 0.022 262 / 0.08), 0 20px 48px oklch(0.21 0.022 262 / 0.1) |
| `breakpoint.sm` | 40rem |
| `breakpoint.md` | 48rem |
| `breakpoint.lg` | 64rem |
| `breakpoint.xl` | 80rem |
| `duration.fast` | 100ms |
| `duration.base` | 160ms |
| `duration.slow` | 240ms |
| `ease.standard` | cubic-bezier(0.2, 0, 0, 1) |
<!-- tokens:end -->
