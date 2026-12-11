# Vaelpak Suite

A suite of ComfyUI extensions that improve my quality of life. 

## Link Customizer

Drag from a pin and release on empty canvas to open the link-release menu. Link Customizer replaces the default node suggestions with lists you control.

![Link-release menu with the Edit Suggestions entry](docs/images/link-release-menu.jpg)

Click **Edit Suggestions** to edit the list for that pin type, or open **Settings → Vaelpak → Link Customizer**.

![Link Customizer settings](docs/images/settings.jpg)

The editor has two directions: **From output** lists nodes that accept the selected type, and **From input** lists nodes that produce it.

![Link Customizer editor](docs/images/editor.jpg)

- Use the search box to add nodes, drag the **⋮⋮** handle to reorder, and × to remove.
- **Undo** and **Redo** are in the footer; Ctrl+Z and Ctrl+Shift+Z work when focus is outside a text field.
- Arrow keys and Page Up/Page Down move through the search results; Enter adds the highlighted node, and Escape closes the list.
- Use **Usage** or **A–Z** next to the search box to change how results are sorted.
- Add a data type by choosing it in the **Add or copy a type** dropdown and clicking **Add type**.
- To copy the current type's lists, choose the target type and click **Copy lists**.
- **+ Remaining** restores the default suggestions after you remove them; the remaining-defaults entry always stays at the bottom.
- **Reset all** restores every type; each type also has its own reset button.
- **Enabled** turns the customized lists on or off, and **Max suggestions** sets how many entries a type shows.
- **Export…** downloads the current lists as JSON. **Import…** loads a saved list file into the editor; click **Save** to keep it.
- If a node class is missing, its row is marked with **⚠** and kept when you save; reinstall the pack to restore it. Use **Remove missing** to clean it up.

Your lists are stored in `user/default/link-release-customizer.json`. Copy that file to back them up or move them to another install.

## Install

Either install from Manager or clone the repository into your ComfyUI `custom_nodes` folder:

```bash
cd path/to/ComfyUI/custom_nodes
git clone https://github.com/Vaelek/ComfyUI-vaelpak-suite.git
```

## Notes

- If a future ComfyUI frontend changes how slot defaults are exposed, Link Customizer logs a warning to the console and leaves the core menu untouched.

## License

MIT. See [LICENSE.txt](LICENSE.txt).
