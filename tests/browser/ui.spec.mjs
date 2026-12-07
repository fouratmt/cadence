import axe from "axe-core";
import { durationWheel, expect, test } from "./fixtures.mjs";

test("keeps the oversized countdown and controls visible across viewport sizes", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
  await page.goto("./");
  const viewports = [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 430, height: 932 },
    { width: 600, height: 900 },
    { width: 667, height: 375 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 },
  ];

  for (const viewport of viewports) {
    await test.step(`${viewport.width} × ${viewport.height}`, async () => {
      await page.setViewportSize(viewport);
      await expect.poll(() => page.locator(".app-shell").evaluate((shell) =>
        Math.round(shell.getBoundingClientRect().height)
      )).toBe(viewport.height);
      const measurements = await page.evaluate(async () => {
        const digits = await document.fonts.load('400 100px "Bebas Neue"', "01:00");
        const clock = document.querySelector("#phase-time");
        const panel = document.querySelector("#phase-panel").getBoundingClientRect();
        const text = clock.getBoundingClientRect();
        const summary = document.querySelector("#interval-detail").getBoundingClientRect();
        const style = getComputedStyle(clock);
        const canvas = document.createElement("canvas").getContext("2d");
        canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const ink = canvas.measureText(clock.textContent);
        return {
          fontLoaded: digits.length > 0,
          documentWidth: document.documentElement.scrollWidth,
          panelWidth: panel.width,
          panelTop: panel.top,
          headerBottom: document.querySelector(".app-top").getBoundingClientRect().bottom,
          modeTitleHidden: document.querySelector("#interval-title").classList.contains("visually-hidden"),
          clockFits: text.left >= panel.left && text.right <= panel.right &&
            text.top >= panel.top && text.bottom <= panel.bottom,
          summaryFits: summary.top >= text.bottom - 1 && summary.bottom <= panel.bottom,
          startBottom: document.querySelector("#interval-main").getBoundingClientRect().bottom,
          navTop: document.querySelector(".tab-bar").getBoundingClientRect().top,
          digitWidth: (ink.actualBoundingBoxLeft + ink.actualBoundingBoxRight) / innerWidth,
          digitHeight: (ink.actualBoundingBoxAscent + ink.actualBoundingBoxDescent) / innerWidth,
        };
      });
      expect(measurements.fontLoaded).toBe(true);
      expect(measurements.documentWidth).toBeLessThanOrEqual(viewport.width);
      expect(measurements.modeTitleHidden).toBe(true);
      expect(measurements.clockFits).toBe(true);
      expect(measurements.summaryFits).toBe(true);
      expect(measurements.startBottom).toBeLessThanOrEqual(measurements.navTop);
      if (viewport.width <= 430) {
        expect(measurements.panelTop).toBeCloseTo(measurements.headerBottom, 0);
        expect(measurements.panelWidth).toBe(viewport.width);
        expect(measurements.digitWidth).toBeGreaterThanOrEqual(0.91);
        expect(measurements.digitWidth).toBeLessThan(0.99);
        expect(measurements.digitHeight).toBeGreaterThanOrEqual(0.37);
      }
    });
  }
});

test("fits each timer with prompts, a long title, and saved laps", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (iPhone) AppleWebKit Safari" });
    window.addEventListener("beforeinstallprompt", (event) => event.stopImmediatePropagation(), { capture: true });
    const config = { prepare: 0, work: 60, rest: 10, rounds: 1, cycles: 2, cycleRest: 60, cooldown: 0 };
    sessionStorage.setItem("cadence:session:v1", JSON.stringify({
      interval: { mode: "tabata", name: "A really long title for my Tabata preset", config, elapsed: 62_000, startedAt: null },
      stopwatch: { elapsed: 12_000, startedAt: null, laps: Array.from({ length: 100 }, (_, index) => (index + 1) * 120) },
    }));
  });
  await page.goto("./");
  await expect(page.getByRole("complementary", { name: "Install Cadence" })).toBeVisible();

  const viewports = [
    { width: 320, height: 460 }, { width: 320, height: 568 }, { width: 390, height: 700 },
    { width: 568, height: 280 }, { width: 844, height: 390 }, { width: 1440, height: 900 },
  ];
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    for (const mode of ["Rounds", "Tabata", "Stopwatch"]) {
      await test.step(`${mode} at ${viewport.width} × ${viewport.height}`, async () => {
        await page.getByRole("link", { name: mode, exact: true }).click();
        await page.evaluate(() => document.fonts.ready);
        const problems = await page.evaluate(() => {
          const doc = document.documentElement;
          const main = document.querySelector("main");
          const view = main.querySelector(".timer-view:not([hidden])");
          const bounds = main.getBoundingClientRect();
          const elements = view.querySelectorAll("button, .phase-header, .phase-time, .next-panel, .round-panel, .laps-panel");
          function contentOverflows(element, rect) {
            if (!(element instanceof HTMLButtonElement)) return element.scrollWidth > element.clientWidth + 1;
            return Array.from(element.childNodes).some((node) => {
              if (node instanceof Element && getComputedStyle(node).clipPath !== "none") return false;
              const contents = document.createRange();
              contents.selectNode(node);
              return Array.from(contents.getClientRects()).some((part) =>
                part.width > 1 && (part.left < rect.left - 1 || part.right > rect.right + 1)
              );
            });
          }
          const clipped = Array.from(elements).filter((element) => {
            const rect = element.getBoundingClientRect();
            return rect.width > 0 && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1 ||
              rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1 || contentOverflows(element, rect));
          });
          return [
            ...(doc.scrollWidth > doc.clientWidth || doc.scrollHeight > doc.clientHeight ? ["page scrolls"] : []),
            ...(main.scrollWidth > main.clientWidth || main.scrollHeight > main.clientHeight ? ["timer scrolls"] : []),
            ...(view.querySelector(".phase-time").getBoundingClientRect().height < 20 ? ["clock is too small"] : []),
            ...clipped.map((element) => "clipped " + (element.id || element.className)),
          ];
        });
        expect(problems).toEqual([]);
      });
    }
  }
});

