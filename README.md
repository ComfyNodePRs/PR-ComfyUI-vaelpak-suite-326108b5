# Link Release Customizer

Customizes the bottom section of ComfyUI's **link-release context menu** (drag from a pin, release on empty canvas) per data type.

- Scope: the default context menu only. The Shift-release search box and the regular node search are unchanged.
- No Python nodes. Uninstall by deleting this folder.

## Install

Already dropped into `custom_nodes/comfyui-link-release-customizer`. **Restart ComfyUI**, then reload the browser tab.

## Configure

Edit `web/link-release-config.json` and refresh the browser tab (config is fetched with `no-store`).

```json
{
  "enabled": true,
  "types": {
    "IMAGE": {
      "out": ["PreviewImage", "SaveImage", "ImageScale", "..."],
      "in": ["LoadImage", "VAEDecode", "..."]
    }
  }
}
```

- `out` is used when dragging **from an output** pin (nodes that accept this type).
- `in` is used when dragging **from an input** pin (nodes that produce this type).
- `"..."` appends the remaining core suggestions in their current order. Omit it to replace the list entirely.
- `limit` caps how many entries a type shows, custom ones included (default 5, top-level or per type). Set `0` for no cap.
- `exclude` is an optional per-type array of class names to drop.
- A bare array is shorthand for the same list in both directions: `"IMAGE": ["PreviewImage", "..."]`.
- Unknown class names are skipped with a console warning.

`Comfy.NodeSuggestions.number` still limits types you do not configure; configured types use the full list.

## Verify

1. Restart ComfyUI, reload the tab.
2. Console should show `[LinkReleaseCustomizer] applied N type list(s) ...`.
3. Drag from a `VAEDecode` IMAGE output onto empty canvas: menu order should be `PreviewImage`, `SaveImage`, `ImageScale`, `ImageInvert`, then the remaining core entries.
4. Console handle: `window.__linkReleaseCustomizer.config`.

## Limits

- Menu entries are node **class names**, as in core.
- The search-box implementation of link release (`Comfy.LinkRelease.Action = search box`, or Shift-release) is not customized.
- If a future frontend version changes how slot defaults are exposed, the extension logs a warning and leaves the core menu untouched.
