export function quietly(job: () => void) {
  try {
    job();
  } catch {
    return;
  }
}
