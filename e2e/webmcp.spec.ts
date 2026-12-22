import { test, expect, type Page } from "@playwright/test";

/** An AI agent in the browser uses the page through WebMCP tools instead of clicks. */
type Registered = { name: string; run: (input: unknown) => Promise<any> };

async function call(page: Page, name: string, input: unknown = {}) {
  return page.evaluate(
    ([name, input]) =>
      (window as any).agentTools
        .find((t: Registered) => t.name === name)
        .run(input),
    [name, input] as const,
  );
}

for (const api of ["toolManager", "modelContext"] as const)
  test(`an agent reads the graph and reviews a file through ${api}`, async ({
    page,
    request,
  }) => {
    await request.put("/api/reviews/demo/progress", { data: { files: [] } });
    await page.addInitScript((api) => {
      const tools: unknown[] = ((window as any).agentTools = []);
      const registry = {
        registerTool: async (tool: any) => {
          tools.push({ name: tool.name, run: tool.execute });
        },
      };
      // toolManager is the current draft, document.modelContext is what Chromium 158 ships.
      Object.defineProperty(api === "toolManager" ? window : document, api, {
        value: registry,
        configurable: true,
      });
    }, api);
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Give saved articles a home" }),
    ).toBeVisible();
    const graph = await call(page, "get_change_graph");
    expect(graph.nodes).toHaveLength(13);
    expect(graph.features).toHaveLength(4);
    const file = await call(page, "read_file_change", { path: "api/app.py" });
    expect(file.patch).toContain("collections.router");
    // The person sees what the agent is reading.
    await expect(
      page.getByRole("complementary", { name: "Selected file" }),
    ).toContainText("app.py");
    await call(page, "mark_file_reviewed", { path: "api/app.py" });
    await expect(page.getByText("1 of 13 files reviewed")).toBeVisible();
    await expect(
      call(page, "read_file_change", { path: "nope.py" }),
    ).rejects.toThrow("nope.py is not a changed file");
  });

test("a browser with WebMCP registers the tools for real", async ({
  playwright,
  baseURL,
}) => {
  const browser = await playwright.chromium.launch({
    args: ["--enable-features=WebMCPTesting,WebMCP"],
  });
  try {
    const page = await browser.newPage();
    await page.goto(baseURL!);
    await expect(
      page.getByRole("heading", { name: "Give saved articles a home" }),
    ).toBeVisible();
    const names = await page.evaluate(async () => {
      const context =
        (document as any).modelContext ?? (navigator as any).modelContext;
      const testing = (navigator as any).modelContextTesting ?? context;
      const tools = await (testing?.listTools?.() ?? testing?.getTools?.());
      return tools?.map((t: { name: string }) => t.name) ?? null;
    });
    test.skip(names === null, "This Chromium has no way to list WebMCP tools.");
    expect(names.sort()).toEqual([
      "get_change_graph",
      "mark_file_reviewed",
      "open_pull_request",
      "read_file_change",
    ]);
  } finally {
    await browser.close();
  }
});
