import { DEMO_INSTALL_URL } from "./demo";
import "./styles/demo.css";

export function DemoBanner() {
  return (
    <p className="demo-banner" role="note">
      Read-only demo · Synthetic home{" "}
      <a href={DEMO_INSTALL_URL}>Install Home Twin</a>
    </p>
  );
}
