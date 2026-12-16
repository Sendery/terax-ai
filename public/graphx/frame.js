/* Trusted frame adapter. Graph data never supplies script or markup. */
(() => {
  const token = location.hash.slice(1);
  const host = document.getElementById("graph");
  const status = document.getElementById("status");
  let graph = null;
  let generation = 0;
  let owner = null;
  let rendered = false;
  let capture = null;
  const reply = (type, extra = {}) => parent.postMessage({ type, token, ...owner, ...extra }, "*");
  const escape = value => value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const authorizeEngineStyle = style => {
    const nonce = document.querySelector("style[data-terax-graphx-base]")?.nonce;
    if (!nonce || !(style instanceof HTMLStyleElement) || style.nonce === nonce) return;
    style.nonce = nonce;
    // Tauri nonces static styles; reprocess only this trusted engine stylesheet.
    style.textContent = style.textContent;
  };
  // GraphX 1.9 adds further stylesheets to <head> on demand (data-gx-fx for effects).
  const authorizeEngineHeadStyle = node => { if (node instanceof HTMLStyleElement && [...node.attributes].some(a => a.name.startsWith("data-gx-"))) authorizeEngineStyle(node); };
  if (typeof MutationObserver === "function" && document.head) {
    new MutationObserver(records => { for (const record of records) record.addedNodes.forEach(authorizeEngineHeadStyle); }).observe(document.head, { childList: true });
  }
  const receipt = () => {
    const svg = Array.from(host.querySelectorAll(".gx-svg")).find(item => getComputedStyle(item).display !== "none");
    const rect = svg?.getBoundingClientRect();
    const root = host.matches(".gx") ? host : host.querySelector(".gx"), stage = host.querySelector(".gx-stage"), button = host.querySelector(".gx-btn");
    const styled = Boolean(svg && root && stage && button &&
      getComputedStyle(svg).position === "absolute" && getComputedStyle(stage).position === "relative" &&
      getComputedStyle(root).fontFamily.includes("system-ui") && parseFloat(getComputedStyle(button).borderRadius) >= 4 &&
      rect.width > 0 && rect.height > 0);
    if (!styled) throw Error("styles");
    return { styled, nodes: host.querySelectorAll(".gx-node").length, paths: host.querySelectorAll("svg path").length,
      width: Math.round(rect.width), height: Math.round(rect.height) };
  };
  // The bundled ER converter skips style, class and classDef. Keep only the
  // three GraphX color fields, never Mermaid CSS, selectors or URLs.
  const applyErStyles = (source, spec) => {
    const nodes = spec.nodes;
    const lines = source.replace(/^\s*---\r?\n[\s\S]*?\n---[ \t]*(?:\r?\n|$)/, "")
      .split(/\r?\n/).map(line => line.split("%%", 1)[0].trim()).filter(Boolean);
    if (!/^erDiagram\b/.test(lines[0])) return;
    const colors = declarations => {
      const result = {};
      for (const part of declarations.split(/[,;]/)) {
        const match = /^(fill|stroke|color)\s*:\s*(#[\da-f]{3}(?:[\da-f]{3})?)$/i.exec(part.trim());
        if (!match) continue;
        const key = match[1].toLowerCase();
        result[key === "stroke" ? "color" : key === "color" ? "textColor" : "fill"] = match[2];
      }
      return result;
    };
    const classes = new Map(), assigned = new Map(), inline = new Map();
    for (const line of lines) {
      const rule = /^(classDef|class|style)\s+([\w$,-]+)\s+(.+)$/.exec(line);
      if (!rule) continue;
      const [, kind, ids, value] = rule;
      const paint = kind === "class" ? null : colors(value);
      for (const id of ids.split(",")) {
        if (kind === "classDef") classes.set(id, paint);
        else if (kind === "class") assigned.set(id, value.replace(/;$/, "").trim());
        else inline.set(id, { ...inline.get(id), ...paint });
      }
    }
    const entities = new Map(nodes.map(node => [node.id, node]));
    const lanes = new Map();
    for (const line of source.split(/\r?\n/)) {
      const match = /^\s*%%\s*@gx\s+(\S+)\s+(\{.*\})\s*$/.exec(line);
      if (!match) continue;
      const entity = entities.get(match[1]);
      if (!entity) continue;
      let lane;
      try { lane = JSON.parse(match[2])?.lane; } catch { continue; }
      if (typeof lane !== "string" || !/^[A-Za-z][\w-]{0,63}$/.test(lane) || entities.has(lane)) continue;
      entity.lane = lane;
      lanes.set(lane, { id: lane, label: lane });
    }
    if (lanes.size) {
      spec.lanes = [...lanes.values()];
      if (spec.initialDepth === 0) spec.initialDepth = 1;
    }
    for (const node of nodes) {
      const group = assigned.get(node.id) ?? "default";
      Object.assign(node, classes.get(group), inline.get(node.id));
    }
  };
  // Mermaid source is converted here, inside the sandbox, by the bundled GraphX converter.
  // Node links (Mermaid click/link URLs) and generated member HTML are dropped: graph
  // content never supplies external links or markup. Class and ER members stay as rows.
  const MAX_MERMAID_CHARS = 48 * 1024;
  const fromMermaid = (source, title) => {
    if (typeof source !== "string" || !source.trim() || source.length > MAX_MERMAID_CHARS) throw Error("mermaid");
    const result = GraphX.fromMermaid(source, { lang: "en" });
    const spec = result.spec;
    applyErStyles(source, spec);
    for (const node of spec.nodes) { delete node.links; delete node.details_html; }
    if (typeof title === "string" && title.trim() && spec.title === "Diagram") spec.title = title.slice(0, 80);
    const warnings = (Array.isArray(result.warnings) ? result.warnings : []).slice(0, 20).map(item => String(item).slice(0, 200));
    return { spec, warnings };
  };
  // PlantUML is converted the same way, by the bundled GraphX converter (GraphX 1.9).
  const fromPlantUML = (source, title) => {
    if (typeof GraphX.fromPlantUML !== "function") throw Error("plantuml");
    if (typeof source !== "string" || !source.trim() || source.length > MAX_MERMAID_CHARS) throw Error("plantuml");
    const result = GraphX.fromPlantUML(source, { lang: "en" });
    const spec = result.spec;
    for (const node of spec.nodes) { delete node.links; delete node.details_html; }
    if (typeof title === "string" && title.trim() && spec.title === "Diagram") spec.title = title.slice(0, 80);
    const warnings = (Array.isArray(result.warnings) ? result.warnings : []).slice(0, 20).map(item => String(item).slice(0, 200));
    return { spec, warnings };
  };
  // The editor asks for a conversion without drawing it: the parent stores the result as JSON.
  const convert = data => {
    const requestId = data.requestId;
    if (typeof requestId !== "string" || !/^[a-zA-Z0-9-]{1,64}$/.test(requestId)) return;
    const plantuml = data.format === "plantuml";
    try {
      const { spec, warnings } = plantuml ? fromPlantUML(data.source, data.title) : fromMermaid(data.source, data.title);
      reply("terax:graphx:converted", { requestId, spec, warnings });
    } catch (error) {
      const known = error?.name === "MermaidError" || error?.name === "PlantUMLError";
      const message = known ? String(error.message).slice(0, 300)
        : error?.message === "plantuml" && typeof GraphX.fromPlantUML !== "function" ? "This GraphX engine has no PlantUML converter."
        : plantuml ? "This PlantUML source could not be converted." : "This Mermaid source could not be converted.";
      reply("terax:graphx:convert-error", { requestId, message });
    }
  };
  // A drawing asks for GraphX's own layout of a spec. The spec is mounted off screen
  // with links and markup removed, and only ids and numbers go back to the parent.
  const MAX_LAYOUT_CHARS = 256 * 1024, LAYOUT_TIMEOUT_MS = 12000;
  const FORBIDDEN = /^(?:links|url|href|src|srcdoc|on[a-z]+)$|_html$/i;
  const scrub = (value, depth) => {
    if (depth > 12) return undefined;
    if (Array.isArray(value)) return value.slice(0, 1000).map(item => scrub(item, depth + 1));
    if (value && typeof value === "object") {
      const out = {};
      for (const [key, item] of Object.entries(value)) if (!FORBIDDEN.test(key)) out[key] = scrub(item, depth + 1);
      return out;
    }
    return typeof value === "string" ? value.slice(0, 4000) : value;
  };
  const layout = async data => {
    const requestId = data.requestId;
    if (typeof requestId !== "string" || !/^[a-zA-Z0-9-]{1,64}$/.test(requestId)) return;
    let box = null, mounted = null, timer = 0;
    try {
      if (typeof data.spec !== "string" || data.spec.length > MAX_LAYOUT_CHARS) throw Error("size");
      const spec = scrub(JSON.parse(data.spec), 0);
      const nodes = spec && Array.isArray(spec.nodes) ? spec.nodes : [];
      if (nodes.length < 1 || nodes.length > 300 || (spec.edges !== undefined && (!Array.isArray(spec.edges) || spec.edges.length > 800))) throw Error("spec");
      for (const key of ["tour", "collapsed", "focus", "initialView", "flows", "timeline"]) delete spec[key];
      spec.initialDepth = 16;
      spec.fx = false;
      const ids = new Set(nodes.map(node => node && node.id).filter(id => typeof id === "string"));
      GraphX.injectCSS();
      for (const style of document.querySelectorAll("head style")) authorizeEngineHeadStyle(style);
      box = document.createElement("div");
      box.style.cssText = "position:fixed;left:-20000px;top:0;width:1600px;height:1000px;overflow:hidden";
      document.body.appendChild(box);
      mounted = GraphX.mount(box, spec, { height: 1000, lang: "en", fx: false });
      for (const style of box.querySelectorAll("style")) authorizeEngineStyle(style);
      await Promise.race([mounted.ready, new Promise((_, reject) => { timer = setTimeout(() => reject(Error("timeout")), LAYOUT_TIMEOUT_MS); })]);
      const round = value => Math.round(value * 10) / 10;
      const boxes = [];
      for (const [id, rect] of mounted.state.rects) {
        if (!ids.has(id) || !rect) continue;
        const numbers = [rect.x, rect.y, rect.w, rect.h].map(Number);
        if (!numbers.every(Number.isFinite)) continue;
        boxes.push({ id, x: round(numbers[0]), y: round(numbers[1]), w: round(numbers[2]), h: round(numbers[3]) });
        if (boxes.length >= 400) break;
      }
      reply("terax:graphx:laid-out", { requestId, boxes, direction: mounted.state.dir === "down" ? "down" : "right" });
    } catch {
      reply("terax:graphx:layout-error", { requestId });
    } finally {
      clearTimeout(timer);
      try { mounted?.destroy(); } catch {}
      box?.remove();
    }
  };
  const cancelCapture = () => { capture?.cancel(); capture = null; };
  // Geometry is already on the SVG elements. Inlining all WebKit layout
  // properties per path exhausts the snapshot budget on ordinary ER diagrams.
  const svgPaint = [
    "display", "visibility", "opacity", "overflow", "color", "fill", "fill-opacity", "fill-rule",
    "stroke", "stroke-opacity", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit",
    "stroke-dasharray", "stroke-dashoffset", "paint-order", "vector-effect", "shape-rendering",
    "font-family", "font-size", "font-weight", "font-style", "font-variant", "letter-spacing",
    "text-anchor", "text-decoration", "text-rendering", "dominant-baseline", "alignment-baseline",
    "white-space", "transform", "transform-origin", "transform-box", "clip-path", "clip-rule",
    "filter", "mask", "marker-start", "marker-mid", "marker-end", "stop-color", "stop-opacity",
  ];
  async function snapshot(requestId) {
    if (!rendered || capture || typeof requestId !== "string" || !/^[a-zA-Z0-9-]{1,64}$/.test(requestId)) {
      reply("terax:graphx:capture-error", { requestId, reason: rendered ? "busy" : "layout" }); return;
    }
    const own = generation, width = innerWidth, height = innerHeight;
    let image = null, canvas = null, stopped = false;
    const task = { requestId, cancel() { stopped = true; if (image) { image.src = ""; image.onerror?.(); } } };
    capture = task;
    try {
      if (width < 1 || height < 1 || width > 7680 || height > 4320 || width * height > 16777216) throw Error("size");
      const clone = host.cloneNode(true);
      const sources = [host, ...host.querySelectorAll("*")], clones = [clone, ...clone.querySelectorAll("*")];
      if (sources.length > 12000) throw Error("nodes");
      let styleBytes = 0;
      for (let i = 0; i < sources.length; i++) {
        const source = sources[i], target = clones[i], style = getComputedStyle(source);
        let css = "";
        const properties = source instanceof SVGElement && source.ownerSVGElement ? svgPaint : style;
        for (let j = 0; j < properties.length; j++) {
          const property = properties[j];
          if (property === "cursor" || property === "pointer-events" || property.startsWith("--")) continue;
          const value = style.getPropertyValue(property);
          if (value) css += property + ":" + value + ";";
        }
        styleBytes += css.length;
        if (styleBytes > 6 * 1024 * 1024) throw Error("styles");
        target.setAttribute("style", css);
        target.removeAttribute("class");
        if (source instanceof HTMLInputElement) target.setAttribute("value", source.value);
        if (source instanceof HTMLTextAreaElement) target.textContent = source.value;
      }
      clone.style.cssText += ";margin:0;position:relative;inset:auto;transform:none;width:" + width + "px;height:" + height + "px;overflow:hidden;";
      const markup = new XMLSerializer().serializeToString(clone);
      if (markup.length > 8 * 1024 * 1024) throw Error("markup");
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '"><foreignObject width="100%" height="100%">' + markup + '</foreignObject></svg>';
      image = new Image();
      await new Promise((resolve, reject) => {
        image.onload = resolve; image.onerror = () => reject(Error("image"));
        image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
      });
      if (stopped || generation !== own || width !== innerWidth || height !== innerHeight) throw Error("retired");
      canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw Error("canvas");
      context.drawImage(image, 0, 0);
      const png = canvas.toDataURL("image/png");
      if (png.length > 12 * 1024 * 1024) throw Error("bytes");
      reply("terax:graphx:captured", { requestId, png, width, height, receipt: receipt() });
    } catch (error) {
      const known = ["size", "nodes", "styles", "markup", "image", "retired", "canvas", "bytes"];
      const reason = known.includes(error?.message) ? error.message : "snapshot";
      if (!stopped && generation === own) reply("terax:graphx:capture-error", { requestId, reason });
    } finally {
      if (image) { image.onload = null; image.onerror = null; image.src = ""; }
      if (canvas) canvas.width = canvas.height = 0;
      if (capture === task) capture = null;
    }
  }
  addEventListener("message", async event => {
    if (event.source !== parent || event.data?.token !== token) return;
    const data = event.data;
    if (data.type === "terax:graphx:hello") { reply("terax:graphx:ready"); return; }
    if (data.type === "terax:graphx:convert") { convert(data); return; }
    if (data.type === "terax:graphx:layout") { void layout(data); return; }
    if (owner && data.documentId === owner.documentId && data.revision === owner.revision) {
      if (data.type === "terax:graphx:capture") { void snapshot(data.requestId); return; }
      if (data.type === "terax:graphx:cancel-capture") { if (capture?.requestId === data.requestId) cancelCapture(); return; }
    }
    if (data.type !== "terax:graphx:render" || graph || typeof data.documentId !== "string" || data.documentId.length > 64 || !Number.isSafeInteger(data.revision)) return;
    owner = { documentId: data.documentId, revision: data.revision };
    const own = ++generation;
    const mermaid = typeof data.mermaid === "string";
    let spec = data.spec, warnings = [];
    if (mermaid) {
      try {
        ({ spec, warnings } = fromMermaid(data.mermaid, data.title));
      } catch (error) {
        const message = error?.name === "MermaidError" ? String(error.message).slice(0, 300) : "This Mermaid source could not be converted.";
        status.hidden = false;
        status.textContent = "GraphX cannot draw this Mermaid diagram.";
        reply("terax:graphx:error", { reason: "mermaid", message });
        return;
      }
    }
    try {
      if (spec.tour) spec.tour.steps = spec.tour.steps.map(step => ({ ...step, body_html: escape(step.body || "") }));
      document.documentElement.dataset.theme = data.theme === "dark" ? "dark" : "light";
      GraphX.injectCSS();
      for (const style of document.querySelectorAll("head style")) authorizeEngineHeadStyle(style);
      graph = GraphX.mount(host, spec, { height: Math.max(180, innerHeight), lang: spec.lang || "en" });
      for (const style of host.querySelectorAll("style")) authorizeEngineStyle(style);
      status.hidden = true;
      await graph.ready;
      if (generation === own) {
        const geometry = receipt();
        rendered = true;
        reply("terax:graphx:rendered", mermaid ? { receipt: geometry, warnings } : { receipt: geometry });
      }
    } catch (error) {
      if (generation !== own) return;
      status.hidden = false;
      const reason = error?.message === "styles" ? "styles" : "layout";
      status.textContent = reason === "styles" ? "Graph styles are unavailable. Reopen this tab." : mermaid ? "Graph layout failed. Edit the Mermaid source." : "Graph layout failed. Edit the JSON and apply again.";
      reply("terax:graphx:error", { reason });
    }
  });
  new ResizeObserver(() => host.style.setProperty("--gx-h", Math.max(180, innerHeight) + "px")).observe(document.body);
  addEventListener("pagehide", () => { generation++; rendered = false; cancelCapture(); graph?.destroy(); });
  reply("terax:graphx:ready");
})();
