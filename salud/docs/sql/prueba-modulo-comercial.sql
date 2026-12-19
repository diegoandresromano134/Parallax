-- ==========================================================================
-- Comprobaciones del esquema del Módulo Comercial (docs/sql/modulo-comercial.sql)
-- Correr en una base recién creada con el esquema:
--   psql -d prueba -X -t -A -f docs/sql/prueba-modulo-comercial.sql
-- Cada caso dice si tiene que fallar: los ERROR esperados son la prueba.
-- ==========================================================================
\set ON_ERROR_STOP 0
\set QUIET 1
-- Datos base
INSERT INTO usuarios (id, usuario, nombre, rol, hash_password) VALUES
 ('00000000-0000-0000-0000-00000000000a','diego','Diego Andrés Romano','admin','x'),
 ('00000000-0000-0000-0000-0000000000b1','broker1','Broker Uno','broker','x'),
 ('00000000-0000-0000-0000-0000000000b2','broker2','Broker Dos','broker','x'),
 ('00000000-0000-0000-0000-0000000000a1','audi','Auditora','auditor','x'),
 ('00000000-0000-0000-0000-0000000000c1','come','Comercial','comercial','x'),
 ('00000000-0000-0000-0000-0000000000d1','conta','Contable','contable','x');
\echo '1. Un segundo admin activo (debe fallar):'
INSERT INTO usuarios (usuario, nombre, rol, hash_password) VALUES ('otro','Otro Admin','admin','x');
INSERT INTO motivos (id, tipo, texto, orden) VALUES ('obs-codem','observada','CODEM con inconsistencias',1), ('rec-ddjj','rechazada','Falsedad en la declaración jurada de salud',2);
SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1'; SET app.usuario_nombre = 'Auditora'; SET app.usuario_rol = 'auditor';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, estado) VALUES
 ('10000000-0000-0000-0000-000000000001','FI-000001','00000000-0000-0000-0000-0000000000b1','care:hibrido','en_auditoria'),
 ('10000000-0000-0000-0000-000000000002','FI-000002','00000000-0000-0000-0000-0000000000b2','care:unico','en_auditoria');
\echo '2. Titular con CUIL que no corresponde al DNI (debe fallar):'
INSERT INTO integrantes (ficha_id, es_titular, orden, nombre, apellido, dni, cuit, nacionalidad) VALUES ('10000000-0000-0000-0000-000000000001', true, 0, 'Flor','Gómez','35123456','27999999999','Argentina');
\echo '3. Edad que no coincide con el nacimiento (debe fallar):'
INSERT INTO integrantes (ficha_id, es_titular, orden, nombre, apellido, dni, cuit, nacionalidad, nacimiento, edad) VALUES ('10000000-0000-0000-0000-000000000001', true, 0, 'Flor','Gómez','35123456','27351234569','Argentina','1990-05-10', 20);
INSERT INTO integrantes (ficha_id, es_titular, orden, nombre, apellido, dni, cuit, nacionalidad, nacimiento, edad) VALUES ('10000000-0000-0000-0000-000000000001', true, 0, 'Flor','Gómez','35123456','27351234569','Argentina','1990-05-10', 36);
INSERT INTO integrantes (ficha_id, es_titular, orden, nombre, apellido, dni, vinculo, edad) VALUES ('10000000-0000-0000-0000-000000000001', false, 1, 'Leo','Gómez','50111222','Hijo/a', 8);
\echo '4. DDJJ con Sí y sin detalle (debe fallar):'
INSERT INTO ddjj_respuestas SELECT id, 'cardio', 'broker', true, '' FROM integrantes WHERE dni='50111222';
\echo '5. Clave Fiscal con autogestión (debe fallar):'
UPDATE fichas SET arca_autogestion = true WHERE numero='FI-000001';
INSERT INTO arca_claves (ficha_id, kid, iv, tag, datos, guardada_por) VALUES ('10000000-0000-0000-0000-000000000001','k','\x00','\x00','\x00','00000000-0000-0000-0000-0000000000a1');
SELECT 'avisar_cambio_clave con autogestión = ' || avisar_cambio_clave FROM fichas WHERE numero='FI-000001';
\echo '6. Observar con un motivo de rechazo (debe fallar):'
UPDATE fichas SET estado='observada', observacion_motivo_id='rec-ddjj' WHERE numero='FI-000001';
UPDATE fichas SET estado='observada', observacion_motivo_id='obs-codem' WHERE numero='FI-000001';
SELECT 'audit log: ' || coalesce(de::text,'-') || ' -> ' || a || ' por ' || por_nombre FROM transiciones;
\echo '7. Borrar un motivo (debe fallar):'
DELETE FROM motivos WHERE id='obs-codem';
\echo '8. Documento permanente: borrar o modificar (deben fallar):'
INSERT INTO documentos (id, ficha_id, tipo, nombre, mime, tamano, sha256, storage_key) VALUES ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','grabacion_auditoria','llamada.mp3','audio/mpeg',10,repeat('a',64),'k1');
DELETE FROM documentos WHERE id='20000000-0000-0000-0000-000000000001';
UPDATE documentos SET nombre='otro' WHERE id='20000000-0000-0000-0000-000000000001';
INSERT INTO documentos (id, ficha_id, tipo, nombre, mime, tamano, sha256, storage_key) VALUES ('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','codem','codem.pdf','application/pdf',10,repeat('b',64),'k2');
DELETE FROM documentos WHERE id='20000000-0000-0000-0000-000000000002';
SELECT 'documento no permanente borrado: ' || (NOT EXISTS (SELECT 1 FROM documentos WHERE id='20000000-0000-0000-0000-000000000002'));
\echo '9. Firmas: override por la auditora y fuera de orden (deben fallar):'
UPDATE fichas SET estado='firma_medico' WHERE numero='FI-000002';
INSERT INTO firmas_ficha (ficha_id, orden, tipo, hash_documento, hash_evidencia, hash_anterior, firmado_en, texto_firmado, firma, clave_publica, hash_eslabon, firmante_id, firmante_nombre, evidencia)
 VALUES ('10000000-0000-0000-0000-000000000002',1,'override',repeat('1',64),repeat('2',64),repeat('0',64),now(),'t','f','p',repeat('3',64),'00000000-0000-0000-0000-0000000000a1','Auditora','{}');
