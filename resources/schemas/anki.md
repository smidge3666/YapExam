# Anki batch schema

Return one JSON object for the entire questions array. No code fences or commentary. Include every numeric source ID exactly once in results, with zero to twelve cards. Use an empty cards array when unsupported.

Each input question may include a BCP-47 `targetLanguage`; write all card text in that language when provided.

Each card has type "Basic" or "Cloze", front, back and images. Use plain text strings, Unicode symbols and JSON newline escapes. No HTML or Markdown.

- Basic requires a nonempty front cue and back answer.
- Cloze requires a complete sentence on the front with one or more {{c1::hidden text}} deletions. Use consecutive numbers starting at 1 for separate cards. Repeat a number to hide several spans together. No nesting or hints. The back is optional extra information, use "" when absent.
- images is an array of distinct integer figure numbers from this source, or []. Use the printed Figure labels on combined sheets, not sheet numbers. Question images appear on the front and scheme images on the back.

Example output

{"results":[{"id":1,"cards":[{"type":"Basic","front":"What is the SI unit of force?","back":"Newton (N)","images":[]}]},{"id":2,"cards":[{"type":"Cloze","front":"The chemical symbol for oxygen is {{c1::O}}.","back":"","images":[]}]}]}
