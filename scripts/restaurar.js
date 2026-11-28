#!/usr/bin/env node
/* PARALLAX · Restaura una copia de seguridad en una carpeta.
   Uso:  BACKUP_PASSPHRASE='…' node scripts/restaurar.js <archivo> <carpeta-destino> [--forzar]
   Detené el servidor antes de restaurar sobre la carpeta de datos en uso. */
'use strict';
const { restaurar } = require('../server/respaldo.js');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (args.length < 2) { console.error('Uso: node scripts/restaurar.js <archivo> <carpeta-destino> [--forzar]'); process.exit(1); }
try {
  restaurar({ archivo: args[0], destDir: args[1], passphrase: process.env.BACKUP_PASSPHRASE || '', forzar: process.argv.includes('--forzar') });
  console.log(`Copia restaurada en ${args[1]}`);
} catch (e) { console.error(`No se pudo restaurar: ${e.message}`); process.exit(1); }
