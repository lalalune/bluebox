import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import http from "node:http";
import { inPlainWords } from "./providers.mjs";

const MOST_BYTES = 12_000_000;

export async function openDoor({ program, providers, brain, voices, onTrouble }) {
  const { core, model, paper } = program;
  const pass = `${core.CLOUD_KEY_STARTS.api}${randomBytes(24).toString("base64url")}`;

  const answerJson = (response, status, body) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };
  const read = async (request) => {
    const parts = [];
    let size = 0;
    for await (const part of request) {
      size += part.byteLength;
      if (size > MOST_BYTES) throw new Error("too large");
      parts.push(part);
    }
    return new Uint8Array(Buffer.concat(parts));
  };
  const readJson = async (request) => JSON.parse(Buffer.from(await read(request)).toString("utf8"));

  const routes = {
    "GET /v1/voices": {
      who: "cartesia",
      run: (_, response) =>
        answerJson(response, 200, { data: voices.map(({ id, name }, at) => ({ id, name, kind: "ready", language: "en", created_at: voices.length - at })) }),
    },
    "POST /tts/bytes": {
      who: "cartesia",
      run: async (request, response) => {
        const { transcript, voice } = await readJson(request);
        await providers.speak(`cartesia:${voice.id}`, transcript, (part) => {
          if (!response.headersSent) response.writeHead(200, { "content-type": "audio/pcm", "x-sample-rate": String(core.CLOUD_LIMITS.speechSampleRate) });
          response.write(part);
        });
        if (!response.headersSent) throw new Error("no sound");
        response.end();
      },
    },
    "POST /v1/audio/transcriptions": {
      who: "cloudflare",
      run: async (request, response) => {
        const { file, fields } = await model.readForm(await read(request), request.headers["content-type"] ?? "");
        answerJson(response, 200, { text: await providers.hear(file, fields.language) });
      },
    },
    "POST /v1/chat/completions": {
      who: brain,
      run: async (request, response) => {
        const { messages, max_tokens: answerTokens, temperature } = await readJson(request);
        const lines = paper.streamedPaper("tht_first", Math.floor(Date.now() / 1_000), true);
        const said = await providers.think(brain, { messages, answerTokens, wishes: { temperature } }, (words, isFirst) => {
          if (isFirst) response.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
          response.write(lines.word(words, isFirst));
        });
        if (said.words === "" || said.reason === undefined) throw new Error("broke off");
        response.end(lines.end(said));
      },
    },
  };

  const server = http.createServer((request, response) => {
    const route = routes[`${request.method} ${request.url}`];
    if (request.headers.authorization !== `Bearer ${pass}`) {
      answerJson(response, 401, { error: "SIGN_IN", message: "This door is closed." });
      return;
    }
    if (route === undefined) {
      answerJson(response, 404, { error: "NOT_FOUND", message: "This is not here." });
      return;
    }
    Promise.resolve(route.run(request, response)).catch((cause) => {
      onTrouble(inPlainWords(route.who, cause));
      if (response.headersSent) response.destroy();
      else answerJson(response, 502, { error: "PROVIDER_FAILED", message: "The service behind it did not answer." });
    });
  });
  await new Promise((ready, failed) => {
    server.once("error", failed);
    server.listen(0, "127.0.0.1", ready);
  });
  return {
    address: `http://127.0.0.1:${String(server.address().port)}`,
    pass,
    close: () =>
      new Promise((closed) => {
        server.close(() => closed());
        server.closeAllConnections();
      }),
  };
}
