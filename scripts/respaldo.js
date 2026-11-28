#!/usr/bin/env node
/* PARALLAX · Crea una copia de seguridad ahora.
   Uso:  node scripts/respaldo.js            (usa las mismas variables que el servidor)
         PARALLAX_DATA_DIR=./data BACKUP_PASSPHRASE='…' node scripts/respaldo.js */
'use strict';
const path = require('path');
const { crearRespaldo } = require('../server/respaldo.js');
const dataDir = path.resolve(process.env.PARALLAX_DATA_DIR || path.join(__dirname, '..', 'data'));
const r = crearRespaldo({ dataDir, destDir: process.env.BACKUP_DIR || path.join(dataDir, 'respaldos'), passphrase: process.env.BACKUP_PASSPHRASE || '', keep: Number(process.env.BACKUP_KEEP) || 14 });
console.log(`Copia creada: ${r.archivo} (${(r.bytes / 1048576).toFixed(2)} MB${r.cifrado ? ', cifrada' : ', SIN cifrar'})`);
