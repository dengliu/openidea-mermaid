import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./tokens.css";
import { DialogApp } from "./DialogApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <DialogApp />
  </StrictMode>,
);
