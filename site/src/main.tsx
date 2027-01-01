import { hydrateRoot } from "react-dom/client";
import House from "./House.tsx";
import "./site.css";

const root = document.getElementById("root");
if (root !== null) hydrateRoot(root, <House />);
