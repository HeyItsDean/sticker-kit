# Reshape tool: crop, shape and turn

One editor tool ("Reshape", photo and GIF editors) holds what used to be Crop, Shape and Turn. Sections: **Crop** (turn and flip buttons, crop shapes, the chosen shape drawn inside the crop box), **Shape** (picker), **Adjust** (size, turn, drag on the picture), **Border** (looks).

## What it borrows

- Snapseed: turning also turns the crop box, ratio chips next to the box.
- Mobile cropping guidance: a shape crop says what it will produce (the dashed shape inside the crop box, dimmed outside).
- Canva and Picsart: frames and shapes are chosen by seeing them on your own picture, not by a symbol.
- Sticker makers (Telegram, WhatsApp): picking a round or heart shape squares the crop so no empty sides are exported.

## Library (69 shapes, `packages/app/src/shapes.ts`)

Cutouts (geometric), Fun, Stamps (edged), Frames (windowed screens and prints, or shape plus border). Border looks (`BORDER_LOOKS`) apply to any shape. Saved edits keep their ids; ids are never renamed.

## Licences and size

Every shape is original geometry generated in code (polygons, curves and arithmetic). No third-party artwork, fonts or images are bundled, so there is nothing to attribute. Covered by the repository licence (MIT).

Size: the main chunk grew about 10 KB raw, 2.9 KB gzipped (workers about 1.5 KB gzipped, they draw shapes on GIF frames). Nothing is fetched at runtime. The shape thumbnails are drawn on demand for the open group only.