INSERT INTO firmas_ficha (ficha_id, orden, tipo, hash_documento, hash_evidencia, hash_anterior, firmado_en, texto_firmado, firma, clave_publica, hash_eslabon, firmante_id, firmante_nombre, evidencia)
 VALUES ('10000000-0000-0000-0000-000000000002',2,'auditora',repeat('1',64),repeat('2',64),repeat('0',64),now(),'t','f','p',repeat('3',64),'00000000-0000-0000-0000-0000000000a1','Auditora','{}');
INSERT INTO firmas_ficha (ficha_id, orden, tipo, hash_documento, hash_evidencia, hash_anterior, firmado_en, texto_firmado, firma, clave_publica, hash_eslabon, firmante_id, firmante_nombre, evidencia)
 VALUES ('10000000-0000-0000-0000-000000000002',1,'auditora',repeat('1',64),repeat('2',64),repeat('0',64),now(),'t','f','p',repeat('3',64),'00000000-0000-0000-0000-0000000000a1','Auditora','{}');
\echo '   override del Administrador Principal con otro nombre (debe fallar), y con el suyo (ok):'
INSERT INTO firmas_ficha (ficha_id, orden, tipo, hash_documento, hash_evidencia, hash_anterior, firmado_en, texto_firmado, firma, clave_publica, hash_eslabon, firmante_id, firmante_nombre, evidencia)
 VALUES ('10000000-0000-0000-0000-000000000002',2,'override',repeat('1',64),repeat('2',64),repeat('3',64),now(),'t','f','p',repeat('4',64),'00000000-0000-0000-0000-00000000000a','Otro','{}');
INSERT INTO firmas_ficha (ficha_id, orden, tipo, hash_documento, hash_evidencia, hash_anterior, firmado_en, texto_firmado, firma, clave_publica, hash_eslabon, firmante_id, firmante_nombre, evidencia)
 VALUES ('10000000-0000-0000-0000-000000000002',2,'override',repeat('1',64),repeat('2',64),repeat('3',64),now(),'t','f','p',repeat('4',64),'00000000-0000-0000-0000-00000000000a','Diego Andrés Romano','{"reemplaza":"medico"}');
