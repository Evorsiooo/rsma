import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { FLAGMAN } from "./side";
import { installModeration } from "./moderation";

// One look per page load: Flagman's styles and scripts, or the website's, never both.
// The look is chosen from the address before anything is drawn, so the first paint is already the right one.
async function start() {
  // Two separate import() calls, so the build gives each its own list of files (one call with both would load both).
  if (FLAGMAN) await import("./flagman-styles");
  else await import("./site/styles");
  const { App } = await import("./App");
  installModeration();
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>,
  );
}
void start();
