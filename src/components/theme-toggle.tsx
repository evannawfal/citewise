"use client";

import { useSyncExternalStore } from "react";

const subscribe = (cb: () => void) => {
  const o = new MutationObserver(cb);
  o.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => o.disconnect();
};
const isLight = () => document.documentElement.dataset.theme === "light";

export function ThemeToggle({ className = "" }: { className?: string }) {
  const light = useSyncExternalStore(subscribe, isLight, () => false);
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        const root = document.documentElement;
        if (light) delete root.dataset.theme;
        else root.dataset.theme = "light";
        try {
          localStorage.setItem("vayl-theme", light ? "dark" : "light");
        } catch {
          // Storage can be blocked; the switch still works for this page
        }
      }}
    >
      {light ? "Dark mode" : "Light mode"}
    </button>
  );
}
