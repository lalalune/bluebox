import http from "node:http";
import net, { type AddressInfo } from "node:net";
import type { MakeListener } from "./fake-ears.ts";
import type { StandIn } from "./stand-in.ts";

const RATE = 16_000;
const BLOCK = RATE / 50;
const BLOCK_MS = 20;
const LOUD = 300;
const LOOK_EVERY_BLOCKS = 15;
const SURE_AFTER_BLOCKS = 50;
const EARLY_END_MS = 240;
const END_MS = 560;
const KEPT_BLOCKS = 750;

export function listenerFor(wordsIn: (samples: Int16Array, rate: number) => string, onSound: (bytes: number) => void): MakeListener {
  return (firstTurn, tell) => {
    let turn = firstTurn - 1;
    let words = "";
    let isOpen = false;
    let isEarly = false;
    let quietMs = 0;
    let blocks: Int16Array[] = [];
    let rest: Buffer = Buffer.alloc(0);

    const look = () => {
      const heard = wordsIn(Int16Array.from(blocks.flatMap((block) => [...block])), RATE);
      if (heard === "" || heard === words) return;
      words = heard;
      if (!isOpen) {
        isOpen = true;
        turn += 1;
        tell("start", "", turn);
      }
      tell("update", words, turn);
    };
    const forget = () => {
      blocks = [];
      words = "";
      isOpen = false;
      isEarly = false;
    };
    const end = () => {
      if (isOpen) {
        if (!isEarly) tell("early end", words, turn);
        tell("end", words, turn);
      }
      forget();
    };
    const takeBlock = (block: Int16Array) => {
      const isLoud = Math.sqrt(block.reduce((sum, sample) => sum + sample * sample, 0) / block.length) > LOUD;
      if (!isLoud && blocks.length === 0) return;
      quietMs = isLoud ? 0 : quietMs + BLOCK_MS;
      blocks.push(block);
      if (blocks.length > KEPT_BLOCKS) blocks.shift();
      if (isLoud && isEarly) {
        isEarly = false;
        tell("resume", "", turn);
      }
      if (blocks.length >= SURE_AFTER_BLOCKS && blocks.length % LOOK_EVERY_BLOCKS === 0 && isLoud) look();
      if (quietMs === EARLY_END_MS) {
        look();
        if (!isOpen) {
          forget();
          return;
        }
        isEarly = true;
        tell("early end", words, turn);
      }
      if (quietMs >= END_MS) end();
    };
    return {
      hear: (sound) => {
        onSound(sound.length);
        rest = Buffer.concat([rest, sound]);
        for (; rest.length >= BLOCK * 2; rest = rest.subarray(BLOCK * 2)) takeBlock(new Int16Array(new Uint8Array(rest.subarray(0, BLOCK * 2)).buffer));
      },
      finish: end,
    };
  };
}

export async function oneDoor(voices: string, ears: string): Promise<StandIn> {
  const door = http.createServer((asked, answer) => {
    const inside = http.request(new URL(asked.url ?? "/", voices), { method: asked.method, headers: asked.headers }, (given) => {
      answer.writeHead(given.statusCode ?? 500, given.headers);
      given.pipe(answer);
      given.on("error", () => answer.destroy());
    });
    inside.on("error", () => answer.destroy());
    asked.pipe(inside);
  });
  door.on("upgrade", (asked, socket, head) => {
    const inside = net.connect(Number(new URL(ears).port), "127.0.0.1");
    const rows = asked.rawHeaders.flatMap((word, at) => (at % 2 === 0 ? [`${word}: ${asked.rawHeaders[at + 1] ?? ""}`] : []));
    inside.write(`GET ${asked.url ?? "/"} HTTP/1.1\r\n${rows.join("\r\n")}\r\n\r\n`);
    inside.write(head);
    socket.pipe(inside).pipe(socket);
    socket.on("error", () => inside.destroy());
    inside.on("error", () => socket.destroy());
  });
  await new Promise<void>((resolve) => {
    door.listen(0, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${String((door.address() as AddressInfo).port)}`,
    close: () =>
      new Promise((resolve) => {
        door.close(() => resolve());
        door.closeAllConnections();
      }),
  };
}
