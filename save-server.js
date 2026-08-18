// Dev-Utility: nimmt Base64-PNGs per POST entgegen und schreibt sie in dieses Verzeichnis.
// Start: node save-server.js  →  http://localhost:8322/save?name=DATEI.png
const http = require('http');
const fs = require('fs');
const path = require('path');

http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') { res.end(); return; }
  if (req.method === 'POST') {
    const name = path.basename(new URL(req.url, 'http://localhost').searchParams.get('name') || 'shot.png');
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      try {
        fs.writeFileSync(path.join(__dirname, name), Buffer.from(body, 'base64'));
        res.end('ok ' + name);
      } catch (e) { res.statusCode = 500; res.end('err'); }
    });
    return;
  }
  res.end('save-server ready');
}).listen(8322, () => console.log('save-server on 8322'));
