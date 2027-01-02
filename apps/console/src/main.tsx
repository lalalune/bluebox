import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { pageAt } from "./pages.ts";
import "./main.css";

const title = pageAt(window.location.pathname)?.title;
if (title !== undefined) {
  document.title = `${title} · bluebox`;
}

const rootElement = document.getElementById("root");
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