test("pins the header and mode bar as settings and lap history scroll", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { value: true });
    sessionStorage.setItem("cadence:session:v1", JSON.stringify({
      stopwatch: { elapsed: 100_000, startedAt: null, laps: Array.from({ length: 100 }, (_, index) => (index + 1) * 1000) },
    }));
  });
  await page.goto("./#stopwatch");
  const main = page.locator("main");
  const chrome = () => page.evaluate(() => [".masthead", ".tab-bar"].map((selector) => {
    const { top, bottom } = document.querySelector(selector).getBoundingClientRect();
    return { top, bottom };
  }));
  const initialChrome = await chrome();

  for (const label of ["Settings", "Lap history"]) {
    await page.getByRole("button", { name: label, exact: true }).click();
    await main.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    expect(await main.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(await chrome()).toEqual(initialChrome);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    expect(await main.evaluate((element) => element.scrollTop)).toBe(0);
  }
});

test("anchors mobile navigation to the visible viewport as browser chrome moves", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const viewport = Object.assign(new EventTarget(), { width: 390, height: 670, offsetTop: 22, scale: 1 });
    Object.defineProperty(window, "visualViewport", { value: viewport });
    Object.defineProperty(navigator, "standalone", { value: true });
  });
  await page.goto("./");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const edges = () => page.evaluate(() => ({
    header: Math.round(document.querySelector(".app-top").getBoundingClientRect().top),
    footer: Math.round(document.querySelector(".tab-bar").getBoundingClientRect().bottom),
    pageScroll: window.scrollY,
  }));
  const scrollSettings = () => page.locator("main").evaluate((main) => {
    main.scrollTop = main.scrollHeight;
    window.scrollTo(0, 100);
    return main.scrollTop;
  });
  expect(await scrollSettings()).toBeGreaterThan(0);
  expect(await edges()).toEqual({ header: 22, footer: 692, pageScroll: 0 });

  await page.evaluate(() => {
    Object.assign(window.visualViewport, { height: 824, offsetTop: 0 });
    window.visualViewport.dispatchEvent(new Event("resize"));
  });
  await expect.poll(edges).toEqual({ header: 0, footer: 824, pageScroll: 0 });
});

test("keeps a running timer usable when the visual viewport lags behind rotation", async ({ page }) => {
  await page.addInitScript(() => {
    const viewport = Object.assign(new EventTarget(), { width: 390, height: 812, offsetTop: 0, scale: 1 });
    Object.defineProperty(window, "visualViewport", { value: viewport });
    Object.defineProperty(navigator, "standalone", { value: true });
    localStorage.setItem("cadence:v1", JSON.stringify({ settings: { sound: false, wake: false } }));
  });
  await page.goto("./");
  const shellHeight = () => page.locator(".app-shell").evaluate((shell) => shell.getBoundingClientRect().height);
  const setVisualViewport = (width, height) => page.evaluate(([width, height]) => {
    Object.assign(window.visualViewport, { width, height });
    window.visualViewport.dispatchEvent(new Event("resize"));
  }, [width, height]);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Start").click();

  await page.setViewportSize({ width: 844, height: 390 });
  await setVisualViewport(844, 330);
  await expect.poll(shellHeight).toBe(330);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(shellHeight).toBe(844);
  const countdown = page.locator("#phase-time");
  await expect(countdown).not.toHaveText(await countdown.textContent());
  await button("Pause").click();
  await expect(button("Resume")).toBeVisible();

  await setVisualViewport(390, 812);
  await expect.poll(shellHeight).toBe(812);
  await button("Resume").click();
  await expect(button("Pause")).toBeVisible();
});

