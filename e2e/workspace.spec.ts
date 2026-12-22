import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const TITLE = "Give saved articles a home";
const graph = (page: Page) => page.getByRole("group", { name: "Change graph" });
const panel = (page: Page) =>
  page.getByRole("complementary", { name: "Selected file" });
const card = (page: Page, name: string | RegExp) =>
  graph(page).getByRole("button", { name });
const screen = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Screens" })
    .getByRole("button", { name, exact: true });
const accessible = async (page: Page) =>
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);

let failures: string[];
test.beforeEach(async ({ page, request }) => {
  failures = [];
  page.on("pageerror", (e) => failures.push(e.message));
  await request.put("/api/reviews/demo/progress", { data: { files: [] } });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: TITLE })).toBeVisible();
});
test.afterEach(() => expect(failures).toEqual([]));

test("the overview charts lead straight to the files", async ({ page }) => {
  await expect(page.getByText("0 of 13")).toBeVisible();
  const biggest = page.getByRole("region", { name: "Biggest changes" });
  await expect(biggest.getByRole("listitem")).toHaveCount(8);
  await expect(biggest.getByRole("listitem").first()).toContainText("+56");
  await expect(
    page.getByRole("region", { name: "Where it lands" }),
  ).toContainText("Interface");
  await expect(
    page.getByRole("region", { name: "Worth a closer look" }),
  ).toContainText("Changes the database schema");
  await biggest.getByRole("button").first().click();
  await expect(panel(page)).toContainText("api/services");
  await screen(page, "Overview").click();
  await page.getByRole("button", { name: /Create a collection/ }).click();
  await expect(graph(page)).toBeVisible();
});

test("the graph shows every changed file and follows the links between them", async ({
  page,
}) => {
  await screen(page, "Review").click();
  await expect(
    graph(page).getByRole("button", { name: /, (Added|Modified|Deleted)/ }),
  ).toHaveCount(13);
  await card(page, "api/routes/collections.py, Added").click();
  await expect(
    page.getByRole("table", { name: "Diff for api/routes/collections.py" }),
  ).toBeVisible();
  // Each link says why it exists.
  await expect(
    graph(page).getByText("POST /collections").first(),
  ).toBeVisible();
  const usedBy = panel(page).getByRole("group", { name: "Used by" });
  await usedBy.getByRole("button", { name: "useCollections.ts" }).click();
  await expect(
    panel(page).getByRole("heading", { name: /useCollections.ts/ }),
  ).toBeVisible();
  await expect(
    card(page, "web/hooks/useCollections.ts, Added"),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    card(page, "web/components/LegacySave.tsx, Deleted"),
  ).toHaveClass(/faded/);
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  // Unchanged files stay hidden until asked for.
  await expect(
    graph(page).getByTitle("web/lib/api.ts (not changed)"),
  ).toHaveCount(0);
  await page
    .getByRole("checkbox", { name: /unchanged files they use/ })
    .check();
  await expect(
    graph(page).getByTitle("web/lib/api.ts (not changed)"),
  ).toBeVisible();
});

test("a file can be dragged, and choosing a feature dims the rest", async ({
  page,
}) => {
  await screen(page, "Review").click();
  const node = card(page, "db/migrations/014_collections.sql, Added");
  await expect(node).toBeInViewport();
  await page.waitForTimeout(200); // The first fit runs just after the graph appears.
  const before = (await node.boundingBox())!;
  await page.mouse.move(before.x + 40, before.y + 12);
  await page.mouse.down();
  await page.mouse.move(before.x + 140, before.y - 60, { steps: 6 });
  await page.mouse.up();
  const after = (await node.boundingBox())!;
  expect(after.x - before.x).toBeGreaterThan(60);
  await page
    .getByRole("button", { name: "Close file" })
    .click({ timeout: 1000 })
    .catch(() => {});
  await page
    .getByRole("complementary", { name: "Features" })
    .getByRole("button", { name: /Save articles to collections/ })
    .click();
  await expect(node).toHaveClass(/faded/);
  await expect(card(page, /SaveButton.tsx/)).not.toHaveClass(/faded/);
});

test("the keyboard walks through files in reading order and progress is kept", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Start reviewing" }).click();
  const heading = panel(page).getByRole("heading");
  // Data first, then the service that uses it. Tests come last.
  await expect(heading).toContainText("collection.py");
  await expect(panel(page)).toContainText("1 of 13");
  await page.keyboard.press("j");
  await expect(heading).toContainText("api/services");
  await page.keyboard.press("k");
  await page.keyboard.press("r");
  // Marking a file moves on to the next one.
  await expect(heading).toContainText("api/services");
  await expect(
    card(page, /db\/models\/collection.py, Added, reviewed/),
  ).toBeVisible();
  await expect(page.getByText("1 of 13 files reviewed")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();
  await expect(page.getByText("1 of 13")).toBeVisible();
});

