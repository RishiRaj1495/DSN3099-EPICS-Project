// Zero-dependency static server for ./public (works with plain `node scripts/serve.js`).
//   npm start                 -> http://localhost:8080
//   npm run start:https       -> https://localhost:8443  (needs certs/key.pem + certs/cert.pem, see README)
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../public');
const useHttps = process.argv.includes('--https') || process.env.HTTPS === '1';
const port = Number(process.env.PORT || (useHttps ? 8443 : 8080));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

function handler(req, res) {
  let urlPath;
  try {
    urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    res.writeHead(400).end('Bad request');
    return;
  }
  if (urlPath.endsWith('/')) urlPath += 'index.html';
  const file = path.join(root, urlPath);
  if (file !== root && !file.startsWith(root + path.sep)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

function lanAddresses() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
}

let server;
if (useHttps) {
  const keyPath = process.env.SSL_KEY || path.resolve(here, '../certs/key.pem');
  const certPath = process.env.SSL_CERT || path.resolve(here, '../certs/cert.pem');
  if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
    console.error(
      'HTTPS needs a certificate. Create one with mkcert:\n' +
        '  mkcert -install\n' +
        '  mkdir -p certs && mkcert -key-file certs/key.pem -cert-file certs/cert.pem localhost <your-laptop-LAN-IP>\n' +
        'Or use a tunnel instead (see README: "Test on a phone over HTTPS").'
    );
    process.exit(1);
  }
  server = https.createServer({ key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) }, handler);
} else {
  server = http.createServer(handler);
}

server.listen(port, () => {
  const scheme = useHttps ? 'https' : 'http';
  console.log(`SortRight is running:\n  ${scheme}://localhost:${port}`);
  lanAddresses().forEach((ip) => console.log(`  ${scheme}://${ip}:${port}  (same Wi-Fi; phones need HTTPS for the camera, see README)`));
});
