export type InlineRun =
  | { type: "text"; text: string }
  | { type: "bold"; text: string }
  | { type: "italic"; text: string }
  | { type: "code"; text: string }
  | { type: "link"; text: string; href: string };

export type MarkdownBlock =
  | { type: "paragraph"; runs: InlineRun[] }
  | { type: "list"; items: InlineRun[][] }
  | { type: "code_block"; lang: string; text: string };

function isSafeHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

export function parseInlineRuns(text: string): InlineRun[] {
  const runs: InlineRun[] = [];
  const pattern =
    /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      runs.push({ type: "text", text: text.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      runs.push({ type: "code", text: token.slice(1, -1) });
    } else if (token.startsWith("**") && token.endsWith("**")) {
      runs.push({ type: "bold", text: token.slice(2, -2) });
    } else if (token.startsWith("*") && token.endsWith("*")) {
      runs.push({ type: "italic", text: token.slice(1, -1) });
    } else if (token.startsWith("[")) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch && isSafeHttpUrl(linkMatch[2].trim())) {
        runs.push({
          type: "link",
          text: linkMatch[1],
          href: linkMatch[2].trim(),
        });
      } else {
        runs.push({ type: "text", text: token });
      }
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    runs.push({ type: "text", text: text.slice(lastIndex) });
  }
  return runs;
}

export function parseMarkdownTokens(markdown: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const lines = markdown.split(/\r?\n/);
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim().startsWith("```")) {
      const lang = line.trim().slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      blocks.push({ type: "code_block", lang, text: codeLines.join("\n") });
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items: InlineRun[][] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\s*[-*]\s+/, "");
        items.push(parseInlineRuns(content));
        i++;
      }
      blocks.push({ type: "list", items });
      continue;
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("```") &&
      !/^\s*[-*]\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push({
      type: "paragraph",
      runs: parseInlineRuns(paraLines.join(" ")),
    });
  }

  return blocks;
}

function appendRuns(doc: Document, parent: HTMLElement, runs: InlineRun[]): void {
  for (const run of runs) {
    switch (run.type) {
      case "text":
        parent.appendChild(doc.createTextNode(run.text));
        break;
      case "bold": {
        const el = doc.createElement("strong");
        el.textContent = run.text;
        parent.appendChild(el);
        break;
      }
      case "italic": {
        const el = doc.createElement("em");
        el.textContent = run.text;
        parent.appendChild(el);
        break;
      }
      case "code": {
        const el = doc.createElement("code");
        el.textContent = run.text;
        parent.appendChild(el);
        break;
      }
      case "link": {
        const a = doc.createElement("a");
        a.setAttribute("href", run.href);
        a.setAttribute("target", "_blank");
        a.setAttribute("rel", "noopener noreferrer");
        a.textContent = run.text;
        parent.appendChild(a);
        break;
      }
    }
  }
}

export function renderMarkdownToFragment(
  doc: Document,
  markdown: string
): DocumentFragment {
  const frag = doc.createDocumentFragment();
  const blocks = parseMarkdownTokens(markdown);

  for (const block of blocks) {
    if (block.type === "paragraph") {
      const p = doc.createElement("p");
      appendRuns(doc, p, block.runs);
      frag.appendChild(p);
    } else if (block.type === "list") {
      const ul = doc.createElement("ul");
      for (const item of block.items) {
        const li = doc.createElement("li");
        appendRuns(doc, li, item);
        ul.appendChild(li);
      }
      frag.appendChild(ul);
    } else if (block.type === "code_block") {
      const pre = doc.createElement("pre");
      pre.setAttribute("role", "region");
      pre.setAttribute("tabindex", "0");
      pre.setAttribute("aria-label", block.lang ? `${block.lang} code` : "Code block");
      const code = doc.createElement("code");
      if (block.lang) {
        code.setAttribute("class", `language-${block.lang}`);
      }
      code.textContent = block.text;
      pre.appendChild(code);
      frag.appendChild(pre);
    }
  }

  return frag;
}