test("fills the iPhone Home Screen window and makes room for the editor keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 430, height: 932 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (iPhone) AppleWebKit Safari" });
    Object.defineProperty(navigator, "standalone", { value: true });
    const viewport = Object.assign(new EventTarget(), { width: 430, height: 873, offsetTop: 0, scale: 1 });
    Object.defineProperty(window, "visualViewport", { value: viewport });
  });
  await page.goto("./");
  await page.addStyleTag({ content: `
    .app-shell { --safe-top: 59px; --safe-bottom: 34px; }
    /* Simulate a fixed-position containing block ending one status bar above the viewport edge. */
    body { transform: translateZ(0); block-size: calc(100dvh - 59px); overflow: visible; }
  ` });

  const header = page.locator(".masthead");
  const modeBar = page.getByRole("navigation", { name: "Timer modes" });
  const footerEdge = () => modeBar.evaluate((bar) => Math.round(bar.getBoundingClientRect().bottom));
  expect((await header.boundingBox()).height).toBe(111);
  expect(await footerEdge()).toBe(932);
  const tab = await modeBar.getByRole("link", { name: "Rounds" }).boundingBox();
  expect(tab.height).toBeGreaterThanOrEqual(44);
  expect(932 - Math.round(tab.y + tab.height)).toBe(34);

  await page.getByRole("button", { name: "Edit timer", exact: true }).click();
  await page.getByRole("button", { name: "Save as new timer", exact: true }).click();
  const timerName = page.getByLabel("Timer name");
  await expect(timerName).toBeFocused();
  await page.evaluate(() => {
    Object.assign(window.visualViewport, { height: 518, offsetTop: 22 });
    window.visualViewport.dispatchEvent(new Event("resize"));
  });
  await expect.poll(footerEdge).toBe(540);

  await timerName.blur();
  await expect.poll(footerEdge).toBe(932);
  await page.getByRole("button", { name: "Back", exact: true }).click();

  await page.setViewportSize({ width: 932, height: 430 });
  await expect.poll(() => page.locator(".app-shell").evaluate((shell) => shell.getBoundingClientRect().height)).toBe(430);
  await page.setViewportSize({ width: 430, height: 932 });
  await expect.poll(footerEdge).toBe(932);
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
});

test("supports keyboard navigation and marks the active timer mode", async ({ page }) => {
  await page.goto("./");
  const tabata = page.getByRole("link", { name: "Tabata", exact: true });
  await tabata.focus();
  await page.keyboard.press("Enter");
  await expect(tabata).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Tabata", exact: true })).toBeFocused();

  const start = page.getByRole("button", { name: "Start", exact: true });
  await start.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeFocused();
});

test("selects and saves wheel values by scrolling or tapping without accepting typed digits", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("./");
  const edit = page.getByRole("button", { name: "Edit timer", exact: true });
  await edit.click();
  const seconds = durationWheel(page, "Prepare");
  await expect(seconds).toHaveAttribute("aria-valuenow", "10");
  await seconds.getByText("11", { exact: true }).click();
  await expect(seconds).toHaveAttribute("aria-valuenow", "11");

  await seconds.hover();
  await page.mouse.wheel(0, 84);
  await expect.poll(async () => Number(await seconds.getAttribute("aria-valuenow"))).toBeGreaterThan(11);
  await seconds.press("End");
  await seconds.press("4");
  await expect(seconds).toHaveAttribute("aria-valuenow", "59");
  await expect(page.locator("#editor-total")).toHaveText("11:14");

  await page.getByRole("button", { name: "Save timer", exact: true }).click();
  await expect(page.locator("#phase-time")).toHaveText("00:59");
  await edit.click();
  await expect(seconds).toHaveAttribute("aria-valuenow", "59");
});

test("suppresses a phase flash when the browser requests reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("./");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("switch", { name: /Screen flash/ }).check();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: "Start", exact: true }).click();

  const panel = page.locator("#phase-panel");
  await expect(panel).toHaveClass(/flash/);
  const style = () => panel.evaluate((element) => getComputedStyle(element, "::after").animationName);
  expect(await style()).toBe("none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await style()).toBe("flash");
});

async function checkAccessibility(page) {
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => {
    await document.fonts.ready;
    const result = await window.axe.run({
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
    });
    return result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }));
  });
  expect(violations).toEqual([]);
}

test.describe("accessibility", () => {
  for (const [view, route] of [["Rounds", "./"], ["Stopwatch", "./#stopwatch"], ["More", "./#more"]]) {
    test(view, async ({ page }) => {
      await page.goto(route);
      await expect(page.getByRole("heading", { name: view, exact: true })).toBeVisible();
      await checkAccessibility(page);
    });
  }

  for (const view of ["Edit timer", "Settings"]) {
    test(view, async ({ page }) => {
      await page.goto("./");
      await page.getByRole("button", { name: view, exact: true }).click();
      await checkAccessibility(page);
    });
  }

  for (const mode of ["tabata", "stopwatch"]) {
    test(`${mode} timer editor`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto(`./#${mode}`);
      await page.getByRole("button", { name: "Edit timer", exact: true }).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      await checkAccessibility(page);
    });
  }

  test("delete preset dialog", async ({ page }) => {
    await page.goto("./#more");
    await page.getByRole("button", { name: "New timer", exact: true }).click();
    await page.getByLabel("Timer name").fill("Accessibility timer");
    await page.getByRole("button", { name: "Save timer", exact: true }).click();
    await page.getByRole("button", { name: "Delete Accessibility timer", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await checkAccessibility(page);
  });
});
