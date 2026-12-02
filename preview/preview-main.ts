/**
 * Preview entry point: installs the mock window.forge bridge FIRST, then
 * loads the real renderer entry (which reads window.forge when the App
 * mounts). Dev-only — built by vite.preview.config.ts into out/preview,
 * never part of the packaged app.
 *
 * Screenshot driving: ?view=workspace opens the demo project from Home;
 * ?view=settings additionally opens Settings, and ?page=<name> selects a
 * settings page (general|appearance|providers|models|skills|shortcuts|safety).
 * Without params the preview lands on the Home screen.
 */
import { installMockForge } from "./mock-forge";

installMockForge();
void import("../src/desktop/renderer/main.tsx").then(() => {
  const params = new URLSearchParams(window.location.search);
  const view = params.get("view");
  if (view !== "workspace" && view !== "settings") return;

  const waitForClick = (find: () => HTMLElement | null, timeout = 5000): Promise<void> =>
    new Promise((resolve) => {
      const t0 = Date.now();
      const tick = () => {
        const el = find();
        if (el) {
          el.click();
          resolve();
        } else if (Date.now() - t0 > timeout) {
          resolve();
        } else {
          window.setTimeout(tick, 120);
        }
      };
      tick();
    });

  void (async () => {
    await waitForClick(() => document.querySelector('[aria-label="Open project demo-project"]'));
    if (view === "settings") {
      await waitForClick(() => document.querySelector('[aria-label="Open settings"]'));
      const page = params.get("page");
      if (page) {
        const label = page.charAt(0).toUpperCase() + page.slice(1);
        await waitForClick(() => {
          const btn = [...document.querySelectorAll<HTMLElement>(".settings-nav-item")].find(
            (b) => b.textContent?.trim() === label,
          );
          return btn ?? null;
        });
      }
    }
  })();
});
