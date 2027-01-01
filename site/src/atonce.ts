import { flushSync } from "react-dom";

export const atOnce = (change: () => void) => flushSync(change);
