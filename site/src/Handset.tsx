import type { Stand } from "./room.ts";

const BODY = "/house/body.webp";
const HAND = "/house/hand.webp";

export const SIDE = { wide: 1600, tall: 746 } as const;
export const WIDE = 260;
export const FEET = 0.226;

export function Blue() {
  return (
    <span className="bb-blue" aria-hidden="true">
      <img src={BODY} alt="" width={1000} height={466} draggable={false} />
      <img className="bb-hand" src={HAND} alt="" width={1000} height={466} draggable={false} />
      <i className="bb-lamp" />
    </span>
  );
}

export const lay = ({ x, y, w, a }: Stand) => `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0) rotate(${a.toFixed(4)}rad) scale(${(w / WIDE).toFixed(4)})`;
