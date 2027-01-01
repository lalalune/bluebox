import { href } from "./place.ts";

export const Go = ({ small }: { readonly small?: boolean }) => (
  <a className={small ? "bb-go bb-go-small" : "bb-go"} href={href("/get")}>
    Get in line
  </a>
);
