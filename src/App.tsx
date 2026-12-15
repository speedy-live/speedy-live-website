import { useState } from "react";
import CustomerPortal from "./CustomerPortal";
import { MotionLab } from "./MotionLab";
import "./app-shell.css";

type View = "customer" | "movement";

export default function App() {
  const [view, setView] = useState<View>("customer");

  return <div className="speedy-app">
    <nav className="speedy-navigation" aria-label="Main navigation">
      <div className="speedy-navigation-brand"><span>S</span><strong>SPEEDY LIVE</strong></div>
      <div className="speedy-navigation-tabs">
        <button className={view === "customer" ? "active" : ""} aria-current={view === "customer" ? "page" : undefined} onClick={() => setView("customer")}>Customer space</button>
        <button className={view === "movement" ? "active" : ""} aria-current={view === "movement" ? "page" : undefined} onClick={() => setView("movement")}>Movement lab</button>
      </div>
    </nav>
    <div hidden={view !== "customer"}>
      <CustomerPortal />
    </div>
    <div hidden={view !== "movement"}>
      <MotionLab />
    </div>
  </div>;
}
