import { chooseWheelValue, durationWheel, expect, test } from "./fixtures.mjs";

test("creates, renames, loads, copies, and deletes named presets", async ({ page }) => {
  await page.goto("./#more");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const name = page.getByLabel("Timer name");
  const more = page.getByRole("link", { name: "More", exact: true });
  const savedTimer = (label) => page.getByRole("button", { name: new RegExp(`^${label} Tabata`) });

  await button("New timer").click();
  await page.getByLabel("Mode", { exact: true }).selectOption("tabata");
  await name.fill("  Speed work  ");
  await chooseWheelValue(durationWheel(page, "Prepare"), 0);
  await chooseWheelValue(durationWheel(page, "Work"), 15);
  await button("Save timer").click();
  await expect(savedTimer("Speed work")).toBeVisible();

  await button("Edit Speed work").click();
  await name.fill("Speed session");
  await button("Save timer").click();
  await savedTimer("Speed session").click();
  const activePreset = page.getByRole("heading", { name: "Speed session", exact: true });
  await expect(activePreset).toBeVisible();
  await expect(activePreset).not.toHaveClass(/visually-hidden/);
  await expect(page.locator("#phase-time")).toHaveText("00:15");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Speed session", exact: true })).toBeVisible();

  await button("Edit timer").click();
  await button("Save as new timer").click();
  await expect(name).toHaveValue("Speed session copy");
  await name.fill("Warmup");
  await button("Save timer").click();
  await expect(page.getByRole("heading", { name: "Warmup", exact: true })).toBeVisible();

  await more.click();
  await expect(savedTimer("Speed session")).toBeVisible();
  await button("Delete Warmup").click();
  const dialog = page.getByRole("dialog", { name: "Delete timer?" });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(savedTimer("Warmup")).toBeVisible();

  await button("Delete Warmup").click();
  await dialog.getByRole("button", { name: "Delete timer", exact: true }).click();
  await expect(savedTimer("Warmup")).toHaveCount(0);
  await page.getByRole("link", { name: "Tabata", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Tabata", exact: true })).toBeVisible();
  await expect(page.locator("#phase-time")).toHaveText("00:10");
});

test("chooses a saved timer from Ready and remembers recently selected timers", async ({ page }) => {
  await page.addInitScript(() => {
    const config = { prepare: 0, work: 30, rest: 10, rounds: 2, cooldown: 0 };
    localStorage.setItem("cadence:v1", JSON.stringify({
      presets: [
        { id: "hills", name: "Hill repeats", mode: "rounds", config },
        { id: "gym", name: "Gym intervals", mode: "rounds", config: { ...config, work: 45 } },
        { id: "tabata", name: "Tabata intervals", mode: "tabata", config },
      ],
    }));
  });
  await page.goto("./");
  const chooser = page.getByRole("button", { name: "Choose from saved timers" });
  const picker = page.getByRole("dialog", { name: "Saved timers" });
  const choice = (name) => picker.getByRole("button", { name, exact: true });

  await chooser.click();
  await expect(choice("Tabata intervals")).toHaveCount(0);
  await choice("Gym intervals").click();
  await expect(page.getByRole("heading", { name: "Gym intervals" })).toBeVisible();
  await expect(page.locator("#phase-time")).toHaveText("00:45");
  await chooser.click();
  await choice("Default Rounds").click();
  await chooser.click();
  await expect(picker.locator("ul button")).toHaveText(["Default Rounds", "Gym intervals", "Hill repeats"]);
  await expect(choice("Default Rounds")).toHaveAttribute("aria-current", "true");
  await choice("Cancel").click();
  await expect(chooser).toBeFocused();
});

test("guards dirty editor navigation and lets a clean editor close immediately", async ({ page }) => {
  await page.goto("./");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const tab = (name) => page.getByRole("link", { name, exact: true });
  const discard = page.getByRole("dialog", { name: "Discard timer changes?" });

  await button("Edit timer").click();
  await button("Back").click();
  await expect(button("Start")).toBeVisible();

  await tab("Tabata").click();
  await button("Edit timer").click();
  await chooseWheelValue(durationWheel(page, "Work"), 25);
  await button("Back").click();
  // Reopen before the browser dispatches the first dialog's close event.
  await discard.evaluate((dialog) => {
    dialog.querySelector('button[value="cancel"]').click();
    document.querySelector('[data-action="close-editor"]').click();
  });
  await discard.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator("#editor-total")).toHaveText("16:10");
  await page.evaluate(() => history.back());
  await expect(discard).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/#tabata$/);
  await expect(durationWheel(page, "Work")).toHaveAttribute("aria-valuenow", "25");

  await tab("Rounds").click();
  await discard.getByRole("button", { name: "Discard changes" }).click();
  await expect(button("Start")).toBeVisible();
  await tab("Tabata").click();
  await expect(page.locator("#workout-total")).toHaveText("14:10");
});

test("keeps the editor open for invalid work durations and whitespace-only names", async ({ page }) => {
  await page.goto("./#more");
  await page.getByRole("button", { name: "New timer" }).click();
  const save = page.getByRole("button", { name: "Save timer", exact: true });
  await page.getByLabel("Timer name").fill("   ");
  await save.click();
  await expect(page.getByText("Enter a name for this timer.")).toBeVisible();

  await page.getByLabel("Timer name").fill("Sprint");
  await chooseWheelValue(durationWheel(page, "Work", "minutes"), 0);
  await save.click();
  await expect(page.getByText("Set Work to at least one second.")).toBeVisible();
  await expect(page.locator("#editor-total")).toHaveText("—");
  await expect(page.locator("#editor-finish-time")).toBeHidden();

  await chooseWheelValue(durationWheel(page, "Work"), 1);
  await save.click();
  await expect(page.getByRole("button", { name: /^Sprint Rounds/ })).toBeVisible();
});

test("upgrades inherited defaults while preserving custom timings and starting new timers from factory values", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("cadence:v1", JSON.stringify({
      baseTimers: {
        rounds: { prepare: 0, work: 60, rest: 10, rounds: 8, cooldown: 10 },
        tabata: { prepare: 5, work: 45, rest: 15, rounds: 8, cycles: 3, cycleRest: 30, cooldown: 30 },
      },
    }));
  });
  await page.goto("./");
  await expect(page.locator("#workout-total")).toHaveText("10:25");
  await page.getByRole("link", { name: "Tabata", exact: true }).click();
  await page.getByRole("button", { name: "Edit timer", exact: true }).click();
  await expect(durationWheel(page, "Work")).toHaveAttribute("aria-valuenow", "45");

  await page.getByRole("link", { name: "More", exact: true }).click();
  await page.getByRole("button", { name: "New timer", exact: true }).click();
  await page.getByLabel("Mode", { exact: true }).selectOption("tabata");
  await expect(durationWheel(page, "Prepare")).toHaveAttribute("aria-valuenow", "10");
  await expect(durationWheel(page, "Work")).toHaveAttribute("aria-valuenow", "20");
  await expect(durationWheel(page, "Rest")).toHaveAttribute("aria-valuenow", "10");
});

