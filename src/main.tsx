import React from "react"
import ReactDOM from "react-dom/client"
import ChezaChezaApp from "./App"
import "./index.css"
import { ProblemBoundary } from "./health"

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ProblemBoundary>
      <ChezaChezaApp />
    </ProblemBoundary>
  </React.StrictMode>
)

// Alert helper for phone/browser pop-ups. It does not cache the app.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("/sw.js").catch(() => { }) })
}
