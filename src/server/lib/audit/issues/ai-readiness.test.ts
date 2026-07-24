import { describe, expect, it } from "vitest";
import {
  checkAiCrawlerAccess,
  checkLlmsTxt,
  checkMarkdownAlternates,
  findLlmsTxtStructureProblem,
} from "@/server/lib/audit/issues/ai-readiness";

const ORIGIN = "https://example.com";

describe("checkAiCrawlerAccess", () => {
  it("reports nothing when robots.txt is missing", () => {
    expect(checkAiCrawlerAccess(ORIGIN, null)).toEqual([]);
  });

  it("reports nothing when robots.txt allows everyone", () => {
    expect(checkAiCrawlerAccess(ORIGIN, "User-agent: *\nAllow: /\n")).toEqual(
      [],
    );
  });

  it("groups specifically blocked agents by purpose", () => {
    const robots = [
      "User-agent: GPTBot",
      "Disallow: /",
      "",
      "User-agent: ClaudeBot",
      "Disallow: /",
      "",
      "User-agent: PerplexityBot",
      "Disallow: /",
      "",
      "User-agent: ChatGPT-User",
      "Disallow: /",
      "",
      "User-agent: *",
      "Allow: /",
    ].join("\n");

    const issues = checkAiCrawlerAccess(ORIGIN, robots);
    const byType = new Map(issues.map((issue) => [issue.issueType, issue]));

    expect(byType.size).toBe(3);
    expect(
      byType.get("ai-training-crawlers-blocked")?.details?.blockedAgents,
    ).toEqual([
      { name: "GPTBot", vendor: "OpenAI" },
      { name: "ClaudeBot", vendor: "Anthropic" },
    ]);
    expect(
      byType.get("ai-search-crawlers-blocked")?.details?.blockedAgents,
    ).toEqual([{ name: "PerplexityBot", vendor: "Perplexity" }]);
    expect(
      byType.get("ai-user-fetchers-blocked")?.details?.blockedAgents,
    ).toEqual([{ name: "ChatGPT-User", vendor: "OpenAI" }]);
  });

  it("anchors issues to robots.txt with no page id and a stable dedupe key", () => {
    const robots = "User-agent: GPTBot\nDisallow: /\n";
    const [issue] = checkAiCrawlerAccess(ORIGIN, robots);
    expect(issue.pageId).toBeNull();
    expect(issue.pageUrl).toBe(`${ORIGIN}/robots.txt`);
    expect(issue.dedupeKey).toBe("training");
  });

  it("stays silent when the whole site is closed to the generic agent", () => {
    // Blocking everyone is a site-wide choice, not an AI-specific signal.
    const robots = "User-agent: *\nDisallow: /\n";
    expect(checkAiCrawlerAccess(ORIGIN, robots)).toEqual([]);
  });

  it("ignores agents only blocked from subpaths", () => {
    const robots = "User-agent: GPTBot\nDisallow: /private/\n";
    expect(checkAiCrawlerAccess(ORIGIN, robots)).toEqual([]);
  });
});

describe("findLlmsTxtStructureProblem", () => {
  it("accepts a minimal spec-compliant file", () => {
    expect(findLlmsTxtStructureProblem("# Example Corp\n")).toBeNull();
  });

  it("accepts a full file with summary and sections", () => {
    const text = [
      "# Example Corp",
      "",
      "> Example Corp makes examples.",
      "",
      "## Docs",
      "",
      "- [Getting started](https://example.com/docs/start): the basics",
    ].join("\n");
    expect(findLlmsTxtStructureProblem(text)).toBeNull();
  });

  it("tolerates leading blank lines before the H1", () => {
    expect(findLlmsTxtStructureProblem("\n\n# Example Corp\n")).toBeNull();
  });

  it("flags an empty file", () => {
    expect(findLlmsTxtStructureProblem("  \n\n")).toBe("file-empty");
  });

  it("flags a file that does not start with an H1", () => {
    expect(findLlmsTxtStructureProblem("Example Corp\n## Docs\n")).toBe(
      "missing-h1-title",
    );
  });

  it("does not mistake an H2 for the required H1", () => {
    expect(findLlmsTxtStructureProblem("## Docs\n")).toBe("missing-h1-title");
  });
});

describe("checkLlmsTxt", () => {
  it("reports missing-llms-txt when the file is absent", () => {
    const issues = checkLlmsTxt(ORIGIN, { status: "missing" });
    expect(issues).toEqual([
      {
        issueType: "missing-llms-txt",
        pageId: null,
        pageUrl: `${ORIGIN}/llms.txt`,
      },
    ]);
  });

  it("stays silent when the fetch failed", () => {
    expect(checkLlmsTxt(ORIGIN, { status: "unreachable" })).toEqual([]);
  });

  it("reports nothing for a valid file", () => {
    expect(
      checkLlmsTxt(ORIGIN, { status: "found", text: "# Example Corp\n" }),
    ).toEqual([]);
  });

  it("reports llms-txt-invalid with the specific problem", () => {
    const issues = checkLlmsTxt(ORIGIN, {
      status: "found",
      text: "just some text\n",
    });
    expect(issues).toEqual([
      {
        issueType: "llms-txt-invalid",
        pageId: null,
        pageUrl: `${ORIGIN}/llms.txt`,
        details: { problem: "missing-h1-title" },
      },
    ]);
  });
});

describe("checkMarkdownAlternates", () => {
  it("reports nothing when the crawl found no pages", () => {
    expect(checkMarkdownAlternates({ origin: ORIGIN, pages: [] })).toEqual([]);
  });

  it("reports nothing when at least one page advertises a Markdown alternate", () => {
    const issues = checkMarkdownAlternates({
      origin: ORIGIN,
      pages: [{ hasMarkdownAlternate: false }, { hasMarkdownAlternate: true }],
    });
    expect(issues).toEqual([]);
  });

  it("reports no-markdown-alternates anchored to the site root when none do", () => {
    const issues = checkMarkdownAlternates({
      origin: ORIGIN,
      pages: [{ hasMarkdownAlternate: false }, { hasMarkdownAlternate: false }],
    });
    expect(issues).toEqual([
      {
        issueType: "no-markdown-alternates",
        pageId: null,
        pageUrl: `${ORIGIN}/`,
      },
    ]);
  });
});
