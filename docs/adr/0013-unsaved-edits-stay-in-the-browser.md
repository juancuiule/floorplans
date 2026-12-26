# Unsaved edits stay in the browser, and never replace a newer layout

Status: accepted

Edits are saved shortly after they are made, so closing the page or losing the connection at the wrong moment lost them. A last request on the way out is not enough: browsers refuse one above 64 KB, which layouts exceed, and it can fail with nobody left to try again. So when the page goes away or a save fails, the layout is kept in the browser's local storage (`src/decor/unsaved.ts`), with hashes of the versions of the file it was made on, and removed once the server has it.

The next time the layout opens in that browser, the copy is taken up if the file is still one of those versions. If it is not, someone changed the layout since: the file wins, and the copy becomes a new layout named "… (unsaved changes)", so neither is lost and nobody has to choose before seeing both. A failed save checks the same before it is sent again.

## Consequences

- An unsaved copy only comes back in the browser that made it, when that layout is opened.
- Two tabs open on the same layout still overwrite each other's normal saves: the last one wins, as before. Solving that needs the server to refuse a write made on an old version.
- When the browser cannot keep the copy (storage full or blocked), it asks before closing.
