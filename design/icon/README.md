# PearNote icon

Chosen 2026-12-13 (idea 1 of three, mockups at
https://claude.ai/artifact/FF8qfeBsxhSWtga9zJY16E): a folded page with three
lines of writing and the suite's two-tone pear (lit half #aaca3a) in its
corner, on PearNote's pear green #3f6b1f. Hand-written SVG, 100x100 view box.

- `pearnote.svg` - full bleed, for phones and stores (each system adds its own
  corners). Rendered to `assets/images/icon.png`.
- `pearnote-foreground.svg` - the page alone at 68%, inside the Android
  adaptive icon safe zone (background `#3f6b1f` in `app.json`). Rendered to
  `assets/images/adaptive-icon.png`, also used by the splash screen.
- `pearnote-monochrome.svg` - white page with the lines and pear cut out, for
  Android themed icons. Rendered to `assets/images/monochrome-icon.png`.

Re-render: `magick -background none -density 300 <file>.svg -resize 1024x1024 <out>.png`
