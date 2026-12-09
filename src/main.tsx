import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { EdgeApp } from "./EdgeApp";
import "./App.css";
import "./motion.css";

// La misma página sirve a las dos ventanas: la principal y la pestaña del borde (#edge).
const isEdge = window.location.hash === "#edge";
if (isEdge) document.documentElement.classList.add("edge");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>{isEdge ? <EdgeApp /> : <App />}</React.StrictMode>,
);
