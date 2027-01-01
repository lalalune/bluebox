export function fetched<T>(get: () => Promise<T>, patience: number): () => Promise<T> {
  let known: Promise<T> | null = null;
  return () => {
    if (known) return known;
    const asked = new Promise<T>((done, fail) => {
      const late = setTimeout(() => fail(new Error("It did not come in time.")), patience);
      get()
        .then(done, fail)
        .finally(() => clearTimeout(late));
    });
    known = asked;
    asked.catch(() => {
      known = null;
    });
    return asked;
  };
}
