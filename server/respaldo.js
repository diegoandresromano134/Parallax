/* ==========================================================================
   PARALLAX · Copias de seguridad
   ---------------------------------------------------------------------------
   Empaqueta toda la carpeta de datos (cuentas, usuarios, archivos adjuntos,
   registro de suscriptores) en un .tar.gz con fecha y, si se define una
   contraseña, lo cifra con AES-256-GCM. Conserva las últimas N copias.

   Variables de entorno:
     BACKUP_DIR          Carpeta de destino (por defecto DATA_DIR/respaldos)
     BACKUP_PASSPHRASE   Contraseña para cifrar las copias (muy recomendado)
     BACKUP_EVERY_HOURS  Cada cuántas horas (por defecto 24; 0 = desactivado)
     BACKUP_KEEP         Cuántas copias conservar (por defecto 14)
     BACKUP_HOOK         Comando que se ejecuta después de cada copia, con la
                         ruta del archivo como argumento. Sirve para llevarla
                         fuera del servidor, con un script propio, por ejemplo:
                           BACKUP_HOOK=/opt/subir-respaldo.sh
                         (que puede usar rclone, aws s3 cp, scp, etc.)

   Una copia guardada en el mismo disco NO protege contra la pérdida del
   disco: usá BACKUP_HOOK (o copiá la carpeta) para tenerla en otro lugar.
   La clave SUITE_SECRET no está dentro de la copia cuando se define por
   variable de entorno: guardala aparte.
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync, execFile } = require('child_process');

const MAGIA = Buffer.from('PLXB1');
const pad = (n) => String(n).padStart(2, '0');
const sello = (d = new Date()) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

/** Cifra un archivo: PLXB1 | sal(16) | iv(12) | datos cifrados | etiqueta(16). */
function cifrarArchivo(origen, destino, passphrase) {
  const sal = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const clave = crypto.scryptSync(passphrase, sal, 32);
  const c = crypto.createCipheriv('aes-256-gcm', clave, iv);
  const entrada = fs.openSync(origen, 'r');
  const salida = fs.openSync(destino, 'w', 0o600);
  try {
    fs.writeSync(salida, Buffer.concat([MAGIA, sal, iv]));
    const buf = Buffer.alloc(1024 * 1024);
    let n;
    while ((n = fs.readSync(entrada, buf, 0, buf.length, null)) > 0) fs.writeSync(salida, c.update(buf.subarray(0, n)));
    fs.writeSync(salida, c.final());
    fs.writeSync(salida, c.getAuthTag());
  } finally { fs.closeSync(entrada); fs.closeSync(salida); }
}

function descifrarArchivo(origen, destino, passphrase) {
  const st = fs.statSync(origen);
  const cab = 5 + 16 + 12;
  if (st.size < cab + 16) throw new Error('El archivo de respaldo está incompleto.');
  const fd = fs.openSync(origen, 'r');
  const salida = fs.openSync(destino, 'w', 0o600);
  try {
    const h = Buffer.alloc(cab);
    fs.readSync(fd, h, 0, cab, 0);
    if (!h.subarray(0, 5).equals(MAGIA)) throw new Error('No es un respaldo cifrado de PARALLAX.');
    const tag = Buffer.alloc(16);
    fs.readSync(fd, tag, 0, 16, st.size - 16);
    const d = crypto.createDecipheriv('aes-256-gcm', crypto.scryptSync(passphrase, h.subarray(5, 21), 32), h.subarray(21, 33));
    d.setAuthTag(tag);
    const buf = Buffer.alloc(1024 * 1024);
    let pos = cab;
    const fin = st.size - 16;
    while (pos < fin) {
      const n = fs.readSync(fd, buf, 0, Math.min(buf.length, fin - pos), pos);
      pos += n;
      fs.writeSync(salida, d.update(buf.subarray(0, n)));
    }
    fs.writeSync(salida, d.final()); // falla si la contraseña es incorrecta o el archivo fue alterado
  } catch (e) {
    try { fs.closeSync(salida); fs.rmSync(destino, { force: true }); } catch (e2) { /* nada */ }
    if (/Unsupported state|auth/i.test(e.message)) throw new Error('Contraseña incorrecta o respaldo dañado.');
    throw e;
  } finally { try { fs.closeSync(fd); fs.closeSync(salida); } catch (e) { /* ya cerrado */ } }
}

/**
 * Crea una copia de seguridad. Devuelve { archivo, bytes, cifrado }.
 * El empaquetado es síncrono: durante unos segundos el servidor no atiende pedidos,
 * lo que asegura una copia consistente (ninguna escritura se mezcla a mitad de camino).
 */
