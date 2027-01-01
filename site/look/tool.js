const { document, FormData, navigator } = globalThis;

export function start(page) {
  const form = page.querySelector("#tool");
  if (form === null || !form.hidden) return;
  const scripts = JSON.parse(page.querySelector("#scripts").textContent);
  const fields = form.querySelector(".fields");
  const list = form.querySelector(".script");
  const write = form.querySelector(".write");
  const status = form.querySelector("[role=status]");
  const typed = {};

  const chosen = () => scripts.find(({ id }) => id === new FormData(form).get("call"));

  function words() {
    const { lines, fields: asked } = chosen();
    const values = Object.fromEntries(asked.map(({ key, example }) => [key, typed[key]?.trim() || example]));
    return lines.map(([who, text]) => [who, text.replace(/\{(\w+)\}/g, (_, key) => values[key])]);
  }

  function show() {
    list.replaceChildren(
      ...words().map(([who, text]) => {
        const item = document.createElement("li");
        const name = document.createElement("b");
        name.textContent = `${who}:`;
        item.append(name, ` ${text}`);
        if (who.startsWith("You")) item.className = "you";
        return item;
      }),
    );
    write.textContent = `Write down: ${chosen().write}`;
  }

  function ask() {
    fields.replaceChildren(
      ...chosen().fields.map(({ key, label, example }) => {
        const row = document.createElement("label");
        const input = document.createElement("input");
        input.name = key;
        input.placeholder = example;
        input.value = typed[key] ?? "";
        input.autocomplete = "off";
        input.maxLength = 80;
        input.addEventListener("input", () => {
          typed[key] = input.value;
          show();
        });
        row.append(label, input);
        return row;
      }),
    );
    status.textContent = "";
    show();
  }

  form.addEventListener("submit", (event) => event.preventDefault());
  form.addEventListener("change", ({ target }) => {
    if (target.name !== "call") return;
    for (const key of Object.keys(typed)) if (key !== "name") delete typed[key];
    ask();
  });
  form.querySelector("button").addEventListener("click", async () => {
    const text = [...words().map(([who, line]) => `${who}: ${line}`), "", `Write down: ${chosen().write}`].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = "Copied. Now breathe in and call.";
    } catch {
      status.textContent = "Your browser said no. Mark the words and copy them by hand.";
    }
  });

  form.hidden = false;
  ask();
}
