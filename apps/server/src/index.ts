import { createServer } from "node:http";
import { createServer as createPipe } from "node:net";
import { appConfig } from "./config.js";
import { createApp } from "./app.js";

const app = createApp();
let stopping = false;
let restoring:Promise<void>;
let writes = 0;
const server = createServer((request, response) => {
  if (stopping) {
    response.writeHead(503, { Connection: "close" }).end();
    return;
  }
  // Cover uploads and preflight before a job has entered the production queue.
  if (!["GET", "HEAD", "OPTIONS"].includes(request.method ?? "")) {
    writes++;
    response.once("close", () => { writes--; });
  }
  void restoring.then(()=>app(request, response));
});

server.listen(appConfig.port, "127.0.0.1", async () => {
  restoring=app.locals.restoreStudio();
  await restoring;
  console.log(`Dark Archive Studio server running on http://localhost:${appConfig.port}`);
  if (process.platform !== "win32") return;

  // Keep desktop control off the web API. Only the listener creates this pipe.
  const control = createPipe(socket => {
    socket.setTimeout(3000, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.once("data", command => {
      if (command.toString() === "status") {
        socket.end(`DarkArchive ${process.pid}\n`);
        return;
      }
      if (command.toString() !== "stop") return socket.destroy();
      if (writes || app.locals.productionBusy()) {
        socket.end("busy\n");
        return;
      }
      stopping = true;
      control.close();
      server.close();
      socket.end("stopping\n");
    });
  });
  control.on("error", error => console.error("Desktop control unavailable", error));
  control.listen(String.raw`\\.\pipe\DarkArchiveStudio-${appConfig.port}`);
});

