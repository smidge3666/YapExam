## Two independent pages

For mode "page_batch", the following output envelope replaces the single-page envelope.
Transcribe each attached image independently, in attachment order. Read the exact
pageNumber from the JSON label immediately preceding that image. Include each
requested pageNumber exactly once. Never transfer content between pages. Use
normalized 0..1 boxes relative to that image alone and page-local figure IDs
and references. Apply all fragment and figure rules independently on each page.

Return raw JSON only, with this shape (replace the example numbers and ellipses
with the requested page numbers and actual evidence):
{"version":4,"pages":[{"pageNumber":1,"fragments":[...],"figures":[...]},{"pageNumber":2,"fragments":[...],"figures":[...]}]}
