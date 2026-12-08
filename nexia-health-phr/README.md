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
cp .env.example .env                         # completar AUTH_*, CIFRADO_CLAVE_* y, para estudios, ALMACEN_S3_*
npm install
npm run db:semillas:desarrollo               # migraciones + catálogos + planes y medicamentos demo
npm run start:dev                            # http://localhost:3000/monitoreo/listo
```

## Pruebas

Las dos suites crean bases efímeras y no tocan la de desarrollo.

```bash
cd apps/api
# SQL: invariantes, créditos, consentimientos, cobros, historia clínica, medicación y RLS
PGHOST=localhost PGUSER=postgres PGPASSWORD=nexia npm run db:pruebas
# e2e: la API compilada contra PostgreSQL, con IdP, pagos y almacenamiento falsos
PRUEBAS_DATABASE_URL=postgres://postgres:nexia@localhost:5432/postgres npm test
# opcional: ida y vuelta real del adaptador S3 (p. ej. contra el MinIO local)
PRUEBAS_S3_ENDPOINT=http://localhost:9000 PRUEBAS_S3_BUCKET=nexia-estudios \
  AWS_ACCESS_KEY_ID=nexia AWS_SECRET_ACCESS_KEY=nexia-minio npm test
```

Tras cambiar una migración: `npm run db:migrar && npm run db:tipos` regenera los tipos de Kysely.

## Estado

| Módulo | Estado |
|---|---|
| A · Cuentas, nodos familiares, créditos de IA | Completo: registro, familias, invitaciones, emancipación, permisos, consentimientos, Mercado Pago |
| B · Historia clínica | Completo: toggles de cronicidad con motor de reglas, eventos médicos, estudios en S3 con URLs firmadas, registro de accesos |
| C · Vademécum y adherencia | Completo: buscador del vademécum, tratamientos con alarmas, tomas y adherencia, motor de interacciones. Pendientes: importar el vademécum oficial, validar las interacciones, envío push (D16–D20) |
| D · Motor metabólico y nutricional | Pendiente |
| E · IoT y biometría | Pendiente |
| F · OCR de laboratorios + LLM | Puerto LLM con desidentificación obligatoria; resto pendiente |
