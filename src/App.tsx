import { useState } from "react";
import CustomerPortal from "./CustomerPortal";
import { MotionLab } from "./MotionLab";
import "./app-shell.css";

type View = "customer" | "lab";

export default function App() {
  const [view, setView] = useState<View>("customer");
  return <div className="speedy-app">
    <nav className="speedy-navigation">
      <div className="speedy-navigation-brand"><span>S</span><strong>SPEEDY LIVE</strong></div>
      <div className="speedy-navigation-tabs">
        <button className={view === "customer" ? "active" : ""} onClick={() => setView("customer")}>Customer space</button>
        <button className={view === "lab" ? "active" : ""} onClick={() => setView("lab")}>Movement research</button>
      </div>
    </nav>
    {view === "customer" ? <CustomerPortal /> : <MotionLab />}
  </div>;
}