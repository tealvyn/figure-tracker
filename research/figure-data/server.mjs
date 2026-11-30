import { createServer } from 'node:http';
import { createHandler } from './http.mjs';

const port = Number(process.env.FIGURE_RESEARCH_PORT ?? 8788);
if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new Error('Invalid FIGURE_RESEARCH_PORT');
const handle = createHandler({ allowedOrigin: process.env.FIGURE_RESEARCH_ORIGIN });
const server = createServer({ maxHeaderSize: 8192 }, async (req, res) => {
  try {
    const request = new Request(new URL(req.url, 'http://127.0.0.1'), { method: req.method, headers: req.headers });
    const response = await handle(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(await response.text());
  } catch {
    res.writeHead(400);
    res.end();
  }
});
server.listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${server.address().port}`));
