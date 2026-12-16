import { createRoot } from "react-dom/client";
import { GraphPanels } from "@/modules/graphx/GraphPanels";
import { findGraph, replaceGraph } from "@/modules/graphx/lib/document";
import { toGraphDocument } from "@/modules/graphx/lib/converted";
import { sharedGraphConverter } from "@/modules/graphx/lib/converter";
import { renderedGraphRevision } from "@/modules/graphx/lib/frameCapture";
import { prepareFrameCapture } from "@/modules/capture/lib/frameCapture";

const report = (message) => window.webkit.messageHandlers.diagnostic.postMessage(message);
const wait = (ms) => window.webkit.messageHandlers.fixtureWait.postMessage(ms);
const root = createRoot(document.getElementById("results"));
const failures = [];
const check = (condition, name) => {
  report({ name, passed: !!condition });
  if (!condition) failures.push(name);
};
const graphId = "revision-check", documentId = crypto.randomUUID();
let tab;
async function show(source, origin, nodes) {
  tab = tab
    ? findGraph(replaceGraph([tab], graphId, documentId, tab.revision, source, origin), graphId)
    : { id: 44, graphId, documentId, revision: 1, title: "Orders", source, origin,
        kind: "graphx", spaceId: "test", placement: "tab", viewMode: "side-by-side" };
  root.render(<GraphPanels tabs={[tab]} activeTab={tab} activeId={tab.id} />);
  // Include both the text conversion and preview debounce windows.
  await wait(850);
  const receipt = "GraphX rendered revision " + tab.revision + ": ";
  for (let i = 0; i < 50 && !document.body.textContent.includes(receipt); i++) await wait(40);
  check(document.body.textContent.includes(receipt + nodes + " nodes"), receipt + nodes);
  check(renderedGraphRevision(documentId) === tab.revision, "acknowledged " + tab.revision);
  const editor = document.querySelector(".cm-content");
  check(editor?.textContent.includes(origin ? "owns" + nodes : "lane0"), "editor " + tab.revision);
}

async function run() {
  const converter = sharedGraphConverter();
  for (const n of [13, 14, 15]) {
    const grouping = n === 15 ? Array.from({ length: n }, (_, i) =>
      `%% @gx N${i} {"lane":"group${Math.floor(i / 5)}"}`).join("\n") : "";
    const text = "erDiagram\n" + Array.from({ length: n + 2 }, (_, i) =>
      `N${i % n} ||--o{ N${(i + 1) % n} : owns${n}`).join("\n") + "\n" + grouping;
    const result = toGraphDocument(await converter.convert("mermaid", text, "Orders"), "Orders");
    if (!result.ok) throw Error(result.message);
    await show(result.source, { format: "mermaid", text }, n);
  }
  const lanes = Array.from({ length: 6 }, (_, i) => ({ id: "lane" + i, label: "Lane " + i }));
  const nodes = Array.from({ length: 17 }, (_, i) => ({
    id: "N" + i, label: "Table " + i, lane: lanes[Math.floor(i / 3)].id,
    color: i ? "#008855" : "#cc4400", shape: "table",
    rows: [{ name: "id", type: "int", keys: "PK" }, { name: "label", type: "string" }],
  }));
  const edges = Array.from({ length: 19 }, (_, i) => ({
    id: "e" + i, from: "N" + (i % 16), to: "N" + (i < 16 ? i + 1 : i - 12), label: "owns",
  }));
  await show(JSON.stringify({ title: "Orders", lanes, nodes, edges }), undefined, 17);
  const frame = document.querySelector("iframe[data-terax-capture-frame]");
  const inspected = new Promise(resolve => {
    window.addEventListener("message", e => {
      if (e.source === frame.contentWindow && e.data?.type === "test:table") resolve(e.data);
    });
  });
  frame.contentWindow.postMessage({ type: "test:table" }, "*");
  const table = await inspected;
  check(table.tint && table.inside && table.lanes === 6, "table color and lane");
  const lease = await prepareFrameCapture(frame, { signal: new AbortController().signal, current: () => true });
  const image = new Image();
  image.src = lease.snapshot;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let green = 0, orange = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b, a] = pixels.subarray(i, i + 4);
    if (a < 128) continue;
    if (g > r + 12 && g > b + 3) green++;
    if (r > g + 12 && g > b + 3) orange++;
  }
  check(lease.current() && green > 50 && orange > 10, "capture includes colored tables");
  report({ kind: "snapshot", revision: 4, png: lease.snapshot });
  lease.dispose();
}

run().catch(error => failures.push(String(error))).finally(() =>
  report({ kind: "result", passed: !failures.length, failures }));
