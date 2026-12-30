import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./tokens.css";
import { CustomEditorApp } from "./CustomEditorApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <CustomEditorApp />
  </StrictMode>,
);
