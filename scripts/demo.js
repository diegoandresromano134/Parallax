#!/usr/bin/env node
/* PARALLAX · Servidor de demostración (solo archivos estáticos)
   Sirve todo el sistema SIN servidor de datos: funciona en «modo demostración»,
   con los datos de ejemplo guardados en el navegador. Para ver todo:
     npm run demo      →  http://localhost:8080
   (Para el servidor real con cuentas, cobro y ARCA: npm run start:suite) */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT) || 8080;
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon' };
const PUBLICO = /^\/(centro|index|suite|suite-panel|gestoria|ingresar|miembros|terminos|privacidad)\.html$|^\/assets\//;

http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/centro.html';
  const f = path.normalize(path.join(ROOT, p));
  if (!PUBLICO.test(p) || !f.startsWith(ROOT + path.sep)) { res.writeHead(404); return res.end('No encontrado'); }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('No encontrado'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}).listen(PORT, () => console.log(`PARALLAX Suite (demostración) en http://localhost:${PORT}`));
