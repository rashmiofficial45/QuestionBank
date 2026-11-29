"use client";

import { CircleCheck, Info, LoaderCircle, OctagonX, TriangleAlert } from "lucide-react";
import { useSyncExternalStore, type CSSProperties } from "react";
import { Toaster as SonnerToaster } from "sonner";

function subscribeToTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

function readTheme() {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

const toastStyle = {
  "--normal-bg": "var(--card)",
  "--normal-text": "var(--foreground)",
  "--normal-border": "var(--border)",
  "--border-radius": "0.75rem",
} as CSSProperties;

export function Toaster() {
  const theme = useSyncExternalStore(subscribeToTheme, readTheme, () => "light" as const);
  return <SonnerToaster
    theme={theme}
    className="toaster group"
    closeButton
    style={toastStyle}
    icons={{
      success: <CircleCheck className="size-4" aria-hidden="true" />,
      info: <Info className="size-4" aria-hidden="true" />,
      warning: <TriangleAlert className="size-4" aria-hidden="true" />,
      error: <OctagonX className="size-4" aria-hidden="true" />,
      loading: <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />,
    }}
  />;
}
