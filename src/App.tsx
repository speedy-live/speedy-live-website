import { lazy, Suspense, useState } from "react";
import CustomerPortal from "./CustomerPortal";
const MotionLab = lazy(() => import("./MotionLab").then(module => ({ default: module.MotionLab })));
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
    {view === "customer" ? <CustomerPortal /> : <Suspense fallback={<div className="portal-muted" style={{padding:24}}>Loading movement research tools…</div>}><MotionLab /></Suspense>}
  </div>;
}