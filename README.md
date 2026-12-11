# Vaelpak Suite

A collection of ComfyUI extensions by Vaelpak, published as one package.

## Included addons

- **Link Customizer** — customize the per-type node suggestions in the link-release context menu.
- Future addons live under the same **Vaelpak** settings tab.

## Install

Install **Vaelpak Suite** (registry ID `vaelpak-suite`) from ComfyUI Manager, or drop the folder into `custom_nodes/`, restart ComfyUI once, then reload the browser tab.

## Link Customizer

Customizes the bottom section of ComfyUI's **link-release context menu** (drag from a pin, release on empty canvas) per data type.

- Scope: the default context menu only. The Shift-release search box and the regular node search are unchanged.
- No Python nodes. Uninstall by deleting this folder (removes the whole suite).

### Edit the lists

Open **Settings → Vaelpak → Link Customizer** and click **Edit node lists…**, run the command **“Link Customizer: Edit node lists”**, or use **Edit Suggestions** in the link-release menu itself (it opens the editor on that pin's type and direction).

In the dialog:

- Left: data types. Use **Add** to create a new type; **×** removes one. **↺** resets just that type to the shipped defaults.
- Right: **From output** (nodes that accept this type) and **From input** (nodes that produce it).
- Reorder with ▲/▼, remove with ×, add nodes with the search box. Only compatible node classes are offered; empty queries are ordered by usage frequency then name, and typed queries use fuzzy matching (score, then frequency, then name). Rows and results show the node title; the underlying class name is kept in the tooltip and in the saved config. **+ Remaining** restores the `"..."` entry after removing it.
- **Save** applies immediately and writes your config. **Reset all** deletes your saved config and restores every type and setting to the shipped defaults; both it and **↺** ask for confirmation first.
- Clicking outside the dialog, its close button, or pressing Escape with unsaved changes keeps the dialog open and shows a toast; use **Cancel** to discard or **Save** to keep them.
- **Enabled** and **Max suggestions** are the same values as the native settings entries.

Saved config lives at `user/default/link-release-customizer.json`. The shipped defaults remain in `web/link-release-config.json`.

### Config file (manual editing still works)

`web/link-release-config.json` is the default; `user/default/link-release-customizer.json` overrides it once you save from the dialog.

```json
{
  "types": {
    "IMAGE": {
      "out": ["PreviewImage", "SaveImage", "ImageScale", "..."],
      "in": ["LoadImage", "VAEDecode", "..."]
    }
  }
}
```

- `out` is used when dragging **from an output** pin.
- `in` is used when dragging **from an input** pin.
- `"..."` appends the remaining core suggestions in their current order. Omit it to replace the list. An empty list is treated the same as `["..."]`, so a type never ends up with no suggestions.
- `exclude` is an optional per-type array of class names to drop.
- A bare array is shorthand for the same list in both directions.
- Unknown class names are skipped with a console warning.
- `limit` (top level or per type) caps how many entries show; the Settings value is the default.

### Native settings

- **Enabled** — apply or bypass the customization.
- **Maximum suggestions per type** — cap, 1–50.

### Limits

- Menu entries are node **class names**, as in core.
- The search-box implementation of link release (`Comfy.LinkRelease.Action = search box`, or Shift-release) is not customized.
- The “Edit node lists…” button is injected next to the `Enabled` setting via `data-setting-id`; if a future frontend changes that markup, use the command instead.
- If the frontend changes how slot defaults are exposed, the extension logs a warning and leaves the core menu untouched.

## License

MIT. See `LICENSE.txt`.