test("restores preferences and uses the chosen time format and colors", async ({ page }) => {
  await page.goto("./#tabata");
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await settings.click();
  await page.getByRole("switch", { name: /Spoken cues/ }).check();
  await page.getByRole("switch", { name: /Screen flash/ }).check();
  await page.getByRole("switch", { name: /Muted phase colors/ }).check();
  await page.getByLabel("Time format").selectOption("compact");
  await page.getByLabel("Sound style").selectOption("Hand chimes");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.locator("#phase-time")).toHaveText("0:10");
  await expect(page.locator("body")).toHaveClass("pale");

  await page.reload();
  await settings.click();
  for (const name of [/Spoken cues/, /Screen flash/, /Muted phase colors/]) {
    await expect(page.getByRole("switch", { name })).toBeChecked();
  }
  await expect(page.getByLabel("Time format")).toHaveValue("compact");
  await expect(page.getByLabel("Sound style")).toHaveValue("beep");
});

test("migrates existing presets, preferences, and a paused workout to Cadence", async ({ page }) => {
  await page.addInitScript(() => {
    const config = { prepare: 0, work: 30, rest: 10, rounds: 2, cooldown: 0 };
    localStorage.setItem("sports-timer:v1", JSON.stringify({
      settings: { timeFormat: "compact" },
      presets: [{ id: "saved", name: "Hill repeats", mode: "rounds", config }],
    }));
    sessionStorage.setItem("sports-timer:session:v1", JSON.stringify({
      interval: { mode: "rounds", name: "Hill repeats", config, elapsed: 31_000, startedAt: null },
      stopwatch: { elapsed: 8000, startedAt: null, laps: [3000] },
    }));
  });
  await page.goto("./");
  await expect(page).toHaveTitle("Cadence");
  await expect(page.getByRole("heading", { name: "Hill repeats", exact: true })).toBeVisible();
  await expect(page.locator("#phase-name")).toHaveText("Rest");
  await expect(page.locator("#phase-time")).toHaveText("0:09");
  await expect(page.getByRole("button", { name: "Resume", exact: true })).toBeEnabled();

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByLabel("Time format").selectOption("padded");
  await page.reload();
  await expect(page.locator("#phase-time")).toHaveText("00:09");

  await page.getByRole("link", { name: "More", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Hill repeats Rounds/ })).toBeVisible();
  expect(await page.evaluate(() => Boolean(sessionStorage.getItem("cadence:session:v1")))).toBe(true);

  await page.getByRole("link", { name: "Stopwatch", exact: true }).click();
  await expect(page.getByRole("timer")).toHaveText("00:08.00");
  await page.getByRole("button", { name: "Lap history", exact: true }).click();
  await expect(page.getByRole("cell", { name: "00:03.00" })).toHaveCount(2);
});
