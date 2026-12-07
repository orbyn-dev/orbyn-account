import "@fontsource-variable/geist/wght.css";
import "@fontsource/jetbrains-mono/400.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/app.css";
import { applyChoice, readStoredChoice, watchSystemTheme } from "./ui/theme";

applyChoice(readStoredChoice());
watchSystemTheme();

const root = createRoot(document.getElementById("root")!);

async function start() {
  // Isolated public email-callback pages: rendered before AuthProvider and without loading WASM.
  if (window.location.pathname === "/cancel-deletion") {
    const { CancelDeletionPage } = await import("./features/account/CancelDeletionPage");
    root.render(
      <StrictMode>
        <CancelDeletionPage />
      </StrictMode>,
    );
    return;
  }
  if (window.location.pathname === "/delete-unused") {
    const { DeleteUnusedPage } = await import("./features/account/DeleteUnusedPage");
    root.render(
      <StrictMode>
        <DeleteUnusedPage />
      </StrictMode>,
    );
    return;
  }
  const { bootApp } = await import("./bootApp");
  bootApp(root);
}

void start();
