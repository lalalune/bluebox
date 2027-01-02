import { SIGN_UP } from "./pages.ts";
import { href } from "./place.ts";

export const Go = ({ small }: { readonly small?: boolean }) => (
  <a className={small ? "bb-go bb-go-small" : "bb-go"} href={href(SIGN_UP)}>
    Sign up
  </a>
);
