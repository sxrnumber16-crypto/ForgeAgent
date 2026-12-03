/**
 * Preview entry point: installs the mock window.forge bridge FIRST, then
 * loads the real renderer entry (which reads window.forge when the App
 * mounts). Dev-only — built by vite.preview.config.ts into out/preview,
 * never part of the packaged app.
 *
 * Screenshot driving: ?view=workspace opens the demo project from Home;
 * ?view=settings additionally opens Settings, and ?page=<name> selects a
 * settings page (general|appearance|providers|models|skills|shortcuts|safety).
 * ?state=ask swaps the scripted run's approval for an ask_user question
 * card; ?state=mentions types an @mention into the composer (picker +
 * chip visible). The default scripted run also shows the v1.3 plan
 * checklist card, the instructions line, and the context meter.
 * v1.4 states: ?state=plan switches the composer to Plan mode and sends
 * a task, ending with the written plan + "Build this plan" button (the
 * Plan/Build toggle stays visible in the composer); ?state=resume
 * clicks the first Home session's Resume button and lands in the
 * workspace with the stored conversation restored (combine with
 * ?view=workspace — resume happens on Home before any project open).
 * v1.5: ?page=mcp opens Settings → MCP (server list, one ready + one
 * failed with Restart) and ?page=commands opens Settings → Commands;
 * ?state=slash types "/rev" into the composer so the slash-command
 * popup (built-ins + custom commands) is visible; the default scripted
 * run shows the formatter Activity note and a subagent (task) result
 * with nested steps. Without params the preview lands on Home.
 * v1.6 states: ?state=tabs opens a second session tab (tab strip with
 * two tabs), ?state=undo shows the Undo confirmation card, and
 * ?state=export opens the session tab's Export menu.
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
    // ?state=resume: stay on Home and click the first session's Resume.
    if (params.get("state") === "resume") {
      await waitForClick(() =>
        document.querySelector<HTMLElement>('[aria-label^="Resume session from"]'),
      );
      return;
    }
    await waitForClick(() => document.querySelector('[aria-label="Open project demo-project"]'));
    // v1.6 states: ?state=tabs opens a second session tab; ?state=undo
    // clicks "Undo last turn" so the restore confirmation card shows;
    // ?state=export opens the active tab's action menu (Export menu).
    if (params.get("state") === "tabs" || params.get("state") === "undo" || params.get("state") === "export") {
      await new Promise((r) => window.setTimeout(r, 900));
      if (params.get("state") === "tabs") {
        document.querySelector<HTMLElement>('[aria-label="New session tab"]')?.click();
      } else if (params.get("state") === "undo") {
        document.querySelector<HTMLElement>('[aria-label="Undo last turn"]')?.click();
      } else {
        document
          .querySelector<HTMLElement>('[aria-label^="Session actions for"]')
          ?.click();
      }
      return;
    }
    // ?state=plan: switch the composer to Plan mode, type a task, send it.
    if (params.get("state") === "plan") {
      await new Promise((r) => window.setTimeout(r, 900));
      const toggle = [...document.querySelectorAll<HTMLElement>(".mode-toggle button")].find(
        (b) => b.textContent?.trim() === "Plan",
      );
      toggle?.click();
      await new Promise((r) => window.setTimeout(r, 300));
      const ta = document.querySelector<HTMLTextAreaElement>("#task-input");
      if (ta) {
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype,
          "value",
        )?.set;
        setter?.call(ta, "Plan how to persist the theme preference");
        ta.dispatchEvent(new window.Event("input", { bubbles: true }));
      }
      await new Promise((r) => window.setTimeout(r, 300));
      const send = [...document.querySelectorAll<HTMLElement>(".composer button")].find((b) =>
        b.textContent?.includes("Send"),
      );
      send?.click();
      return;
    }
    // ?state=slash: type a slash-command prefix into the composer so
    // the "/" popup (built-ins + custom commands) is visible.
    if (params.get("state") === "slash") {
      await new Promise((r) => window.setTimeout(r, 900));
      const ta = document.querySelector<HTMLTextAreaElement>("#task-input");
      if (ta) {
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype,
          "value",
        )?.set;
        setter?.call(ta, "/rev");
        ta.dispatchEvent(new window.Event("input", { bubbles: true }));
      }
    }
    // ?state=mentions: type an @mention into the composer so the file
    // picker + attachment chip are visible in the screenshot.
    if (params.get("state") === "mentions") {
      await new Promise((r) => window.setTimeout(r, 900));
      const ta = document.querySelector<HTMLTextAreaElement>("#task-input");
      if (ta) {
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype,
          "value",
        )?.set;
        setter?.call(ta, "Fix the toggle in @src/components/Sett");
        ta.dispatchEvent(new window.Event("input", { bubbles: true }));
      }
    }
    if (view === "settings") {
      await waitForClick(() => document.querySelector('[aria-label="Open settings"]'));
      const page = params.get("page");
      if (page) {
        const label =
          page === "mcp" ? "MCP" : page.charAt(0).toUpperCase() + page.slice(1);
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
