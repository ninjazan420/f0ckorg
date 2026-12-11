import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * Guards the mobile/desktop switch in the Navbar against the JS-measurement
 * trap that broke phones completely.
 *
 * WHAT WENT WRONG (and why this test exists):
 * The navbar used to pick desktop vs mobile via `window.innerWidth < 1024`
 * in a useEffect. On a phone the first paint is the SERVER render with
 * isMobile=false, i.e. the desktop bar, which needs ~540px on a ~390px
 * screen. Mobile browsers stretch the layout viewport until the content
 * fits ("shrink to fit"), so window.innerWidth then reports ~1044 - the
 * measurement reads "desktop" and keeps the desktop bar, the phone fires
 * no resize event, and the mobile menu is gone for good.
 *
 * THE RULE: the switch must be CSS breakpoints (hidden lg:block / lg:hidden).
 * A display:none desktop bar contributes no width, so the viewport stays at
 * device width and the mobile bar shows. CSS cannot measure, so it cannot
 * be fooled by its own overflow.
 */
describe("navbar mobile switch", () => {
  const navbarPath = path.resolve(__dirname, "..", "src", "components", "Navbar.tsx");
  const source = fs.readFileSync(navbarPath, "utf8");

  it("hides the desktop bar below lg with pure CSS, not a JS measurement", () => {
    expect(source).toContain("hidden lg:block");
  });

  it("shows the mobile bar only below lg with pure CSS", () => {
    expect(source).toMatch(/className="container mx-auto px-4 h-14 flex items-center lg:hidden"/);
  });

  it("keeps the mobile dropdown out of the desktop layout", () => {
    expect(source).toContain("lg:hidden");
    // The dropdown must not be gated on a width measurement anymore either.
    expect(source).not.toMatch(/\{isMobile && \(/);
  });

  it("never measures the viewport width to choose a layout", () => {
    // window.innerWidth in a component that decides WHAT to render is the
    // bug: on mobile the overflow itself changes what innerWidth reports.
    // Comments may explain the trap; code must not contain it.
    const codeOnly = source
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|\s)\/\/.*$/gm, "");
    expect(codeOnly).not.toContain("innerWidth");
  });

  it("still has a burger button for the mobile menu", () => {
    expect(source).toContain('aria-label="Toggle menu"');
    expect(source).toContain('aria-controls="mobile-menu"');
  });
});
