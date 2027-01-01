import "./paper.css";
import { use, useEffect, useRef } from "react";
import { FEET } from "./Handset.tsx";
import { BASE, usePlace } from "./place.ts";
import type { House, Stand } from "./room.ts";

interface Post {
  readonly title: string;
  readonly about: string;
  readonly html: string;
}

const files = import.meta.glob<Post>("./texts/ready/**/*.json", { import: "default" });
const posts = new Map<string, Promise<Post | null>>();
const CUT: Post = { title: "The line went dead. Bluebox", about: "", html: "" };
const load = (path: string) => {
  let known = posts.get(path);
  if (!known) {
    known = (files[`./texts/ready${path}.json`]?.() ?? Promise.resolve(null))
      .then((post) => post && { ...post, html: post.html.replaceAll('href="/', `href="${BASE}/`) })
      .catch(() => CUT);
    posts.set(path, known);
  }
  return known;
};
const last = { path: "/blog" };

function stand(page: HTMLElement): Stand | null {
  const bar = innerWidth < 720 ? 50 : 60;
  const on = (what: string, w: number, lift = 0): Stand | null => {
    const box = page.querySelector(what)?.getBoundingClientRect();
    if (!box) return null;
    const y = box.top - lift - w * FEET + 2;
    return y - w * 0.24 < bar || box.top > innerHeight - 24 ? null : { x: box.right - w / 2 - 12, y, w, a: 0 };
  };
  if (page.dataset.list !== undefined) return on(".posts", innerWidth < 720 ? 116 : Math.min(300, innerWidth * 0.2)) ?? (page.querySelector(".posts") ? null : { x: innerWidth / 2, y: innerHeight * 0.76, w: Math.min(520, innerWidth * 0.72), a: 0 });
  const card = on("aside.bluebox", innerWidth < 720 ? 116 : 180);
  if (card) return card;
  const margin = (innerWidth - 700) / 2 - 40;
  if (margin >= 120 && innerHeight >= 520) {
    const w = Math.min(168, margin);
    return { x: innerWidth - w / 2 - 26, y: innerHeight - w / 4 - 22, w, a: 0 };
  }
  return on("h1", innerWidth < 720 ? 84 : 120, 9);
}

export default function Paper({ house }: { readonly house: House }) {
  const place = usePlace();
  if (/^\/(blog|for)(\/|$)/.test(place.path)) last.path = place.path;
  const { path } = last;
  const post = use(load(path));
  const topRef = useRef<HTMLElement>(null);
  const firstRef = useRef(true);
  const isRead = place.path === path;
  useEffect(() => {
    if (!isRead) return;
    document.title = post?.title ?? "Nobody wrote that. Bluebox";
    if (post?.about) document.querySelector('meta[name="description"]')?.setAttribute("content", post.about);
  }, [isRead, post]);
  useEffect(() => {
    if (firstRef.current) firstRef.current = false;
    else topRef.current?.focus({ preventScroll: true });
    scrollTo(0, 0);
    if (topRef.current?.querySelector("#tool")) void import("./texts/tool.js").then(({ start }) => topRef.current && start(topRef.current));
  }, [path, post]);
  useEffect(() => (post === CUT ? () => void posts.delete(path) : undefined), [path, post]);
  useEffect(() => house.stand(() => topRef.current && stand(topRef.current)), [house]);

  if (post === CUT)
    return (
      <main ref={topRef} tabIndex={-1} className="bb-paper" data-list="">
        <article>
          <h1>The line went dead.</h1>
          <p className="lead">
            This page did not come through. <a href={`${BASE}${path}`} target="_self">Load it again</a>.
          </p>
        </article>
      </main>
    );
  if (!post)
    return (
      <main ref={topRef} tabIndex={-1} className="bb-paper" data-list="">
        <article>
          <h1>Nobody wrote that.</h1>
          <p className="lead">
            Dave was going to, but he is on hold. <a href={`${BASE}/blog`}>What we did write</a>.
          </p>
        </article>
      </main>
    );
  // eslint-disable-next-line @eslint-react/dom-no-dangerously-set-innerhtml
  return <main key={path} ref={topRef} tabIndex={-1} className="bb-paper" data-list={path === "/blog" ? "" : undefined} dangerouslySetInnerHTML={{ __html: post.html }} />;
}
