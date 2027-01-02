// spec/core/plans.md, "Story: Talk to a copy of my own voice before I sign up"
export interface Take {
  readonly stop: () => Promise<Blob>;
}

export async function startTake(): Promise<Take> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const recorder = new MediaRecorder(stream);
  const parts: Blob[] = [];
  const done = new Promise<Blob>((resolve) => {
    recorder.addEventListener("dataavailable", ({ data }) => parts.push(data));
    recorder.addEventListener("stop", () => {
      for (const track of stream.getTracks()) track.stop();
      resolve(new Blob(parts, { type: recorder.mimeType }));
    });
  });
  recorder.start();
  return {
    stop: () => {
      recorder.stop();
      return done;
    },
  };
}
