import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { reportUpdateState } from "./desktopUpdate";
import { EdgeApp } from "./EdgeApp";
import { FloatApp } from "./FloatApp";
import { ShareSelection } from "./ShareSelection";
import "./App.css";
import "./motion.css";

// La misma página sirve a todas las ventanas: la principal, la pestaña del borde (#edge)
// y las notas sueltas en el escritorio (#nota=id).
const isEdge = window.location.hash === "#edge";
const floating = /^#nota=([\da-f-]+)$/.exec(window.location.hash)?.[1];
if (isEdge) document.documentElement.classList.add("edge");

// Soltar un archivo donde no corresponde no debe reemplazar la página por ese archivo.
for (const type of ["dragover", "drop"] as const) {
  window.addEventListener(type, (e) => {
    if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
  });
}

reportUpdateState();
ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {floating ? <FloatApp id={floating} /> : isEdge ? <EdgeApp /> : <App />}
    <ShareSelection />
  </React.StrictMode>,
);
