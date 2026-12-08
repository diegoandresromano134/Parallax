# Nexia Health PHR

Historia clínica electrónica personal (PHR) y asistente metabólico con IA, para familias.

- **Arquitectura, API y riesgos:** [docs/arquitectura.md](docs/arquitectura.md)
- **Decisiones de producto y pendientes:** [docs/decisiones.md](docs/decisiones.md)
- **API (NestJS + PostgreSQL):** [apps/api](apps/api)

## Puesta en marcha local

Requisitos: Node.js 22.12+, Docker y `psql`.

```bash
docker compose up -d                         # PostgreSQL 16 + MinIO (S3 local)
cd apps/api
cp .env.example .env                         # completar AUTH_*, CIFRADO_CLAVE_*; para estudios, ALMACEN_S3_*; para los escáneres con foto, IA_*
npm install
npm run db:semillas:desarrollo               # migraciones + catálogos + planes, medicamentos y alimentos demo
npm run start:dev                            # http://localhost:3000/monitoreo/listo
```

## Pruebas

Las dos suites crean bases efímeras y no tocan la de desarrollo.

```bash
cd apps/api
# SQL: invariantes, créditos, consentimientos, cobros, historia clínica, medicación, nutrición, biometría y RLS
PGHOST=localhost PGUSER=postgres PGPASSWORD=nexia npm run db:pruebas
# e2e: la API compilada contra PostgreSQL, con IdP, pagos, almacenamiento y visión falsos
PRUEBAS_DATABASE_URL=postgres://postgres:nexia@localhost:5432/postgres npm test
# opcional: ida y vuelta real del adaptador S3 (p. ej. contra el MinIO local)
PRUEBAS_S3_ENDPOINT=http://localhost:9000 PRUEBAS_S3_BUCKET=nexia-estudios \
  AWS_ACCESS_KEY_ID=nexia AWS_SECRET_ACCESS_KEY=nexia-minio npm test
```

Tras cambiar una migración: `npm run db:migrar && npm run db:tipos` regenera los tipos de Kysely.

Base nutricional: `npm run db:importar-off -- --archivo <volcado.jsonl.gz>` (o `--gtin <código>`) importa productos argentinos de Open Food Facts (ODbL, D25).

## Estado

| Módulo | Estado |
|---|---|
| A · Cuentas, nodos familiares, créditos de IA | Completo: registro, familias, invitaciones, emancipación, permisos, consentimientos, Mercado Pago |
| B · Historia clínica | Completo: toggles de cronicidad con motor de reglas, eventos médicos, estudios en S3 con URLs firmadas, registro de accesos |
| C · Vademécum y adherencia | Completo: buscador del vademécum, tratamientos con alarmas, tomas y adherencia, motor de interacciones. Pendientes: importar el vademécum oficial, validar las interacciones, envío push (D16–D20) |
| D · Motor metabólico y nutricional | Completo: analizador de etiquetas (azúcares ocultos, ingredientes a evitar, sellos), escáneres de etiquetas y platos con IA (Bedrock), base nutricional comunitaria, diario nutricional. Pendientes: revisión profesional del diccionario, tarifas de Bedrock, importación inicial de Open Food Facts (D21–D27) |
| E · IoT y biometría | Completo salvo las alertas predictivas: registros biométricos con evaluación frente al objetivo personal, sincronización con Apple Salud y Health Connect, equipos Bluetooth (glucómetros, balanzas, tensiómetros, termómetros, bandas), avisos de valores críticos, resumen con GMI. Pendientes: alertas predictivas, revisión clínica de los umbrales, pruebas con equipos reales (D28–D33) |
| F · OCR de laboratorios + LLM | Puerto LLM con desidentificación obligatoria; resto pendiente |
