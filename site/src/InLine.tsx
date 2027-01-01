import "./line.css";
import { useId, useState, useTransition, type Ref } from "react";
import { getInLine, useMyPlace } from "./line.ts";
import { href } from "./place.ts";

export function InLine({ ref, done }: { readonly ref: Ref<HTMLFormElement>; readonly done: () => void }) {
  const [problem, setProblem] = useState("");
  const [busy, start] = useTransition();
  const mine = useMyPlace();
  const id = useId();

  if (mine !== "") {
    return (
      <div className="bb-form" role="status">
        <p>
          When it is your turn, we write one mail to <b>{mine}</b>. Changed your mind? <a href={href("/line#leave")}>Take my address away</a>
        </p>
      </div>
    );
  }
  return (
    <form
      ref={ref}
      className="bb-form"
      aria-label="Get in line"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const field = form.elements.namedItem("email") as HTMLInputElement;
        if (busy) return;
        start(async () => {
          const wrong = await getInLine(field.value);
          setProblem(wrong);
          if (wrong === "") done();
          else field.focus({ preventScroll: true });
        });
      }}
    >
      <label htmlFor={id}>Your email, then the pound key</label>
      <div className="bb-field">
        <input id={id} name="email" type="email" required maxLength={254} autoComplete="email" inputMode="email" enterKeyHint="send" autoCapitalize="none" spellCheck={false} placeholder="you, at, somewhere" aria-invalid={problem !== "" || undefined} aria-describedby={`${id}-said`} onInput={() => setProblem("")} onKeyDown={(event) => {
            if (event.key !== "#") return;
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }} />
        <button type="submit" aria-disabled={busy || undefined}>
          {busy ? "One moment" : "Get in line"}
        </button>
      </div>
      <p id={`${id}-said`} role={problem === "" ? undefined : "alert"} className="bb-kept">
        {problem === "" ? (
          <>
            One mail when it is your turn, nothing else. <a href={href("/privacy")}>Privacy</a>
          </>
        ) : (
          problem
        )}
      </p>
    </form>
  );
}
