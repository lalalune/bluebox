export interface Line {
  readonly sound: ReadableStream<Uint8Array<ArrayBuffer>>;
  readonly started: Promise<boolean>;
  readonly left: Promise<void>;
  /** @throws {never} */
  readonly hasListener: () => boolean;
  /** @throws {never} */
  readonly send: (part: Uint8Array) => void;
  /** @throws {never} */
  readonly end: () => void;
  /** @throws {never} */
  readonly breakOff: () => void;
}

/** @throws {never} */
export function openLine(request?: Pick<Request, "signal">): Line {
  const started = Promise.withResolvers<boolean>();
  const left = Promise.withResolvers<void>();
  let listener: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>> | undefined;
  const sound = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start: (controller) => {
      listener = controller;
    },
    cancel: () => {
      listener = undefined;
      left.resolve();
    },
  });
  const close = (say: (controller: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>) => void) => {
    const last = listener;
    listener = undefined;
    started.resolve(false);
    if (last !== undefined) say(last);
  };
  const leave = () => {
    left.resolve();
    close((controller) => controller.error(new Error("The listener left")));
  };
  request?.signal.addEventListener("abort", leave);
  if (request?.signal.aborted === true) leave();
  return {
    sound,
    started: started.promise,
    left: left.promise,
    hasListener: () => listener !== undefined,
    send: (part) => {
      listener?.enqueue(new Uint8Array(part));
      started.resolve(true);
    },
    end: () => close((controller) => controller.close()),
    breakOff: () => close((controller) => controller.error(new Error("The sound broke off"))),
  };
}

export async function wholeOf(line: Line): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(line.sound).arrayBuffer());
}

/** @throws {never} */
export function streamedResponse(sound: ReadableStream<Uint8Array<ArrayBuffer>>, headers: Readonly<Record<string, string>>): Response {
  return new Response(sound, {
    headers: { "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers },
  });
}
