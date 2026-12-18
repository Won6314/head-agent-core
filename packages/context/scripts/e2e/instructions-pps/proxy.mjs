// Logging pass-through proxy for Claude Code's API requests: every request goes on unchanged to
// api.anthropic.com; only method, path, model, system and messages of /v1/messages bodies are written to
// <out>/req-NNN.json (never headers). Listens on an OS-chosen port and prints it on stdout.
//   node proxy.mjs <out folder>
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';

const out = process.argv[2];
let n = 0;
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const k = ++n;
    try {
      if (req.url.startsWith('/v1/messages') && body.length) {
        const j = JSON.parse(body.toString('utf8'));
        const system = typeof j.system === 'string' ? j.system : (j.system || []).map((b) => b.text || '').join('\n');
        fs.writeFileSync(
          `${out}/req-${String(k).padStart(3, '0')}.json`,
          JSON.stringify({ method: req.method, path: req.url, model: j.model, system, messages: j.messages }, null, 1),
        );
      }
    } catch (error) {
      fs.appendFileSync(`${out}/proxy-err.log`, `${k} ${error.message}\n`);
    }
    const headers = { ...req.headers, 'content-length': body.length };
    delete headers.host;
    const up = https.request({ host: 'api.anthropic.com', path: req.url, method: req.method, headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on('error', (e) => {
      res.writeHead(502);
      res.end(String(e.message));
    });
    up.end(body);
  });
});
server.listen(0, '127.0.0.1', () => console.log(server.address().port));