function crearRespaldo({ dataDir, destDir, passphrase, keep = 14 }) {
  const destino = path.resolve(destDir);
  fs.mkdirSync(destino, { recursive: true, mode: 0o700 });
  const base = `parallax-${sello()}`;
  const tar = path.join(destino, `${base}.tar.gz`);
  // Se excluyen las copias anteriores y los temporales de escritura
  const rel = path.relative(path.resolve(dataDir), destino);
  const excluir = rel && !rel.startsWith('..') ? [`--exclude=./${rel}`] : [];
  execFileSync('tar', ['-czf', tar, ...excluir, '--exclude=*.tmp', '-C', path.resolve(dataDir), '.'], { stdio: 'pipe' });
  let final = tar;
  if (passphrase) {
    final = `${tar}.enc`;
    cifrarArchivo(tar, final, passphrase);
    fs.rmSync(tar, { force: true });
  }
  fs.chmodSync(final, 0o600);
  // Retención: se conservan las N más nuevas
  const copias = fs.readdirSync(destino).filter((f) => /^parallax-\d{8}-\d{6}\.tar\.gz(\.enc)?$/.test(f)).sort();
  copias.slice(0, Math.max(0, copias.length - keep)).forEach((f) => fs.rmSync(path.join(destino, f), { force: true }));
  const bytes = fs.statSync(final).size;
  fs.writeFileSync(path.join(destino, 'estado.json'), JSON.stringify({ ultimo: new Date().toISOString(), archivo: path.basename(final), bytes, cifrado: !!passphrase }), { mode: 0o600 });
  return { archivo: final, bytes, cifrado: !!passphrase };
}

/** Restaura una copia en `destDir` (que debe estar vacía, salvo `forzar`). */
function restaurar({ archivo, destDir, passphrase, forzar = false }) {
  const dest = path.resolve(destDir);
  fs.mkdirSync(dest, { recursive: true });
  if (!forzar && fs.readdirSync(dest).length) throw new Error(`La carpeta ${dest} no está vacía. Usá --forzar para sobrescribir.`);
  let tar = path.resolve(archivo);
  let temporal = null;
  if (/\.enc$/.test(tar)) {
    if (!passphrase) throw new Error('El respaldo está cifrado: indicá la contraseña (BACKUP_PASSPHRASE).');
    temporal = `${dest}.${process.pid}.tar.gz`;
    descifrarArchivo(tar, temporal, passphrase);
    tar = temporal;
  }
  try { execFileSync('tar', ['-xzf', tar, '-C', dest], { stdio: 'pipe' }); } finally { if (temporal) fs.rmSync(temporal, { force: true }); }
}

/** Programa copias periódicas dentro del servidor. Devuelve una función para detenerlas. */
function programar({ dataDir, log = console.log }) {
  const horas = process.env.BACKUP_EVERY_HOURS === undefined ? 24 : Number(process.env.BACKUP_EVERY_HOURS);
  if (!(horas > 0)) { log('Copias de seguridad automáticas desactivadas (BACKUP_EVERY_HOURS=0).'); return () => {}; }
  const destDir = process.env.BACKUP_DIR || path.join(dataDir, 'respaldos');
  const passphrase = process.env.BACKUP_PASSPHRASE || '';
  const keep = Number(process.env.BACKUP_KEEP) || 14;
  const hook = process.env.BACKUP_HOOK || '';
  if (!passphrase) log('Aviso: las copias de seguridad se guardan SIN cifrar (definí BACKUP_PASSPHRASE).');

  const correr = () => {
    try {
      const r = crearRespaldo({ dataDir, destDir, passphrase, keep });
      log(`Copia de seguridad: ${r.archivo} (${(r.bytes / 1048576).toFixed(1)} MB${r.cifrado ? ', cifrada' : ''})`);
      if (hook) execFile('sh', ['-c', `${hook} "$1"`, 'respaldo', r.archivo], { timeout: 10 * 60000 }, (e) => { if (e) console.error(`[respaldo] falló BACKUP_HOOK: ${e.message}`); });
    } catch (e) { console.error(`[respaldo] error: ${e.message}`); }
  };
  // Si la última copia es más vieja que el intervalo, se hace una al arrancar (a los 30 s)
  let ultimo = 0;
  try { ultimo = Date.parse(JSON.parse(fs.readFileSync(path.join(destDir, 'estado.json'), 'utf8')).ultimo) || 0; } catch (e) { /* primera vez */ }
  const arranque = Date.now() - ultimo > horas * 3600000 ? setTimeout(correr, 30000) : null;
  const t = setInterval(correr, horas * 3600000);
  if (arranque) arranque.unref();
  t.unref();
  return () => { clearInterval(t); if (arranque) clearTimeout(arranque); };
}

module.exports = { crearRespaldo, restaurar, programar, cifrarArchivo, descifrarArchivo };