test("finishing the last file celebrates and returns to the overview", async ({
  page,
  request,
}) => {
  const { files } = await (await request.get("/api/demo")).json();
  const paths = files.map((f: { path: string }) => f.path);
  await request.put("/api/reviews/demo/progress", {
    data: { files: paths.filter((p: string) => p !== "api/app.py") },
  });
  await page.reload();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(panel(page).getByRole("heading")).toContainText("app.py");
  await panel(page)
    .getByRole("button", { name: /Mark reviewed/ })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Every file is reviewed",
  );
  await expect(page.getByText("13 of 13")).toBeVisible();
});

test("the diff shows comments in place, both sides, and the feature of each part", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Start reviewing" }).click();
  await page
    .getByRole("complementary", { name: "Features" })
    .getByRole("button", { name: "app.py", exact: true })
    .click();
  // This file belongs to two features, so each part of the diff names its own.
  await expect(panel(page)).toContainText("Create a collection");
  await expect(panel(page)).toContainText("Retire the local save button");
  await expect(panel(page)).toContainText("legacy sav");
  await panel(page)
    .getByRole("button", { name: "Widen, side by side" })
    .click();
  await expect(
    page.getByRole("table", { name: "Side-by-side diff for api/app.py" }),
  ).toBeVisible();
  await panel(page).getByRole("button", { name: "Show the graph" }).click();
  await expect(graph(page)).toBeVisible();
});

test("comments render Markdown without running anything", async ({ page }) => {
  await page.getByText(/^Discussion \(/).click();
  await page.getByText("Automated comment").click();
  const overview = page.locator("#content");
  await expect(
    overview.getByRole("cell", { name: "reading-room" }),
  ).toBeVisible();
  await expect(
    overview.getByRole("link", { name: "Open preview" }),
  ).toHaveAttribute("href", "https://preview.example.com/");
  await expect(overview).not.toContainText("eyJoaWRk");
  await expect(overview).not.toContainText("alert(1)");
  await expect(overview.locator("script")).toHaveCount(0);
});

test("a pull request opens from its link, and errors say what to do", async ({
  page,
}) => {
  await page.keyboard.press("/");
  const field = page.getByRole("textbox", { name: "Pull request link" });
  await expect(field).toBeFocused();
  await field.fill("https://example.com/unsafe");
  await field.press("Enter");
  await expect(page.getByRole("alert")).toContainText("Supported hosts");
  const review = await (await page.request.get("/api/demo")).json();
  review.id = "imported";
  review.title = "<script>window.injected=true</script>";
  await page.route("**/api/reviews", (route) =>
    route.fulfill({ json: review }),
  );
  await page.route("**/api/reviews/imported/progress", (route) =>
    route.fulfill({ json: { files: [] } }),
  );
  await field.fill("https://github.com/acme/app/pull/12");
  await field.press("Enter");
  await expect(page.getByRole("heading", { name: review.title })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(page.url()).toContain("#imported");
  expect(await page.evaluate(() => (window as any).injected)).toBeUndefined();
});

test("settings explain private access and the AI prompt is copied", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("dialog")).toContainText("GITHUB_TOKEN");
  await expect(page.getByRole("dialog")).toContainText("/mcp/");
  await accessible(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Copy AI prompt" }).click();
  await expect(page.getByRole("status")).toContainText("Prompt copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "get_change_graph",
  );
});

for (const theme of ["light", "dark"])
  test(`both screens are accessible in the ${theme} theme`, async ({
    page,
  }) => {
    if (theme === "dark")
      await page.getByRole("button", { name: "Switch to dark theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await accessible(page);
    await page.getByRole("button", { name: "Start reviewing" }).click();
    await expect(page.getByRole("table")).toBeVisible();
    await accessible(page);
  });

test("a phone shows one thing at a time without sideways scrolling", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fits = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
  expect(await fits()).toBe(true);
  await accessible(page);
  await page.getByRole("button", { name: "Start reviewing" }).click();
  await expect(page.getByRole("table")).toBeVisible();
  expect(await fits()).toBe(true);
  await accessible(page);
  await panel(page).getByRole("button", { name: "Close file" }).click();
  await expect(card(page, /db\/models\/collection.py/)).toBeInViewport();
});
