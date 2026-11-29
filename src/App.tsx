import { DiagramPage } from "./DiagramPage";
import { Home } from "./Home";
import { parseSpec } from "./spec";

export function App() {
  let spec;
  try {
    spec = parseSpec(new URLSearchParams(location.search));
  } catch (e) {
    return <Home error={(e as Error).message} />;
  }
  return spec.kind === "home" ? <Home /> : <DiagramPage spec={spec} />;
}
