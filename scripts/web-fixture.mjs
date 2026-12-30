import { fixturePdfBytes } from "./smoke/harness.mjs";

const question = "Which colour has a shorter wavelength than green?";
const options = ["Red", "Blue", "Orange", "Yellow"];
export function samplePdf(slot) {
  const text = (x, y, size, words) => `BT /F ${size} Tf ${x} ${y} Td (${words}) Tj ET`;
  const content = [
    text(50, 745, 16, "PHYSICS     /     " + (slot === "Question paper" ? "Multiple choice" : "Marking scheme")),
    "0.4 G 50 729 m 550 729 l S",
    ...slot === "Question paper" ? [
      text(60, 661, 18, "1    " + question),
      ...options.map((option, i) => text(92, 608 - i * 46, 19, "ABCD"[i] + "       " + option)),
    ] : [text(60, 661, 18, "1. B")],
    text(50, 46, 13, "Practice paper     /     Select one answer for each question."),
  ].join("\n");
  const pages = [content, text(50, 745, 20, "Notes") + "\n" +
    Array.from({ length: 20 }, (_, i) => `0.7 G 50 ${690 - 30 * i} m 550 ${690 - 30 * i} l S`).join("\n")];
  if (slot === "Question paper") {
    for (let page = 3; page <= 30; page++) {
      const speed = 5 * page;
      pages.push([
        text(50, 745, 16, "PHYSICS     /     Motion"),
        "0.4 G 50 729 m 550 729 l S",
        text(50, 670, 18, `${page - 1}    A train travels at ${speed} m/s for 20 seconds.`),
        text(82, 636, 18, "Calculate the distance travelled."),
        "1.5 w 100 555 m 100 360 l 500 360 l S",
        `100 ${390 + page * 5} m 460 ${390 + page * 5} l S`,
        text(100, 570, 13, "Speed"), text(465, 340, 13, "Time"),
        ...Array.from({ length: 5 }, (_, i) => `0.75 G 50 ${260 - i * 36} m 550 ${260 - i * 36} l S`),
        text(50, 46, 13, "Practice paper"), text(520, 46, 13, String(page)),
      ].join("\n"));
    }
  }
  return fixturePdfBytes(["<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => (3 + 2*i) + " 0 R").join(" ")}] >>`,
    ...pages.flatMap((body, i) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> /Contents ${4 + 2*i} 0 R >>`,
      `<< /Length ${body.length} >>\nstream\n${body}\nendstream`,
    ])]);
}

export function completion(request, calls) {
  const user = (request.messages ?? request.input).find(m => m.role === "user");
  const content = Array.isArray(user.content) ? user.content.find(p => p.type === "text" || p.type === "input_text").text : user.content;
  const meta = JSON.parse(content.split(/\n(?:Clean source evidence in attachment order: |\[Attached image|<exam_schema_context>)/)[0]);
  calls.push(meta.input ? "structure" : meta.slot);
  const fragment = (printedLabel, markdown, box, marks = null) => ({
    printedLabel, markdown, box, kind: "text", marks, requiresVisualGrading: false, figureRefs: [],
  });
  const result = meta.input ? {
    version: 5, inputDigest: meta.input.inputDigest,
    units: [{ label: "1", question: ["Q1.1", "Q1.2"], scheme: ["S1.1"], marks: 1,
      choice: { options: [..."ABCD"].map(id => ({ id, sources: ["Q1.2"] })), key: { source: "S1.1", id: "B" } } }],
  } : {
    version: 4, figures: [], fragments: meta.slot === "question" ? [
      fragment("1", "1 " + question, [.075,.13,.85,.08], { text: "[1]", amounts: [1] }),
      fragment("A", "A Red B Blue C Orange D Yellow", [.12,.21,.75,.24]),
    ] : [fragment(null, "1. B", [.1,.1,.8,.1])],
  };
  const text = JSON.stringify(result);
  const events = rows => rows.map(event => "event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n").join("");
  if (request.input) {
    const item = { id: "msg_fixture", type: "message", role: "assistant", status: "completed",
      content: [{ type: "output_text", text, annotations: [] }] };
    return events([
      { type: "response.output_item.added", output_index: 0, item: { ...item, content: [], status: "in_progress" } },
      { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: text },
      { type: "response.output_item.done", output_index: 0, item },
      { type: "response.completed", response: { id: "resp_fixture", status: "completed", output: [item],
        usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } },
    ]);
  }
  if (request.system) return events([
    { type: "message_start", message: { id: "msg_fixture", type: "message", role: "assistant", model: request.model,
      content: [], usage: { input_tokens: 10, output_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 5 } },
    { type: "message_stop" },
  ]);
  const chunk = (delta, finish_reason) => "data: " + JSON.stringify({
    id: "fixture", object: "chat.completion.chunk", created: 1, model: "fixture",
    choices: [{ index: 0, delta, finish_reason }],
  }) + "\n\n";
  return chunk({ role: "assistant", content: JSON.stringify(result) }, null) + chunk({}, "stop") + "data: [DONE]\n\n";
}
