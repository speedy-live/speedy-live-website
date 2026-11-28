import CustomerPortal from "./CustomerPortal";
import "./app-shell.css";

export default function App() {
  return <div className="speedy-app">
    <nav className="speedy-navigation" aria-label="Main navigation">
      <div className="speedy-navigation-brand"><span>S</span><strong>SPEEDY LIVE</strong></div>
      <div className="speedy-navigation-tabs">
        <span className="active" aria-current="page">Customer space</span>
      </div>
    </nav>
    <CustomerPortal />
  </div>;
}
