import { describe, expect, it } from "vitest";
import { parseMarkdownTokens, renderMarkdownToFragment } from "../web/src/ui/markdown.js";

describe("markdown", () => {
  it("parses code fences, bold, inline code, and safe vs unsafe links", () => {
    const tokens = parseMarkdownTokens(
      "Hello **world** and `npm test` [ok](https://example.com) [bad](javascript:alert(1))\n```ts\nconst x = 1;\n```"
    );

    expect(tokens.some((t) => t.type === "code_block" && t.text.includes("const x = 1;"))).toBe(true);
    const inline = tokens.find((t) => t.type === "paragraph");
    expect(inline?.type === "paragraph" && inline.runs.some((r) => r.type === "link" && r.href === "https://example.com")).toBe(true);
    // javascript: link MUST be downgraded to plain text, never a link
    expect(inline?.type === "paragraph" && inline.runs.some((r) => r.type === "link" && r.href.startsWith("javascript:"))).toBe(false);
  });

  it("renders inert text for raw HTML script tags using textContent without innerHTML", () => {
    // Minimal real DOM factory for Node test
    const makeEl = (tag: string) => {
      const el: any = {
        tagName: tag.toUpperCase(),
        children: [] as any[],
        attrs: {} as Record<string, string>,
        textContent: "",
        setAttribute(k: string, v: string) {
          this.attrs[k] = v;
        },
        appendChild(child: any) {
          this.children.push(child);
          return child;
        },
      };
      return el;
    };
    const fakeDoc = {
      createDocumentFragment: () => makeEl("fragment"),
      createElement: (tag: string) => makeEl(tag),
      createTextNode: (text: string) => ({ nodeType: 3, textContent: text }),
    } as unknown as Document;

    const frag = renderMarkdownToFragment(
      fakeDoc,
      '<script>alert("xss")</script>'
    ) as any;

    const p = frag.children[0];
    expect(p.tagName).toBe("P");
    expect(p.children.some((c: any) => c.tagName === "SCRIPT")).toBe(false);
    expect(p.children[0].textContent).toContain('<script>alert("xss")</script>');
  });
});