SELECT 'cadena: ' || string_agg(orden || ':' || tipo || ' ' || firmante_nombre, ', ' ORDER BY orden) FROM firmas_ficha;
\echo '   una tercera firma con la cadena completa (debe fallar):'
INSERT INTO firmas_ficha (ficha_id, orden, tipo, hash_documento, hash_evidencia, hash_anterior, firmado_en, texto_firmado, firma, clave_publica, hash_eslabon, firmante_id, firmante_nombre, evidencia)
 VALUES ('10000000-0000-0000-0000-000000000002',3,'medico',repeat('1',64),repeat('2',64),repeat('4',64),now(),'t','f','p',repeat('5',64),'00000000-0000-0000-0000-00000000000a','Diego Andrés Romano','{}');
\echo '10. Rechazar sin motivo (debe fallar), con motivo (va a la lista negra):'
UPDATE fichas SET estado='rechazada' WHERE numero='FI-000001';
UPDATE fichas SET estado='rechazada', rechazo_motivo_id='rec-ddjj' WHERE numero='FI-000001';
SELECT 'lista negra: ' || string_agg(tipo || ' ' || valor || ' (' || de || ')', ', ' ORDER BY tipo, valor) FROM lista_negra;
\echo '    cargar de nuevo el DNI del hijo en otra Ficha (debe fallar):'
INSERT INTO integrantes (ficha_id, es_titular, orden, nombre, apellido, dni, vinculo, edad) VALUES ('10000000-0000-0000-0000-000000000002', false, 1, 'Leo','Gómez','50111222','Hijo/a', 8);
\echo '    borrar de la lista negra (debe fallar):'
DELETE FROM lista_negra;
\echo '11. Chat: broker en un grupo o en el canal de otro, y un contable en un canal de broker (deben fallar):'
INSERT INTO salas_chat (id, tipo, broker_id) VALUES ('brk_1','broker','00000000-0000-0000-0000-0000000000b1');
INSERT INTO salas_chat (id, tipo, nombre) VALUES ('grp_1','grupo','Auditoría');
INSERT INTO sala_miembros VALUES ('grp_1','00000000-0000-0000-0000-0000000000b1','miembro',0);
INSERT INTO sala_miembros VALUES ('brk_1','00000000-0000-0000-0000-0000000000b2','broker',0);
INSERT INTO sala_miembros VALUES ('brk_1','00000000-0000-0000-0000-0000000000d1','equipo',0);
INSERT INTO sala_miembros VALUES ('brk_1','00000000-0000-0000-0000-0000000000b1','broker',0), ('brk_1','00000000-0000-0000-0000-0000000000c1','equipo',0);
\echo '    segundo canal para el mismo broker (debe fallar):'
INSERT INTO salas_chat (id, tipo, broker_id) VALUES ('brk_1b','broker','00000000-0000-0000-0000-0000000000b1');
\echo '    mensaje del bot sin la plantilla (debe fallar) y con la plantilla (ok):'
INSERT INTO mensajes (sala_id, seq, tipo, texto, ficha) VALUES ('brk_1', 1, 'bot', 'x', '{"afiliado":"Flor"}');
INSERT INTO mensajes (sala_id, seq, tipo, texto, ficha) VALUES ('brk_1', 1, 'bot', 'Afiliado: Flor Gómez', '{"afiliado":"Flor Gómez","cuit":"27-35123456-9","estado":{"id":"rechazada","color":"rojo"}}');
\echo '12. Seguridad por fila. Vista del broker 2:'
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE rol_broker; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b2';
SELECT 'broker2 ve: ' || coalesce(string_agg(numero, ', '), 'nada') FROM fichas_broker;
SELECT 'broker2 documentos: ' || count(*) FROM documentos_broker;
\echo '    y no puede leer la tabla interna (debe fallar):'
SELECT count(*) FROM fichas;
ROLLBACK;
\echo '    Políticas con el usuario de la aplicación (no dueño):'
DROP ROLE IF EXISTS app_salud; CREATE ROLE app_salud NOLOGIN;
GRANT SELECT, INSERT, UPDATE ON fichas, integrantes, documentos TO app_salud;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
SELECT 'broker1 en la tabla ve: ' || coalesce(string_agg(numero, ', '), 'nada') FROM fichas;
SELECT 'broker1 documentos (sin internos): ' || count(*) FROM documentos;
\echo '    broker1 edita la Ficha de broker2 (no la ve: 0 filas):'
UPDATE fichas SET plan_comercial_id = 'x' WHERE numero = 'FI-000002';
ROLLBACK;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'comercial'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000c1';
SELECT 'comercial ve: ' || string_agg(numero, ', ' ORDER BY numero) FROM fichas;
ROLLBACK;
\echo '13. Aporte mínimo PMO: el broker y la auditora no lo cambian (deben fallar); Comercial sí:'
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE parametros_ventas SET aporte_minimo_pmo = 1000;
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE parametros_ventas SET aporte_minimo_pmo = 1000;
SET app.usuario_rol = 'comercial'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000c1';
UPDATE parametros_ventas SET aporte_minimo_pmo = 18500;
SELECT 'mínimo: ' || aporte_minimo_pmo || ', cambiado por ' || (SELECT nombre FROM usuarios WHERE id = actualizado_por) FROM parametros_ventas;
SELECT 'historial: ' || string_agg(anterior || ' -> ' || monto, ', ') FROM aporte_minimo_historial;
\echo '    monto cero, o 17 en lugar de 17.000 (deben fallar):'
UPDATE parametros_ventas SET aporte_minimo_pmo = 0;
UPDATE parametros_ventas SET aporte_minimo_pmo = 17;
\echo '14. Enviar un Plan Único con un aporte menor al mínimo (debe fallar), y con el aporte suficiente (ok):'
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, aporte_per_capita) VALUES ('10000000-0000-0000-0000-000000000003','FI-000003','00000000-0000-0000-0000-0000000000b1','care:unico', 15000);
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, cuit, nacionalidad) VALUES ('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000003', true, 0, 'Paula','Romero','30111222','27301112225','Argentina');
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000003';
UPDATE fichas SET aporte_per_capita = 42000 WHERE numero = 'FI-000003';
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000003';
\echo '    un Génesis Directo no tiene mínimo (ok):'
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id) VALUES ('10000000-0000-0000-0000-000000000004','FI-000004','00000000-0000-0000-0000-0000000000b1','care:directo');
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000004';
SELECT 'enviadas: ' || string_agg(numero || ' ' || estado, ', ' ORDER BY numero) FROM fichas WHERE numero IN ('FI-000003', 'FI-000004');
\echo '15. Ficha enviada: el broker no cambia datos, ni el titular, ni sube documentos (deben fallar):'
UPDATE fichas SET aporte_per_capita = 43000 WHERE numero = 'FI-000003';
UPDATE integrantes SET nombre = 'Otra' WHERE id = '30000000-0000-0000-0000-000000000001';
INSERT INTO documentos (ficha_id, tipo, nombre, mime, tamano, sha256, storage_key) VALUES ('10000000-0000-0000-0000-000000000003','codem','codem.pdf','application/pdf',10,repeat('c',64),'k3');
\echo '16. Observar: permisos inventados o el grupo familiar sin su DDJJ (deben fallar):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{inventado}' WHERE numero = 'FI-000003';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{grupo}' WHERE numero = 'FI-000003';
\echo '    observada con «Datos laborales» y «Sábana de aportes» (ok):'
UPDATE fichas SET estado = 'observada', estado_antes_de_observar = 'enviada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{laboral,doc:sabana}' WHERE numero = 'FI-000003';
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
\echo '    el broker cambia el plan, los permisos o el titular, o sube el CODEM (deben fallar):'
UPDATE fichas SET plan_unidad_id = 'care:directo' WHERE numero = 'FI-000003';
UPDATE fichas SET observacion_permisos = '{laboral,doc:sabana,titular}' WHERE numero = 'FI-000003';
UPDATE integrantes SET nombre = 'Otra' WHERE id = '30000000-0000-0000-0000-000000000001';
INSERT INTO documentos (ficha_id, tipo, nombre, mime, tamano, sha256, storage_key) VALUES ('10000000-0000-0000-0000-000000000003','codem','codem.pdf','application/pdf',10,repeat('c',64),'k3');
\echo '    corrige lo habilitado (ok): el aporte y la sábana'
UPDATE fichas SET aporte_per_capita = 16000 WHERE numero = 'FI-000003';
INSERT INTO documentos (ficha_id, tipo, nombre, mime, tamano, sha256, storage_key) VALUES ('10000000-0000-0000-0000-000000000003','sabana','sabana.pdf','application/pdf',10,repeat('d',64),'k4');
\echo '    reenvía con el aporte bajo el mínimo (debe fallar), y corregido (ok):'
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000003';
UPDATE fichas SET aporte_per_capita = 43000 WHERE numero = 'FI-000003';
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000003';
SELECT 'FI-000003: ' || estado || ', aporte ' || aporte_per_capita || ', documentos: ' || (SELECT string_agg(tipo, ', ') FROM documentos WHERE ficha_id = '10000000-0000-0000-0000-000000000003') FROM fichas WHERE numero = 'FI-000003';
\echo '17. Observada con «Datos del titular»: el nombre en blanco (debe fallar), corregido (ok):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'observada', observacion_permisos = '{titular}' WHERE numero = 'FI-000003';
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE integrantes SET nombre = '  ' WHERE id = '30000000-0000-0000-0000-000000000001';
UPDATE integrantes SET nombre = 'Paula Andrea' WHERE id = '30000000-0000-0000-0000-000000000001';
\echo '    quitar al titular, o sumar un familiar sin «Grupo familiar» (deben fallar):'
DELETE FROM integrantes WHERE id = '30000000-0000-0000-0000-000000000001';
INSERT INTO integrantes (ficha_id, es_titular, orden, nombre, apellido, dni, vinculo, edad) VALUES ('10000000-0000-0000-0000-000000000003', false, 1, 'Tomás','Romero','55111222','Hijo/a', 5);
SELECT 'titular: ' || nombre || ' ' || apellido FROM integrantes WHERE id = '30000000-0000-0000-0000-000000000001';
\echo '18. Estado 4: el broker informa la autogestión (ok), pero no cambia otros datos (debe fallar):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'traspaso' WHERE numero = 'FI-000003';
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET arca_autogestion = true WHERE numero = 'FI-000003';
UPDATE fichas SET aporte_per_capita = 50000 WHERE numero = 'FI-000003';
SELECT 'FI-000003 en ' || estado || ': autogestión ' || arca_autogestion || ', avisar cambio de clave ' || avisar_cambio_clave FROM fichas WHERE numero = 'FI-000003';
\echo '19. Observada con «Datos laborales»: el broker baja el aporte y después le sacan el permiso;'
\echo '    el reenvío igual controla el mínimo (debe fallar), y con el aporte corregido (ok):'
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, aporte_per_capita) VALUES ('10000000-0000-0000-0000-000000000005','FI-000005','00000000-0000-0000-0000-0000000000b1','care:unico', 42000);
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, cuit, nacionalidad) VALUES ('30000000-0000-0000-0000-000000000005','10000000-0000-0000-0000-000000000005', true, 0, 'Lucía','Benítez','30555666','27305556661','Argentina');
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000005';
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'observada', estado_antes_de_observar = 'enviada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{laboral,doc:sabana}' WHERE numero = 'FI-000005';
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET aporte_per_capita = 5000 WHERE numero = 'FI-000005';
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET observacion_permisos = '{doc:sabana}' WHERE numero = 'FI-000005';
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
SELECT 'FI-000005: permisos ' || observacion_permisos::text || ', cambió ' || correccion_partes::text || ', aporte ' || aporte_per_capita FROM fichas WHERE numero = 'FI-000005';
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000005';
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET observacion_permisos = '{laboral,doc:sabana}' WHERE numero = 'FI-000005';
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET aporte_per_capita = 43000 WHERE numero = 'FI-000005';
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000005';
SELECT 'FI-000005: ' || estado || ', aporte ' || aporte_per_capita FROM fichas WHERE numero = 'FI-000005';
\echo '    una observación nueva empieza sin correcciones registradas:'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'observada', estado_antes_de_observar = 'enviada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:codem}' WHERE numero = 'FI-000005';
SELECT 'FI-000005 observada de nuevo: cambió ' || correccion_partes::text FROM fichas WHERE numero = 'FI-000005';
\echo '20. Observada en el Estado 4 (después del Médico Auditor): habilitar datos (debe fallar), solo documentos (ok):'
UPDATE fichas SET estado = 'observada', estado_antes_de_observar = 'traspaso', observacion_motivo_id = 'obs-codem', observacion_permisos = '{titular,doc:codem}' WHERE numero = 'FI-000003';
UPDATE fichas SET estado = 'observada', estado_antes_de_observar = 'traspaso', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:codem}' WHERE numero = 'FI-000003';
SELECT 'FI-000003: ' || estado || ' desde ' || estado_antes_de_observar || ', permisos ' || observacion_permisos::text FROM fichas WHERE numero = 'FI-000003';
RESET app.usuario_rol; RESET app.usuario_id;
