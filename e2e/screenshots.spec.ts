import { test, expect } from "@playwright/test";

/** Regenerates the README images in docs/screenshots. */
const shot = (name: string) => `docs/screenshots/${name}.png`;

test.use({ viewport: { width: 1440, height: 900 } });

test("README screenshots", async ({ page, request }) => {
  const { files } = await (await request.get("/api/demo")).json();
  const reviewed = [
    "db/models/collection.py",
    "db/migrations/014_collections.sql",
    "api/services/collections.py",
  ];
  expect(files.map((f: { path: string }) => f.path)).toEqual(
    expect.arrayContaining(reviewed),
  );
  await request.put("/api/reviews/demo/progress", {
    data: { files: reviewed },
  });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByText("3 of 13")).toBeVisible();
  await page.screenshot({ path: shot("overview") });

  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page.getByRole("group", { name: "Change graph" })).toBeVisible();
  await page.waitForTimeout(300); // Let the graph fit its canvas.
  await page.screenshot({ path: shot("graph") });

  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await page
    .getByRole("button", { name: /^api\/routes\/collections.py/ })
    .click();
  await expect(page.getByRole("table")).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: shot("file-dark") });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await page.screenshot({ path: shot("mobile") });
  await request.put("/api/reviews/demo/progress", { data: { files: [] } });
});
