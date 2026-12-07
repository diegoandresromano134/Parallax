# Nexia Health PHR

Historia clínica electrónica personal (PHR) y asistente metabólico con IA, para familias.

- **Arquitectura, decisiones y riesgos:** [docs/arquitectura.md](docs/arquitectura.md)
- **API (NestJS + PostgreSQL):** [apps/api](apps/api)

## Puesta en marcha local

Requisitos: Node.js 22.12+, Docker y `psql`.

```bash
docker compose up -d                         # PostgreSQL 16
cd apps/api
cp .env.example .env                         # completar AUTH_* con el IdP de desarrollo
npm install
npm run db:semillas:desarrollo               # migraciones + catálogo + planes demo
npm run start:dev                            # http://localhost:3000/monitoreo/listo
```

## Pruebas de la base de datos

Crean una base efímera, aplican todo y verifican invariantes, créditos y RLS:

```bash
cd apps/api
PGHOST=localhost PGUSER=postgres PGPASSWORD=nexia npm run db:pruebas
```

## Estado

| Módulo | Estado |
|---|---|
| A · Cuentas, nodos familiares, créditos de IA | Esquema SQL completo y probado; API inicial |
| B · Historia clínica (toggles de cronicidad) | `perfil_cronicidad` completo y probado |
| C · Vademécum y adherencia | Pendiente |
| D · Motor metabólico y nutricional | Pendiente |
| E · IoT y biometría | Pendiente |
| F · OCR de laboratorios + LLM | Puerto LLM con desidentificación obligatoria; resto pendiente |
