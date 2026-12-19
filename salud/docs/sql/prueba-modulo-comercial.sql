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
GRANT SELECT, INSERT, UPDATE ON fichas, integrantes, documentos TO app_salud; GRANT EXECUTE ON FUNCTION aporte_minimo(), clave_guardada(uuid), integrante_existe(uuid) TO app_salud;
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
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{laboral,doc:sabana}' WHERE numero = 'FI-000003';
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
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{titular}' WHERE numero = 'FI-000003';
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
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{laboral,doc:sabana}' WHERE numero = 'FI-000005';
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
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:codem}' WHERE numero = 'FI-000005';
SELECT 'FI-000005 observada de nuevo: cambió ' || correccion_partes::text FROM fichas WHERE numero = 'FI-000005';
\echo '20. Observada en el Estado 4 (después del Médico Auditor): habilitar datos (debe fallar), solo documentos (ok):'
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{titular,doc:codem}' WHERE numero = 'FI-000003';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:codem}' WHERE numero = 'FI-000003';
SELECT 'FI-000003: ' || estado || ' desde ' || estado_antes_de_observar || ', permisos ' || observacion_permisos::text FROM fichas WHERE numero = 'FI-000003';
\echo '21. El broker no salta al Estado 4, con el usuario de la aplicación: de borrador o de observada a traspaso (deben fallar):'
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, aporte_per_capita) VALUES
 ('10000000-0000-0000-0000-000000000006','FI-000006','00000000-0000-0000-0000-0000000000b1','care:unico', 5000),
 ('10000000-0000-0000-0000-000000000007','FI-000007','00000000-0000-0000-0000-0000000000b1','care:unico', 42000);
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000007';
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:sabana}' WHERE numero = 'FI-000007';
RESET app.usuario_rol; RESET app.usuario_id;
-- Lo que los triggers de fichas leen con el usuario de la aplicación. El aporte mínimo y el audit log los leen y los
-- escriben funciones de la base (1.3 y 1.8): el usuario de la aplicación no necesita permisos sobre esas tablas
GRANT SELECT ON planes_unidad, motivos TO app_salud;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET estado = 'traspaso' WHERE numero = 'FI-000006';
ROLLBACK;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET estado = 'traspaso' WHERE numero = 'FI-000007';
ROLLBACK;
\echo '    con el mismo usuario reenvía la observada (ok); envía el borrador con el aporte bajo el mínimo (debe fallar), y corregido (ok):'
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000007';
COMMIT;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000006';
ROLLBACK;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET aporte_per_capita = 42000 WHERE numero = 'FI-000006';
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000006';
COMMIT;
\echo '    en el Estado 4 informa la autogestión (ok), pero no la pasa a por aprobar (debe fallar):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'traspaso' WHERE numero = 'FI-000007';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET arca_autogestion = true WHERE numero = 'FI-000007';
COMMIT;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET estado = 'por_aprobar' WHERE numero = 'FI-000007';
ROLLBACK;
SELECT 'FI-000006: ' || f6.estado || '; FI-000007: ' || f7.estado || ', autogestión ' || f7.arca_autogestion FROM fichas f6, fichas f7 WHERE f6.numero = 'FI-000006' AND f7.numero = 'FI-000007';
SELECT 'pasos del broker: ' || string_agg(f.numero || ' ' || t.de || ' -> ' || t.a, ', ' ORDER BY t.id) FROM transiciones t JOIN fichas f ON f.id = t.ficha_id WHERE t.por_rol = 'broker' AND f.numero IN ('FI-000006', 'FI-000007');
\echo '22. Rodeo por el borrador: el broker pasa la observada a borrador, o un borrador a observada (deben fallar):'
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, aporte_per_capita) VALUES
 ('10000000-0000-0000-0000-000000000008','FI-000008','00000000-0000-0000-0000-0000000000b1','care:unico', 42000),
 ('10000000-0000-0000-0000-000000000009','FI-000009','00000000-0000-0000-0000-0000000000b1','care:unico', 42000);
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000008';
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{laboral,doc:sabana}' WHERE numero = 'FI-000008';
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET estado = 'borrador' WHERE numero = 'FI-000008';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem' WHERE numero = 'FI-000009';
\echo '    con el usuario de la aplicación, de observada a borrador (debe fallar):'
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET estado = 'borrador' WHERE numero = 'FI-000008';
ROLLBACK;
SELECT 'FI-000008: ' || f8.estado || ', plan ' || f8.plan_unidad_id || ', aporte ' || f8.aporte_per_capita || '; FI-000009: ' || f9.estado FROM fichas f8, fichas f9 WHERE f8.numero = 'FI-000008' AND f9.numero = 'FI-000009';
\echo '23. De dónde viene la observación lo anota la base. Observada desde traspaso sin decirlo, con «Datos del titular» (debe fallar),'
\echo '    y solo con documentos (ok):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, estado, aporte_per_capita) VALUES
 ('10000000-0000-0000-0000-000000000010','FI-000010','00000000-0000-0000-0000-0000000000b1','care:unico','traspaso', 42000);
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{titular}' WHERE numero = 'FI-000010';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:codem}' WHERE numero = 'FI-000010';
SELECT 'FI-000010: ' || estado || ' desde ' || estado_antes_de_observar || ', permisos ' || observacion_permisos::text FROM fichas WHERE numero = 'FI-000010';
\echo '    el broker lo cambia a en_auditoria (con el usuario de la aplicación) o a aprobada, y la auditora para habilitar datos (deben fallar):'
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET estado_antes_de_observar = 'en_auditoria' WHERE numero = 'FI-000010';
ROLLBACK;
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET estado_antes_de_observar = 'aprobada' WHERE numero = 'FI-000010';
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado_antes_de_observar = 'en_auditoria', observacion_permisos = '{titular,doc:codem}' WHERE numero = 'FI-000010';
\echo '    FI-000007 se observó en el Estado 1 y ahora está en traspaso: el valor viejo no cuenta (debe fallar):'
SELECT 'FI-000007: ' || estado || ', la observación anterior venía de ' || estado_antes_de_observar FROM fichas WHERE numero = 'FI-000007';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{titular}' WHERE numero = 'FI-000007';
\echo '    una observada sin de dónde viene (debe fallar):'
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, estado, observacion_motivo_id) VALUES
 ('10000000-0000-0000-0000-000000000011','FI-000011','00000000-0000-0000-0000-0000000000b1','care:unico','observada','obs-codem');
\echo '24. Empezada la gestión de ARCA, una observación habilita solo documentos aunque la Ficha vuelva a firmarse.'
\echo '    En el Estado 4 el broker carga la Clave Fiscal (ok); en FI-000013 Administración sube el QR y destruye la clave:'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, estado, aporte_per_capita) VALUES
 ('10000000-0000-0000-0000-000000000012','FI-000012','00000000-0000-0000-0000-0000000000b1','care:unico','traspaso', 42000),
 ('10000000-0000-0000-0000-000000000013','FI-000013','00000000-0000-0000-0000-0000000000b1','care:unico','traspaso', 42000),
 ('10000000-0000-0000-0000-000000000014','FI-000014','00000000-0000-0000-0000-0000000000b1','care:unico','traspaso', 42000);
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO arca_claves (ficha_id, kid, iv, tag, datos, guardada_por) VALUES
 ('10000000-0000-0000-0000-000000000012','k','\x00','\x00','\x00','00000000-0000-0000-0000-0000000000b1'),
 ('10000000-0000-0000-0000-000000000013','k','\x00','\x00','\x00','00000000-0000-0000-0000-0000000000b1');
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO documentos (ficha_id, tipo, nombre, mime, tamano, sha256, storage_key) VALUES ('10000000-0000-0000-0000-000000000013','qr_arca','qr.png','image/png',10,repeat('e',64),'k5');
DELETE FROM arca_claves WHERE ficha_id = '10000000-0000-0000-0000-000000000013';
SELECT 'claves guardadas: ' || string_agg(f.numero, ', ') FROM arca_claves c JOIN fichas f ON f.id = c.ficha_id WHERE f.numero IN ('FI-000012', 'FI-000013', 'FI-000014');
\echo '    observadas en el Estado 4 por el CODEM (ok); el broker sube el CODEM nuevo y las reenvía (ok):'
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:codem}' WHERE numero IN ('FI-000012', 'FI-000013', 'FI-000014');
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO documentos (ficha_id, tipo, nombre, mime, tamano, sha256, storage_key) VALUES ('10000000-0000-0000-0000-000000000012','codem','codem.pdf','application/pdf',10,repeat('f',64),'k6');
UPDATE fichas SET estado = 'enviada' WHERE numero IN ('FI-000012', 'FI-000013', 'FI-000014');
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
\echo '    antes de volver a su paso, observarla con «Datos del titular» (debe fallar):'
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{titular}' WHERE numero = 'FI-000012';
\echo '    vuelven a la firma de la auditora: observarlas con datos (deben fallar), solo con documentos (ok),'
\echo '    y sumarle «Datos laborales» después (debe fallar):'
UPDATE fichas SET estado = 'firma_auditora' WHERE numero IN ('FI-000012', 'FI-000013', 'FI-000014');
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{titular}' WHERE numero = 'FI-000012';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{laboral}' WHERE numero = 'FI-000013';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:codem}' WHERE numero IN ('FI-000012', 'FI-000013');
UPDATE fichas SET observacion_permisos = '{laboral,doc:codem}' WHERE numero = 'FI-000012';
\echo '    sin gestión de ARCA (FI-000014), al volver a firmar sí se habilitan datos (ok):'
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{titular}' WHERE numero = 'FI-000014';
SELECT 'otra vez a la firma: ' || string_agg(numero || ' ' || estado || ' desde ' || estado_antes_de_observar || ' ' || observacion_permisos::text, ', ' ORDER BY numero) FROM fichas WHERE numero IN ('FI-000012', 'FI-000013', 'FI-000014');
\echo '25. Observada en el Estado 4, corregida y reenviada: queda en enviada, pero sigue contando como posterior al Médico Auditor.'
-- Lo que el usuario de la aplicación necesita en los casos que siguen: borrar en el borrador, la DDJJ y la Clave Fiscal
-- (la lista negra que revisan los integrantes la lee una función de la base, 1.8). Con ON_ERROR_ROLLBACK, un error
-- deshace solo esa sentencia y la transacción sigue: así cada caso que tiene que fallar va junto al que tiene que pasar.
GRANT DELETE ON integrantes, documentos TO app_salud;
GRANT SELECT, INSERT, UPDATE, DELETE ON ddjj_respuestas, arca_claves TO app_salud;
\set ON_ERROR_ROLLBACK on
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, estado) VALUES
 ('10000000-0000-0000-0000-000000000015','FI-000015','00000000-0000-0000-0000-0000000000b1','care:directo','por_aprobar'),
 ('10000000-0000-0000-0000-000000000016','FI-000016','00000000-0000-0000-0000-0000000000b1','care:directo','en_auditoria');
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, cuit, nacionalidad) VALUES
 ('30000000-0000-0000-0000-000000000015','10000000-0000-0000-0000-000000000015', true, 0, 'Sofía','Luna','31222333','27312223334','Argentina'),
 ('30000000-0000-0000-0000-000000000016','10000000-0000-0000-0000-000000000016', true, 0, 'Martín','Sosa','32333444','20323334445','Argentina');
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:codem}' WHERE numero IN ('FI-000015', 'FI-000016');
\echo '    el broker sube el CODEM y las reenvía, con el usuario de la aplicación (ok):'
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO documentos (ficha_id, tipo, nombre, mime, tamano, sha256, storage_key) VALUES
 ('10000000-0000-0000-0000-000000000015','codem','codem.pdf','application/pdf',10,repeat('1',64),'k15'),
 ('10000000-0000-0000-0000-000000000016','codem','codem.pdf','application/pdf',10,repeat('2',64),'k16');
UPDATE fichas SET estado = 'enviada' WHERE numero IN ('FI-000015', 'FI-000016');
COMMIT;
SELECT string_agg(numero || ' ' || estado || ' (la observación venía de ' || estado_antes_de_observar || ')', ', ' ORDER BY numero) FROM fichas WHERE numero IN ('FI-000015', 'FI-000016');
\echo '    observar otra vez FI-000015 con «Datos del titular» (debe fallar), solo con documentos (ok);'
\echo '    FI-000016 venía del Estado 1: con «Datos del titular» (ok):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{titular}' WHERE numero = 'FI-000015';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:codem}' WHERE numero = 'FI-000015';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{titular}' WHERE numero = 'FI-000016';
\echo '    el broker cambia el titular de FI-000015 (debe fallar) y el de FI-000016 (ok):'
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE integrantes SET nombre = 'Otra', apellido = 'Persona' WHERE id = '30000000-0000-0000-0000-000000000015';
UPDATE integrantes SET nombre = 'Martín José' WHERE id = '30000000-0000-0000-0000-000000000016';
COMMIT;
SELECT string_agg(f.numero || ' ' || f.estado || ' desde ' || f.estado_antes_de_observar || ' ' || f.observacion_permisos::text || ', titular ' || i.nombre || ' ' || i.apellido, '; ' ORDER BY f.numero)
FROM fichas f JOIN integrantes i ON i.ficha_id = f.id WHERE f.numero IN ('FI-000015', 'FI-000016');
\echo '26. Un integrante o una respuesta de la DDJJ no se pasa de una Ficha enviada a un borrador.'
\echo '    Con el usuario de la aplicación, el broker carga FI-000017 completa y la envía, y arma el borrador FI-000018 (ok):'
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, aporte_per_capita) VALUES
 ('10000000-0000-0000-0000-000000000017','FI-000017','00000000-0000-0000-0000-0000000000b1','care:hibrido', 42000),
 ('10000000-0000-0000-0000-000000000018','FI-000018','00000000-0000-0000-0000-0000000000b1','care:hibrido', 42000);
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, cuit, nacionalidad) VALUES
 ('30000000-0000-0000-0000-000000000017','10000000-0000-0000-0000-000000000017', true, 0, 'Carla','Díaz','33444555','27334445556','Argentina'),
 ('30000000-0000-0000-0000-000000000018','10000000-0000-0000-0000-000000000018', true, 0, 'Pedro','Paz','34555666','20345556667','Argentina');
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, vinculo, edad) VALUES
 ('30000000-0000-0000-0000-000000000171','10000000-0000-0000-0000-000000000017', false, 1, 'Bruno','Díaz','56111222','Hijo/a', 6);
INSERT INTO ddjj_respuestas VALUES
 ('30000000-0000-0000-0000-000000000017','cardio','broker', true, 'Hipertensión'),
 ('30000000-0000-0000-0000-000000000017','oncologica','broker', true, 'Cáncer de mama en 2019'),
 ('30000000-0000-0000-0000-000000000018','respiratoria','broker', false, NULL);
INSERT INTO documentos (id, ficha_id, tipo, nombre, mime, tamano, sha256, storage_key) VALUES
 ('20000000-0000-0000-0000-000000000171','10000000-0000-0000-0000-000000000017','codem','codem.pdf','application/pdf',10,repeat('3',64),'k17-codem'),
 ('20000000-0000-0000-0000-000000000172','10000000-0000-0000-0000-000000000017','dni_frente','dni.jpg','image/jpeg',10,repeat('4',64),'k17-dni');
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000017';
COMMIT;
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'traspaso' WHERE numero = 'FI-000017';
\echo '    con FI-000017 en el Estado 4, pasar su DDJJ o el hijo al borrador (deben fallar):'
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE ddjj_respuestas SET integrante_id = '30000000-0000-0000-0000-000000000018' WHERE integrante_id = '30000000-0000-0000-0000-000000000017';
UPDATE integrantes SET ficha_id = '10000000-0000-0000-0000-000000000018' WHERE id = '30000000-0000-0000-0000-000000000171';
COMMIT;
\echo '    sin el usuario de la aplicación, pasar el titular al borrador (debe fallar):'
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE integrantes SET ficha_id = '10000000-0000-0000-0000-000000000018' WHERE id = '30000000-0000-0000-0000-000000000017';
\echo '    en el borrador FI-000018 corrige el titular y la DDJJ, y suma y quita un familiar con su DDJJ (ok):'
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE integrantes SET nombre = 'Pedro Luis' WHERE id = '30000000-0000-0000-0000-000000000018';
UPDATE ddjj_respuestas SET respuesta = true, detalle = 'Asma leve' WHERE integrante_id = '30000000-0000-0000-0000-000000000018';
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, vinculo, edad) VALUES
 ('30000000-0000-0000-0000-000000000181','10000000-0000-0000-0000-000000000018', false, 1, 'Ana','Paz','59111222','Hijo/a', 3);
INSERT INTO ddjj_respuestas VALUES ('30000000-0000-0000-0000-000000000181','cardio','broker', false, NULL);
DELETE FROM ddjj_respuestas WHERE integrante_id = '30000000-0000-0000-0000-000000000181';
DELETE FROM integrantes WHERE id = '30000000-0000-0000-0000-000000000181';
COMMIT;
SELECT f.numero || ' ' || f.estado || ': ' || string_agg(i.nombre || ' ' || i.apellido || CASE WHEN i.es_titular THEN ' (titular)' ELSE '' END, ', ' ORDER BY i.orden)
       || '; DDJJ ' || (SELECT string_agg(r.pregunta_id || ' ' || r.detalle, ', ' ORDER BY r.pregunta_id) FROM ddjj_respuestas r JOIN integrantes x ON x.id = r.integrante_id WHERE x.ficha_id = f.id)
FROM fichas f JOIN integrantes i ON i.ficha_id = f.id WHERE f.numero IN ('FI-000017', 'FI-000018') GROUP BY f.id, f.numero, f.estado ORDER BY f.numero;
\echo '27. Observada con «Grupo familiar» y sin «Datos del titular»: el broker pasa el titular a familiar, lo cambia o lo quita (deben fallar):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, estado, aporte_per_capita) VALUES
 ('10000000-0000-0000-0000-000000000019','FI-000019','00000000-0000-0000-0000-0000000000b1','care:hibrido','en_auditoria', 42000);
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, cuit, nacionalidad) VALUES
 ('30000000-0000-0000-0000-000000000019','10000000-0000-0000-0000-000000000019', true, 0, 'Lucía','Vera','35666777','27356667778','Argentina');
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, vinculo, edad) VALUES
 ('30000000-0000-0000-0000-000000000191','10000000-0000-0000-0000-000000000019', false, 1, 'Ema','Vera','57111222','Hijo/a', 4);
INSERT INTO ddjj_respuestas VALUES ('30000000-0000-0000-0000-000000000191','cardio','broker', false, NULL);
INSERT INTO documentos (id, ficha_id, tipo, nombre, mime, tamano, sha256, storage_key) VALUES
 ('20000000-0000-0000-0000-000000000191','10000000-0000-0000-0000-000000000019','partida','partida.pdf','application/pdf',10,repeat('5',64),'k19-partida');
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{grupo,ddjj,doc:partida,doc:dni_familiar}' WHERE numero = 'FI-000019';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE integrantes SET es_titular = false, vinculo = 'Cónyuge' WHERE id = '30000000-0000-0000-0000-000000000019';
UPDATE integrantes SET apellido = 'Distinta' WHERE id = '30000000-0000-0000-0000-000000000019';
DELETE FROM integrantes WHERE id = '30000000-0000-0000-0000-000000000019';
COMMIT;
\echo '    con «Datos del titular» también: pasarlo a familiar, quitarlo o hacer titular a la hija (deben fallar);'
\echo '    corrige el nombre del titular, suma un hijo con su DDJJ, quita a la hija con la suya, suma la partida nueva y reenvía (ok):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET observacion_permisos = '{titular,grupo,ddjj,doc:partida,doc:dni_familiar}' WHERE numero = 'FI-000019';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE integrantes SET es_titular = false, vinculo = 'Cónyuge' WHERE id = '30000000-0000-0000-0000-000000000019';
DELETE FROM integrantes WHERE id = '30000000-0000-0000-0000-000000000019';
UPDATE integrantes SET es_titular = true WHERE id = '30000000-0000-0000-0000-000000000191';
UPDATE integrantes SET nombre = 'Lucía Inés' WHERE id = '30000000-0000-0000-0000-000000000019';
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, vinculo, edad) VALUES
 ('30000000-0000-0000-0000-000000000192','10000000-0000-0000-0000-000000000019', false, 2, 'Juan','Vera','58111222','Hijo/a', 2);
INSERT INTO ddjj_respuestas VALUES ('30000000-0000-0000-0000-000000000192','respiratoria','broker', true, 'Bronquiolitis a los 6 meses');
DELETE FROM ddjj_respuestas WHERE integrante_id = '30000000-0000-0000-0000-000000000191';
DELETE FROM integrantes WHERE id = '30000000-0000-0000-0000-000000000191';
INSERT INTO documentos (id, ficha_id, tipo, nombre, mime, tamano, sha256, storage_key, reemplaza_a) VALUES
 ('20000000-0000-0000-0000-000000000192','10000000-0000-0000-0000-000000000019','partida','partida-juan.pdf','application/pdf',10,repeat('6',64),'k19-partida2','20000000-0000-0000-0000-000000000191');
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000019';
COMMIT;
SELECT 'FI-000019 ' || estado || ', permisos ' || observacion_permisos::text
       || ': ' || (SELECT string_agg(i.nombre || ' ' || i.apellido || CASE WHEN i.es_titular THEN ' (titular)' ELSE '' END, ', ' ORDER BY i.orden) FROM integrantes i WHERE i.ficha_id = f.id)
       || '; DDJJ ' || (SELECT string_agg(i.nombre || ' ' || r.pregunta_id, ', ') FROM ddjj_respuestas r JOIN integrantes i ON i.id = r.integrante_id WHERE i.ficha_id = f.id)
       || '; partidas ' || (SELECT string_agg(d.nombre || CASE WHEN d.reemplaza_a IS NOT NULL THEN ' (versión nueva)' ELSE '' END, ', ' ORDER BY d.nombre) FROM documentos d WHERE d.ficha_id = f.id AND d.tipo = 'partida')
FROM fichas f WHERE f.numero = 'FI-000019';
\echo '28. La DDJJ de la Ficha de otro broker. FI-000020 es de broker2; con el usuario de la aplicación, broker1 no la lee,'
\echo '    no la cambia (0 filas) y no le suma respuestas (debe fallar):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, estado) VALUES
 ('10000000-0000-0000-0000-000000000020','FI-000020','00000000-0000-0000-0000-0000000000b2','care:hibrido','firma_medico');
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, cuit, nacionalidad) VALUES
 ('30000000-0000-0000-0000-000000000020','10000000-0000-0000-0000-000000000020', true, 0, 'Marta','Ríos','36777888','27367778889','Argentina');
INSERT INTO ddjj_respuestas VALUES ('30000000-0000-0000-0000-000000000020','cardio','broker', true, 'Infarto en 2020');
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
SELECT 'broker1 lee la DDJJ de FI-000020: ' || count(*) || ' respuestas' FROM ddjj_respuestas WHERE integrante_id = '30000000-0000-0000-0000-000000000020';
WITH c AS (UPDATE ddjj_respuestas SET respuesta = false, detalle = NULL WHERE integrante_id = '30000000-0000-0000-0000-000000000020' RETURNING 1)
SELECT 'broker1 cambia la DDJJ de FI-000020: ' || count(*) || ' filas' FROM c;
INSERT INTO ddjj_respuestas VALUES ('30000000-0000-0000-0000-000000000020','renal','broker', true, 'puesto por broker1');
\echo '    en su borrador, una respuesta como si fuera del afiliado (debe fallar), y la suya (ok):'
INSERT INTO ddjj_respuestas VALUES ('30000000-0000-0000-0000-000000000018','renal','afiliado', false, NULL);
INSERT INTO ddjj_respuestas VALUES ('30000000-0000-0000-0000-000000000018','renal','broker', false, NULL);
COMMIT;
\echo '    sin el usuario de la aplicación, broker1 cambia la DDJJ de FI-000020 (debe fallar):'
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE ddjj_respuestas SET respuesta = false, detalle = NULL WHERE integrante_id = '30000000-0000-0000-0000-000000000020';
SELECT 'FI-000020 (de broker2) DDJJ: ' || string_agg(pregunta_id || ' ' || respuesta || ' ' || coalesce(detalle, ''), ', ') FROM ddjj_respuestas WHERE integrante_id = '30000000-0000-0000-0000-000000000020';
\echo '29. Documentos después del envío: en FI-000017 (Estado 4), cambiar el archivo del CODEM o borrar el DNI, con el usuario'
\echo '    de la aplicación y sin él (deben fallar):'
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE documentos SET sha256 = repeat('0', 64), storage_key = 'otro-archivo', nombre = 'codem-falso.pdf' WHERE id = '20000000-0000-0000-0000-000000000171';
DELETE FROM documentos WHERE id = '20000000-0000-0000-0000-000000000172';
COMMIT;
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE documentos SET storage_key = 'otro-archivo' WHERE id = '20000000-0000-0000-0000-000000000171';
DELETE FROM documentos WHERE id = '20000000-0000-0000-0000-000000000172';
\echo '    en el borrador FI-000018 sube, reemplaza y borra (ok); un contrato, o una versión nueva de un documento de FI-000017 (deben fallar):'
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO documentos (id, ficha_id, tipo, nombre, mime, tamano, sha256, storage_key) VALUES
 ('20000000-0000-0000-0000-000000000181','10000000-0000-0000-0000-000000000018','codem','codem.pdf','application/pdf',10,repeat('7',64),'k18-codem');
UPDATE documentos SET nombre = 'codem-bien.pdf', sha256 = repeat('8', 64), storage_key = 'k18-codem2' WHERE id = '20000000-0000-0000-0000-000000000181';
DELETE FROM documentos WHERE id = '20000000-0000-0000-0000-000000000181';
INSERT INTO documentos (ficha_id, tipo, nombre, mime, tamano, sha256, storage_key) VALUES
 ('10000000-0000-0000-0000-000000000018','contrato','contrato.pdf','application/pdf',10,repeat('9',64),'k18-contrato');
INSERT INTO documentos (ficha_id, tipo, nombre, mime, tamano, sha256, storage_key, reemplaza_a) VALUES
 ('10000000-0000-0000-0000-000000000018','codem','codem.pdf','application/pdf',10,repeat('a',64),'k18-codem3','20000000-0000-0000-0000-000000000171');
COMMIT;
SELECT string_agg(f.numero || ': ' || coalesce((SELECT string_agg(d.tipo || ' ' || d.nombre || ' ' || d.storage_key, ', ' ORDER BY d.tipo) FROM documentos d WHERE d.ficha_id = f.id), 'sin documentos'), '; ' ORDER BY f.numero)
FROM fichas f WHERE f.numero IN ('FI-000017', 'FI-000018');
\echo '30. Aporte NaN: en el alta, en el borrador o al corregir los datos laborales (deben fallar); con un número, envía y reenvía (ok):'
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, aporte_per_capita) VALUES
 ('10000000-0000-0000-0000-000000000021','FI-000021','00000000-0000-0000-0000-0000000000b1','care:unico', 'NaN');
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, aporte_per_capita) VALUES
 ('10000000-0000-0000-0000-000000000021','FI-000021','00000000-0000-0000-0000-0000000000b1','care:unico', 42000);
UPDATE fichas SET aporte_per_capita = 'NaN' WHERE numero = 'FI-000021';
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000021';
COMMIT;
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{laboral}' WHERE numero = 'FI-000021';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET aporte_per_capita = 'NaN' WHERE numero = 'FI-000021';
UPDATE fichas SET aporte_per_capita = 43000 WHERE numero = 'FI-000021';
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000021';
COMMIT;
SELECT 'FI-000021: ' || estado || ', aporte ' || aporte_per_capita FROM fichas WHERE numero = 'FI-000021';
\echo '31. La gestión de ARCA empezada no se deshace. En el Estado 4, con el usuario de la aplicación, el broker informa la autogestión'
\echo '    de FI-000022 (ok) y la desmarca (debe fallar); guarda la clave de FI-000023 (ok), pero no la lee, ni la cambia ni la borra (0 filas):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, estado, aporte_per_capita) VALUES
 ('10000000-0000-0000-0000-000000000022','FI-000022','00000000-0000-0000-0000-0000000000b1','care:unico','traspaso', 42000),
 ('10000000-0000-0000-0000-000000000023','FI-000023','00000000-0000-0000-0000-0000000000b1','care:unico','traspaso', 42000),
 ('10000000-0000-0000-0000-000000000024','FI-000024','00000000-0000-0000-0000-0000000000b2','care:unico','traspaso', 42000);
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET arca_autogestion = true WHERE numero = 'FI-000022';
UPDATE fichas SET arca_autogestion = false WHERE numero = 'FI-000022';
INSERT INTO arca_claves (ficha_id, kid, iv, tag, datos, guardada_por) VALUES ('10000000-0000-0000-0000-000000000023','k','\x00','\x00','\x00','00000000-0000-0000-0000-0000000000b1');
SELECT 'broker1 lee claves: ' || count(*) FROM arca_claves;
WITH c AS (UPDATE arca_claves SET datos = '\x01' WHERE ficha_id = '10000000-0000-0000-0000-000000000023' RETURNING 1)
SELECT 'broker1 cambia la clave de FI-000023: ' || count(*) || ' filas' FROM c;
WITH c AS (DELETE FROM arca_claves WHERE ficha_id = '10000000-0000-0000-0000-000000000023' RETURNING 1)
SELECT 'broker1 borra la clave de FI-000023: ' || count(*) || ' filas' FROM c;
\echo '    la clave en FI-000024 (de broker2) o en su borrador FI-000018, y anotar o borrar cuándo empezó ARCA (deben fallar):'
INSERT INTO arca_claves (ficha_id, kid, iv, tag, datos, guardada_por) VALUES ('10000000-0000-0000-0000-000000000024','k','\x00','\x00','\x00','00000000-0000-0000-0000-0000000000b1');
INSERT INTO arca_claves (ficha_id, kid, iv, tag, datos, guardada_por) VALUES ('10000000-0000-0000-0000-000000000018','k','\x00','\x00','\x00','00000000-0000-0000-0000-0000000000b1');
UPDATE fichas SET arca_iniciada_en = now() WHERE numero = 'FI-000023';
UPDATE fichas SET arca_iniciada_en = NULL WHERE numero = 'FI-000022';
COMMIT;
\echo '    sin el usuario de la aplicación, borrar la clave (debe fallar):'
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
DELETE FROM arca_claves WHERE ficha_id = '10000000-0000-0000-0000-000000000023';
\echo '    Administración destruye la clave de FI-000023 y desmarca la autogestión de FI-000022 (ok), y vuelven a la firma de la auditora:'
\echo '    observarlas con «Datos del titular» (deben fallar):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
DELETE FROM arca_claves WHERE ficha_id = '10000000-0000-0000-0000-000000000023';
UPDATE fichas SET arca_autogestion = false WHERE numero = 'FI-000022';
UPDATE fichas SET estado = 'firma_auditora' WHERE numero IN ('FI-000022', 'FI-000023');
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{titular}' WHERE numero = 'FI-000022';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{titular}' WHERE numero = 'FI-000023';
\echo '    FI-000024: Administración pide la clave (ok) y vuelve a firmarse; observarla con «Datos del titular» (debe fallar),'
\echo '    solo con documentos (ok), y borrar cuándo empezó ARCA (debe fallar):'
UPDATE fichas SET arca_iniciada_en = now() WHERE numero = 'FI-000024';
UPDATE fichas SET estado = 'firma_auditora' WHERE numero = 'FI-000024';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{titular}' WHERE numero = 'FI-000024';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:codem}' WHERE numero = 'FI-000024';
UPDATE fichas SET arca_iniciada_en = NULL WHERE numero = 'FI-000024';
SELECT string_agg(numero || ' ' || estado || ' ' || observacion_permisos::text || ', autogestión ' || arca_autogestion
       || ', clave ' || EXISTS (SELECT 1 FROM arca_claves c WHERE c.ficha_id = f.id) || ', ARCA empezada ' || (arca_iniciada_en IS NOT NULL), '; ' ORDER BY numero)
FROM fichas f WHERE numero IN ('FI-000022', 'FI-000023', 'FI-000024');
\echo '32. Alta del broker sin el usuario de la aplicación: ya enviada, observada, a nombre de otro broker o con pre-dictamen (deben fallar);'
\echo '    en borrador (ok), con la fecha de alta que pone la base:'
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, estado, aporte_per_capita) VALUES
 ('10000000-0000-0000-0000-000000000025','FI-000025','00000000-0000-0000-0000-0000000000b1','care:unico','enviada', 5000);
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, estado, aporte_per_capita, observacion_motivo_id, estado_antes_de_observar) VALUES
 ('10000000-0000-0000-0000-000000000025','FI-000025','00000000-0000-0000-0000-0000000000b1','care:unico','observada', 5000, 'obs-codem', 'en_auditoria');
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id) VALUES
 ('10000000-0000-0000-0000-000000000025','FI-000025','00000000-0000-0000-0000-0000000000b2','care:directo');
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, pre_dictamen) VALUES
 ('10000000-0000-0000-0000-000000000025','FI-000025','00000000-0000-0000-0000-0000000000b1','care:directo', '{"resultado": "apto"}');
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, creado_en) VALUES
 ('10000000-0000-0000-0000-000000000025','FI-000025','00000000-0000-0000-0000-0000000000b1','care:directo', '2020-01-01');
SELECT 'FI-000025: ' || estado || ', de ' || (SELECT usuario FROM usuarios WHERE id = broker_id) || ', creada hoy ' || (creado_en::date = current_date) FROM fichas WHERE numero = 'FI-000025';
\echo '    el aporte mínimo: el broker y Comercial lo borran o agregan otro (deben fallar):'
DELETE FROM parametros_ventas;
INSERT INTO parametros_ventas (aporte_minimo_pmo) VALUES (1000);
SET app.usuario_rol = 'comercial'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000c1';
DELETE FROM parametros_ventas;
INSERT INTO parametros_ventas (aporte_minimo_pmo) VALUES (1000);
SELECT 'mínimo: ' || aporte_minimo_pmo || ', cambios en el historial: ' || (SELECT count(*) FROM aporte_minimo_historial) FROM parametros_ventas;
\echo '33. Las fechas las pone la base. Con el usuario de la aplicación, en el borrador el broker anota la fecha de envío'
\echo '    o adelanta el reloj del SLA (deben fallar); al enviarla, la fecha de envío es la del envío (ok):'
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id) VALUES
 ('10000000-0000-0000-0000-000000000026','FI-000026','00000000-0000-0000-0000-0000000000b1','care:directo');
UPDATE fichas SET enviada_en = '2020-01-01' WHERE numero = 'FI-000026';
UPDATE fichas SET estado_desde = now() + interval '30 days' WHERE numero = 'FI-000026';
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000026';
COMMIT;
SELECT 'FI-000026: ' || estado || ', enviada hoy ' || (enviada_en::date = current_date) FROM fichas WHERE numero = 'FI-000026';
\echo '    observada hace 5 días, está demorada; el broker pone en cero el reloj del SLA o cambia la fecha de envío (deben fallar):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:codem}' WHERE numero = 'FI-000026';
UPDATE fichas SET estado_desde = now() - interval '5 days' WHERE numero = 'FI-000026';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET estado_desde = now() WHERE numero = 'FI-000026';
UPDATE fichas SET enviada_en = now() - interval '1 day' WHERE numero = 'FI-000026';
COMMIT;
SELECT 'demoradas: ' || coalesce(string_agg(numero || ' (' || responsable || ')', ', '), 'ninguna') FROM fichas_demoradas WHERE numero = 'FI-000026';
\echo '34. Lo interno no lo anota el broker. Con el usuario de la aplicación, en el borrador: los permisos, el pre-dictamen, el alta,'
\echo '    la autogestión o quién habilitó (deben fallar); el plan, los datos laborales y las observaciones de la DDJJ, y el envío (ok):'
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, aporte_per_capita) VALUES
 ('10000000-0000-0000-0000-000000000027','FI-000027','00000000-0000-0000-0000-0000000000b1','care:unico', 42000);
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, cuit, nacionalidad) VALUES
 ('30000000-0000-0000-0000-000000000027','10000000-0000-0000-0000-000000000027', true, 0, 'Nora','Gil','37888999','27378889990','Argentina');
UPDATE fichas SET observacion_permisos = '{titular,laboral}' WHERE numero = 'FI-000027';
UPDATE fichas SET pre_dictamen = '{"resultado": "apto", "riesgo": "bajo"}' WHERE numero = 'FI-000027';
UPDATE fichas SET afiliado_id = gen_random_uuid() WHERE numero = 'FI-000027';
UPDATE fichas SET arca_autogestion = true WHERE numero = 'FI-000027';
UPDATE fichas SET observacion_permisos_por = '00000000-0000-0000-0000-0000000000a1', observacion_permisos_en = now() WHERE numero = 'FI-000027';
UPDATE fichas SET plan_comercial_id = 'Plan 210', cuit_empleador = '30712345678', razon_social_empleador = 'Panadería Sol', aporte_per_capita = 45000,
       obra_social_actual = 'OSECAC', ddjj_observaciones = 'Sin otras declaraciones' WHERE numero = 'FI-000027';
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000027';
COMMIT;
SELECT 'FI-000027 ' || estado || ': plan ' || plan_comercial_id || ', aporte ' || aporte_per_capita || ', permisos ' || observacion_permisos::text
       || ', pre-dictamen ' || coalesce(pre_dictamen::text, 'ninguno') || ', alta ' || (afiliado_id IS NOT NULL) || ', autogestión ' || arca_autogestion FROM fichas WHERE numero = 'FI-000027';
\echo '    observada con «Datos del titular»: corrige y reenvía (ok), y el reenvío cierra la observación:'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{titular}' WHERE numero = 'FI-000027';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE integrantes SET apellido = 'Gil Ortiz' WHERE id = '30000000-0000-0000-0000-000000000027';
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000027';
COMMIT;
SELECT 'FI-000027 reenviada: ' || estado || ', permisos ' || observacion_permisos::text || ', motivo ' || coalesce(observacion_motivo_id, 'ninguno') FROM fichas WHERE numero = 'FI-000027';
\echo '    vuelve a la firma y la observan solo con un motivo: el broker cambia el titular (debe fallar):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'firma_auditora' WHERE numero = 'FI-000027';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_comentario = 'Falta la firma del CODEM' WHERE numero = 'FI-000027';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE integrantes SET apellido = 'Cambiada en la segunda observación' WHERE id = '30000000-0000-0000-0000-000000000027';
COMMIT;
SELECT 'FI-000027 ' || f.estado || ' ' || f.observacion_permisos::text || ': titular ' || i.nombre || ' ' || i.apellido FROM fichas f JOIN integrantes i ON i.ficha_id = f.id WHERE f.numero = 'FI-000027';
\echo '    habilitar correcciones en una Ficha que no está observada (debe fallar):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET observacion_permisos = '{titular}' WHERE numero = 'FI-000021';
\echo '35. Observada con «Pre-auditoría de la DDJJ»: el broker corrige «Otras declaraciones / Observaciones» y reenvía (ok);'
\echo '    observada solo por el CODEM, no la cambia (debe fallar):'
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{ddjj}' WHERE numero = 'FI-000019';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET ddjj_observaciones = 'Operada de apendicitis en 2010' WHERE numero = 'FI-000019';
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000019';
COMMIT;
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:codem}' WHERE numero = 'FI-000019';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET ddjj_observaciones = 'Otra cosa' WHERE numero = 'FI-000019';
COMMIT;
SELECT 'FI-000019 ' || estado || ' ' || observacion_permisos::text || ': otras declaraciones «' || ddjj_observaciones || '»' FROM fichas WHERE numero = 'FI-000019';
\echo '36. Clave Fiscal o autogestión, una de las dos. Con el usuario de la aplicación, el broker guarda la clave de FI-000028 (ok)'
\echo '    y después informa la autogestión (debe fallar); en FI-000029 informa la autogestión (ok) y después guarda la clave (debe fallar):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, estado, aporte_per_capita) VALUES
 ('10000000-0000-0000-0000-000000000028','FI-000028','00000000-0000-0000-0000-0000000000b1','care:unico','traspaso', 42000),
 ('10000000-0000-0000-0000-000000000029','FI-000029','00000000-0000-0000-0000-0000000000b1','care:unico','traspaso', 42000);
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO arca_claves (ficha_id, kid, iv, tag, datos, guardada_por) VALUES ('10000000-0000-0000-0000-000000000028','k','\x00','\x00','\x00','00000000-0000-0000-0000-0000000000b1');
UPDATE fichas SET arca_autogestion = true WHERE numero = 'FI-000028';
UPDATE fichas SET arca_autogestion = true WHERE numero = 'FI-000029';
INSERT INTO arca_claves (ficha_id, kid, iv, tag, datos, guardada_por) VALUES ('10000000-0000-0000-0000-000000000029','k','\x00','\x00','\x00','00000000-0000-0000-0000-0000000000b1');
COMMIT;
\echo '    el equipo tampoco la informa con la clave guardada (debe fallar); Administración vuelve a cifrar la clave guardada (ok):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET arca_autogestion = true WHERE numero = 'FI-000028';
UPDATE arca_claves SET kid = 'k2', iv = '\x01', tag = '\x01', datos = '\x02' WHERE ficha_id = '10000000-0000-0000-0000-000000000028';
SELECT string_agg(numero || ': autogestión ' || arca_autogestion || ', avisar cambio de clave ' || avisar_cambio_clave
       || ', clave ' || coalesce((SELECT 'guardada (' || c.kid || ')' FROM arca_claves c WHERE c.ficha_id = f.id), 'no'), '; ' ORDER BY numero)
FROM fichas f WHERE numero IN ('FI-000028', 'FI-000029');
\echo '37. Observada con «Grupo familiar» después de la firma del afiliado (FI-000030; el DNI y la partida del hijo, atados a él).'
\echo '    Con el usuario de la aplicación, el broker borra a mano la DDJJ que firmó el afiliado, borra la partida o desata el DNI'
\echo '    (deben fallar); quita al hijo (ok): se van sus respuestas, las suyas y las del afiliado, y sus documentos quedan en la Ficha;'
\echo '    suma una hija con su DDJJ y la quita junto con la DDJJ en una sola sentencia (ok); reenvía (ok):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, estado, aporte_per_capita) VALUES
 ('10000000-0000-0000-0000-000000000030','FI-000030','00000000-0000-0000-0000-0000000000b1','care:hibrido','firma_auditora', 42000);
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, cuit, nacionalidad) VALUES
 ('30000000-0000-0000-0000-000000000030','10000000-0000-0000-0000-000000000030', true, 0, 'Laura','Funes','38111222','27381112223','Argentina');
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, vinculo, edad) VALUES
 ('30000000-0000-0000-0000-000000000301','10000000-0000-0000-0000-000000000030', false, 1, 'Tomás','Funes','60111222','Hijo/a', 7);
INSERT INTO ddjj_respuestas VALUES
 ('30000000-0000-0000-0000-000000000030','cardio','broker', false, NULL), ('30000000-0000-0000-0000-000000000030','cardio','afiliado', false, NULL),
 ('30000000-0000-0000-0000-000000000301','cardio','broker', false, NULL), ('30000000-0000-0000-0000-000000000301','cardio','afiliado', false, NULL);
INSERT INTO documentos (id, ficha_id, integrante_id, tipo, nombre, mime, tamano, sha256, storage_key) VALUES
 ('20000000-0000-0000-0000-000000000301','10000000-0000-0000-0000-000000000030','30000000-0000-0000-0000-000000000301','dni_familiar','dni-tomas.jpg','image/jpeg',10,repeat('b',64),'k30-dni'),
 ('20000000-0000-0000-0000-000000000302','10000000-0000-0000-0000-000000000030','30000000-0000-0000-0000-000000000301','partida','partida-tomas.pdf','application/pdf',10,repeat('c',64),'k30-partida');
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{grupo,ddjj,doc:partida,doc:dni_familiar}' WHERE numero = 'FI-000030';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
DELETE FROM ddjj_respuestas WHERE integrante_id = '30000000-0000-0000-0000-000000000301' AND origen = 'afiliado';
DELETE FROM documentos WHERE id = '20000000-0000-0000-0000-000000000302';
UPDATE documentos SET integrante_id = NULL WHERE id = '20000000-0000-0000-0000-000000000301';
DELETE FROM integrantes WHERE id = '30000000-0000-0000-0000-000000000301';
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, vinculo, edad) VALUES
 ('30000000-0000-0000-0000-000000000302','10000000-0000-0000-0000-000000000030', false, 2, 'Ana','Funes','61111222','Hijo/a', 5);
INSERT INTO ddjj_respuestas VALUES ('30000000-0000-0000-0000-000000000302','cardio','broker', false, NULL);
WITH r AS (DELETE FROM ddjj_respuestas WHERE integrante_id = '30000000-0000-0000-0000-000000000302')
DELETE FROM integrantes WHERE id = '30000000-0000-0000-0000-000000000302';
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000030';
COMMIT;
SELECT 'FI-000030 ' || f.estado || ': ' || (SELECT string_agg(i.nombre || ' ' || i.apellido, ', ' ORDER BY i.orden) FROM integrantes i WHERE i.ficha_id = f.id)
       || '; DDJJ ' || (SELECT string_agg(i.nombre || ' ' || r.origen, ', ' ORDER BY r.origen) FROM ddjj_respuestas r JOIN integrantes i ON i.id = r.integrante_id WHERE i.ficha_id = f.id)
       || '; documentos ' || (SELECT string_agg(d.tipo || ' ' || d.nombre || CASE WHEN d.integrante_id IS NULL THEN ' (de la Ficha)' ELSE ' (de un integrante)' END, ', ' ORDER BY d.tipo) FROM documentos d WHERE d.ficha_id = f.id)
FROM fichas f WHERE f.numero = 'FI-000030';
\echo '    un documento del legajo atado a un integrante (debe fallar): el legajo es de la Ficha'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO documentos (ficha_id, integrante_id, tipo, nombre, mime, tamano, sha256, storage_key) VALUES
 ('10000000-0000-0000-0000-000000000030','30000000-0000-0000-0000-000000000030','ddjj_firmada','ddjj-laura.pdf','application/pdf',10,repeat('d',64),'k30-ddjj');
\echo '38. Lo interno no se lee. Con el usuario de la aplicación y sin permisos sobre la lista negra, el broker no carga un DNI bloqueado'
\echo '    (debe fallar) y Auditoría rechaza FI-000031 de broker2 (ok): la lista negra la revisan y la llenan funciones de la base.'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, estado) VALUES
 ('10000000-0000-0000-0000-000000000031','FI-000031','00000000-0000-0000-0000-0000000000b2','care:hibrido','en_auditoria');
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, cuit, nacionalidad) VALUES
 ('30000000-0000-0000-0000-000000000031','10000000-0000-0000-0000-000000000031', true, 0, 'Rosa','Medina','39222333','27392223334','Argentina');
UPDATE fichas SET estado_desde = now() - interval '3 days' WHERE numero = 'FI-000002';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO integrantes (ficha_id, es_titular, orden, nombre, apellido, dni, vinculo, edad) VALUES ('10000000-0000-0000-0000-000000000018', false, 2, 'Leo','Gómez','50111222','Hijo/a', 8);
COMMIT;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'auditor'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'rechazada', rechazo_motivo_id = 'rec-ddjj' WHERE numero = 'FI-000031';
COMMIT;
\echo '    con permiso de lectura (lo usa el equipo), el broker no ve la lista negra, la tabla del aporte mínimo, su historial, las firmas'
\echo '    ni las lecturas de la IA (0 filas), ni cambia el mínimo (0 filas); ve el mínimo vigente, y el audit log y las demoras de sus Fichas:'
GRANT SELECT ON lista_negra, parametros_ventas, aporte_minimo_historial, firmas_ficha, lecturas_ia, transiciones, sla_estados, fichas_demoradas TO app_salud;
GRANT UPDATE ON parametros_ventas TO app_salud;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
SELECT 'broker1 ve: lista negra ' || (SELECT count(*) FROM lista_negra) || ', aporte mínimo ' || (SELECT count(*) FROM parametros_ventas)
       || ', historial ' || (SELECT count(*) FROM aporte_minimo_historial) || ', firmas ' || (SELECT count(*) FROM firmas_ficha)
       || ', lecturas ' || (SELECT count(*) FROM lecturas_ia) || '; el mínimo vigente ' || aporte_minimo();
WITH c AS (UPDATE parametros_ventas SET aporte_minimo_pmo = 1000 RETURNING 1) SELECT 'broker1 cambia el mínimo: ' || count(*) || ' filas' FROM c;
SELECT 'broker1, audit log: FI-000003 (suya) ' || (SELECT count(*) FROM transiciones WHERE ficha_id = '10000000-0000-0000-0000-000000000003')
       || ' pasos, FI-000031 (de broker2) ' || (SELECT count(*) FROM transiciones WHERE ficha_id = '10000000-0000-0000-0000-000000000031')
       || '; demoradas: ' || (SELECT coalesce(string_agg(numero, ', ' ORDER BY numero), 'ninguna') FROM fichas_demoradas);
COMMIT;
\echo '    el equipo sí: Auditoría ve la lista negra y las demoras de todos; Comercial cambia el mínimo (ok), y el mismo monto otra vez'
\echo '    no es un cambio (no va al historial):'
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'auditor'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
SELECT 'Auditoría ve: lista negra ' || (SELECT string_agg(tipo || ' ' || valor, ', ' ORDER BY tipo, valor) FROM lista_negra)
       || '; demoradas: ' || (SELECT string_agg(numero, ', ' ORDER BY numero) FROM fichas_demoradas);
COMMIT;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'comercial'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000c1';
UPDATE parametros_ventas SET aporte_minimo_pmo = 19000;
UPDATE parametros_ventas SET aporte_minimo_pmo = 19000;
SELECT 'mínimo: ' || aporte_minimo_pmo || ', lo cambió Comercial ' || (actualizado_por = '00000000-0000-0000-0000-0000000000c1')
       || '; historial: ' || (SELECT string_agg(anterior || ' -> ' || monto, ', ' ORDER BY id) FROM aporte_minimo_historial) FROM parametros_ventas;
COMMIT;
\echo '39. Lo que anotan el equipo y la base, el broker no lo escribe. Con permisos de escritura (los usa el equipo) y con el usuario'
\echo '    de la aplicación: la lista negra, una firma del afiliado en FI-000024 (de broker2), el audit log, el historial del mínimo,'
\echo '    una lectura de la IA, una comisión, un evento y un envío (deben fallar):'
GRANT INSERT, UPDATE, DELETE ON lista_negra, firmas_ficha, lecturas_ia, aporte_minimo_historial, comisiones, eventos, envios TO app_salud;
GRANT SELECT ON comisiones, eventos, envios TO app_salud;
GRANT INSERT ON transiciones TO app_salud; GRANT USAGE ON SEQUENCE transiciones_id_seq TO app_salud;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO lista_negra (tipo, valor, de, ficha_id, motivo_id, motivo, por) VALUES
 ('dni', '34777888', 'Titular', '10000000-0000-0000-0000-000000000018', 'rec-ddjj', 'Falsedad en la declaración jurada de salud', '00000000-0000-0000-0000-0000000000a1');
INSERT INTO firmas_ficha (ficha_id, orden, tipo, hash_documento, hash_evidencia, hash_anterior, firmado_en, texto_firmado, firma, clave_publica, hash_eslabon, firmante_nombre, evidencia)
 VALUES ('10000000-0000-0000-0000-000000000024',1,'afiliado',repeat('1',64),repeat('2',64),repeat('0',64),now(),'t','f','p',repeat('6',64),'Afiliado','{}');
INSERT INTO transiciones (ficha_id, de, a, por_id, por_nombre, por_rol) VALUES
 ('10000000-0000-0000-0000-000000000031', 'rechazada', 'aprobada', '00000000-0000-0000-0000-00000000000a', 'Diego Andrés Romano', 'admin');
INSERT INTO aporte_minimo_historial (monto, anterior, por) VALUES (1000, 19000, '00000000-0000-0000-0000-0000000000c1');
INSERT INTO lecturas_ia (documento_id, estado, datos) VALUES ('20000000-0000-0000-0000-000000000172', 'lista', '{"dni": "99999999"}');
INSERT INTO comisiones (ficha_id, broker_id, capitas, base, monto) VALUES ('10000000-0000-0000-0000-000000000024', '00000000-0000-0000-0000-0000000000b1', 1, 42000, 900000);
INSERT INTO eventos (tipo, payload) VALUES ('ficha.aprobada', '{"numero": "FI-000003"}');
INSERT INTO envios (ficha_id, canal, plantilla, destino, estado) VALUES ('10000000-0000-0000-0000-000000000024', 'whatsapp', 'qr_arca', '+5491100000000', 'enviado');
COMMIT;
\echo '    Auditoría aprueba FI-000003 y FI-000024, y el sistema registra sus comisiones y la lectura del CODEM de FI-000017 (ok);'
\echo '    Contable liquida la de FI-000003 con el usuario de la aplicación (ok); el broker ve solo la suya y no la cambia (debe fallar):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'aprobada' WHERE numero IN ('FI-000003', 'FI-000024');
SET app.usuario_rol = 'sistema'; RESET app.usuario_id;
INSERT INTO comisiones (ficha_id, broker_id, capitas, base, monto) VALUES
 ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000b1', 1, 43000, 43000),
 ('10000000-0000-0000-0000-000000000024', '00000000-0000-0000-0000-0000000000b2', 1, 42000, 42000);
INSERT INTO lecturas_ia (documento_id, estado, datos, leido_en) VALUES ('20000000-0000-0000-0000-000000000171', 'lista', '{"aportes_ultimos_meses": 6}', now());
RESET app.usuario_rol;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'contable'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000d1';
UPDATE comisiones SET estado = 'liquidada' WHERE ficha_id = '10000000-0000-0000-0000-000000000003';
COMMIT;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
SELECT 'broker1 ve sus comisiones: ' || string_agg(f.numero || ' $' || c.monto || ' ' || c.estado, ', ') FROM comisiones c JOIN fichas f ON f.id = c.ficha_id;
UPDATE comisiones SET monto = 400000 WHERE ficha_id = '10000000-0000-0000-0000-000000000003';
COMMIT;
\echo '    sin el usuario de la aplicación: cambiar la lectura de la IA del CODEM, borrar el historial del mínimo o subirse la comisión'
\echo '    (deben fallar):'
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE lecturas_ia SET datos = '{"aportes_ultimos_meses": 12}' WHERE documento_id = '20000000-0000-0000-0000-000000000171';
DELETE FROM aporte_minimo_historial;
UPDATE comisiones SET monto = 400000 WHERE ficha_id = '10000000-0000-0000-0000-000000000003';
SELECT 'IA del CODEM de FI-000017: ' || datos::text || '; historial del mínimo: ' || (SELECT count(*) FROM aporte_minimo_historial) || ' cambios; comisiones: '
       || (SELECT string_agg(f.numero || ' $' || c.monto || ' ' || c.estado, ', ' ORDER BY f.numero) FROM comisiones c JOIN fichas f ON f.id = c.ficha_id)
FROM lecturas_ia WHERE documento_id = '20000000-0000-0000-0000-000000000171';
\echo '    borrar Fichas: con el usuario de la aplicación, el broker borra su borrador vacío FI-000033 (ok), pero no ve para borrar'
\echo '    el borrador FI-000032 de broker2 ni su FI-000003 enviada (0 filas); sin él, los mismos borrados (deben fallar):'
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b2';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id) VALUES ('10000000-0000-0000-0000-000000000032','FI-000032','00000000-0000-0000-0000-0000000000b2','care:directo');
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id) VALUES ('10000000-0000-0000-0000-000000000033','FI-000033','00000000-0000-0000-0000-0000000000b1','care:directo');
RESET app.usuario_rol; RESET app.usuario_id;
GRANT DELETE ON fichas TO app_salud;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
DELETE FROM fichas WHERE numero = 'FI-000033';
WITH c AS (DELETE FROM fichas WHERE numero IN ('FI-000032', 'FI-000003') RETURNING 1) SELECT 'broker1 borra FI-000032 (de broker2) y FI-000003 (enviada): ' || count(*) || ' filas' FROM c;
COMMIT;
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
DELETE FROM fichas WHERE numero = 'FI-000032';
DELETE FROM fichas WHERE numero = 'FI-000004';
SELECT 'quedan: ' || string_agg(numero || ' ' || estado, ', ' ORDER BY numero) FROM fichas WHERE numero IN ('FI-000004', 'FI-000032', 'FI-000033');
\echo '40. Sin rol, con el rol mal escrito o con el de otro módulo, no hay poderes del equipo. Con el usuario de la aplicación y el id'
\echo '    de broker1, sin rol (como una conexión del pool que quedó sin él): no ve las Fichas de broker2, ni la DDJJ de FI-000020, ni la'
\echo '    lista negra, ni cambia esas Fichas (0 filas); y no saca su FI-000026 de observada (debe fallar):'
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
SELECT 'sin rol: Fichas de broker2 ' || (SELECT count(*) FROM fichas WHERE broker_id = '00000000-0000-0000-0000-0000000000b2')
       || ', DDJJ de FI-000020 ' || (SELECT count(*) FROM ddjj_respuestas WHERE integrante_id = '30000000-0000-0000-0000-000000000020')
       || ', lista negra ' || (SELECT count(*) FROM lista_negra);
WITH c AS (UPDATE fichas SET plan_comercial_id = 'x' WHERE broker_id = '00000000-0000-0000-0000-0000000000b2' RETURNING 1) SELECT 'sin rol, cambia Fichas de broker2: ' || count(*) || ' filas' FROM c;
UPDATE fichas SET estado = 'en_auditoria' WHERE numero = 'FI-000026';
COMMIT;
\echo '    con «Broker» (mal escrito), con el rol de Contable o sin usuario, tampoco ve ni aprueba Fichas ajenas (0):'
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'Broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
SELECT 'con «Broker»: Fichas de broker2 ' || count(*) FROM fichas WHERE broker_id = '00000000-0000-0000-0000-0000000000b2';
COMMIT;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'contable'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000d1';
SELECT 'Contable: Fichas ' || (SELECT count(*) FROM fichas) || ', DDJJ ' || (SELECT count(*) FROM ddjj_respuestas);
WITH c AS (UPDATE fichas SET estado = 'aprobada' WHERE numero = 'FI-000020' RETURNING 1) SELECT 'Contable aprueba FI-000020: ' || count(*) || ' filas' FROM c;
COMMIT;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker';
SELECT 'broker sin usuario: ' || count(*) || ' Fichas' FROM fichas;
COMMIT;
\echo '    sin el usuario de la aplicación y con «Broker»: cambiar el titular de FI-000020 (debe fallar); el sistema ve todas (ok):'
SET app.usuario_rol = 'Broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE integrantes SET nombre = 'Otra' WHERE id = '30000000-0000-0000-0000-000000000020';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'sistema';
SELECT 'el sistema ve Fichas de broker2: ' || (count(*) > 0) FROM fichas WHERE broker_id = '00000000-0000-0000-0000-0000000000b2';
COMMIT;
\echo '41. La versión nueva es del mismo tipo. FI-000034, observada solo por el CODEM: con el usuario de la aplicación, el broker sube'
\echo '    un «CODEM» que reemplaza al contrato firmado, a la DDJJ firmada o al DNI (deben fallar), y uno que reemplaza al CODEM (ok):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, estado, aporte_per_capita) VALUES
 ('10000000-0000-0000-0000-000000000034','FI-000034','00000000-0000-0000-0000-0000000000b1','care:hibrido','en_auditoria', 42000);
INSERT INTO documentos (id, ficha_id, tipo, nombre, mime, tamano, sha256, storage_key) VALUES
 ('20000000-0000-0000-0000-000000000341','10000000-0000-0000-0000-000000000034','codem','codem.pdf','application/pdf',10,repeat('1',64),'k34-codem'),
 ('20000000-0000-0000-0000-000000000342','10000000-0000-0000-0000-000000000034','dni_frente','dni.jpg','image/jpeg',10,repeat('2',64),'k34-dni'),
 ('20000000-0000-0000-0000-000000000343','10000000-0000-0000-0000-000000000034','contrato','contrato-firmado.pdf','application/pdf',10,repeat('3',64),'k34-contrato'),
 ('20000000-0000-0000-0000-000000000344','10000000-0000-0000-0000-000000000034','ddjj_firmada','ddjj-firmada.pdf','application/pdf',10,repeat('4',64),'k34-ddjj');
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:codem}' WHERE numero = 'FI-000034';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO documentos (ficha_id, tipo, nombre, mime, tamano, sha256, storage_key, reemplaza_a) VALUES
 ('10000000-0000-0000-0000-000000000034','codem','contrato-nuevo.pdf','application/pdf',10,repeat('5',64),'k34-a','20000000-0000-0000-0000-000000000343');
INSERT INTO documentos (ficha_id, tipo, nombre, mime, tamano, sha256, storage_key, reemplaza_a) VALUES
 ('10000000-0000-0000-0000-000000000034','codem','ddjj-nueva.pdf','application/pdf',10,repeat('6',64),'k34-b','20000000-0000-0000-0000-000000000344');
INSERT INTO documentos (ficha_id, tipo, nombre, mime, tamano, sha256, storage_key, reemplaza_a) VALUES
 ('10000000-0000-0000-0000-000000000034','codem','dni-nuevo.jpg','image/jpeg',10,repeat('7',64),'k34-c','20000000-0000-0000-0000-000000000342');
INSERT INTO documentos (ficha_id, tipo, nombre, mime, tamano, sha256, storage_key, reemplaza_a) VALUES
 ('10000000-0000-0000-0000-000000000034','codem','codem-nuevo.pdf','application/pdf',10,repeat('8',64),'k34-d','20000000-0000-0000-0000-000000000341');
COMMIT;
\echo '    el equipo tampoco cambia de tipo: el dorso del DNI como versión del frente (debe fallar); una versión nueva del contrato (ok):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO documentos (ficha_id, tipo, nombre, mime, tamano, sha256, storage_key, reemplaza_a) VALUES
 ('10000000-0000-0000-0000-000000000034','dni_dorso','dni-dorso.jpg','image/jpeg',10,repeat('9',64),'k34-e','20000000-0000-0000-0000-000000000342');
INSERT INTO documentos (ficha_id, tipo, nombre, mime, tamano, sha256, storage_key, reemplaza_a) VALUES
 ('10000000-0000-0000-0000-000000000034','contrato','contrato-v2.pdf','application/pdf',10,repeat('a',64),'k34-f','20000000-0000-0000-0000-000000000343');
SELECT 'FI-000034, versiones nuevas: ' || string_agg(n.tipo || ' ' || n.nombre || ' -> ' || v.tipo || ' ' || v.nombre, ', ' ORDER BY n.nombre)
FROM documentos n JOIN documentos v ON v.id = n.reemplaza_a WHERE n.ficha_id = '10000000-0000-0000-0000-000000000034';
\echo '42. En su borrador FI-000035, la IA ya leyó el DNI: el broker no borra la lectura a mano (debe fallar); con el usuario de la'
\echo '    aplicación quita la foto equivocada (ok), y la lectura se va con ella:'
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id) VALUES ('10000000-0000-0000-0000-000000000035','FI-000035','00000000-0000-0000-0000-0000000000b1','care:directo');
INSERT INTO documentos (id, ficha_id, tipo, nombre, mime, tamano, sha256, storage_key) VALUES
 ('20000000-0000-0000-0000-000000000351','10000000-0000-0000-0000-000000000035','dni_frente','dni-equivocado.jpg','image/jpeg',10,repeat('b',64),'k35-frente'),
 ('20000000-0000-0000-0000-000000000352','10000000-0000-0000-0000-000000000035','dni_dorso','dni-dorso.jpg','image/jpeg',10,repeat('c',64),'k35-dorso');
COMMIT;
SET app.usuario_rol = 'sistema'; RESET app.usuario_id;
INSERT INTO lecturas_ia (documento_id, estado, datos, leido_en) VALUES
 ('20000000-0000-0000-0000-000000000351', 'lista', '{"dni": "11222333", "apellido": "OTRO"}', now()),
 ('20000000-0000-0000-0000-000000000352', 'lista', '{"domicilio": "Calle 1"}', now());
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
DELETE FROM lecturas_ia WHERE documento_id = '20000000-0000-0000-0000-000000000351';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
DELETE FROM documentos WHERE id = '20000000-0000-0000-0000-000000000351';
COMMIT;
SELECT 'FI-000035: documentos ' || (SELECT string_agg(tipo, ', ') FROM documentos WHERE ficha_id = '10000000-0000-0000-0000-000000000035')
       || ', lecturas ' || (SELECT count(*) FROM lecturas_ia l JOIN documentos d ON d.id = l.documento_id WHERE d.ficha_id = '10000000-0000-0000-0000-000000000035');
\echo '43. Mientras el broker corrige, la Ficha queda tomada (con una segunda conexión, si está la extensión dblink). FI-000036,'
\echo '    observada con «Grupo familiar»: con la corrección abierta, el reenvío desde otra conexión espera (acá, con un tope de'
\echo '    1 segundo: debe fallar); confirmada la corrección, reenvía (ok):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, estado, aporte_per_capita) VALUES
 ('10000000-0000-0000-0000-000000000036','FI-000036','00000000-0000-0000-0000-0000000000b1','care:hibrido','en_auditoria', 42000);
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, cuit, nacionalidad) VALUES
 ('30000000-0000-0000-0000-000000000036','10000000-0000-0000-0000-000000000036', true, 0, 'Omar','Paz','38999000','20389990001','Argentina');
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{grupo,ddjj,doc:partida,doc:dni_familiar}' WHERE numero = 'FI-000036';
RESET app.usuario_rol; RESET app.usuario_id;
SELECT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'dblink') AS hay_dblink \gset
\if :hay_dblink
CREATE EXTENSION IF NOT EXISTS dblink;
SELECT 'otra conexión: ' || dblink_connect('otra', format('dbname=%s host=%s port=%s user=%s', current_database(),
       split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_user));
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, vinculo, edad) VALUES
 ('30000000-0000-0000-0000-000000000361','10000000-0000-0000-0000-000000000036', false, 1, 'Iván','Paz','61111222','Hijo/a', 9);
INSERT INTO ddjj_respuestas VALUES ('30000000-0000-0000-0000-000000000361','cardio','broker', true, 'Cardiopatía congénita operada');
SELECT dblink_exec('otra', 'BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = ''broker''; SET LOCAL app.usuario_id = ''00000000-0000-0000-0000-0000000000b1''; '
       || 'SET LOCAL app.usuario_nombre = ''Broker Uno''; SET LOCAL lock_timeout = ''1s''; UPDATE fichas SET estado = ''enviada'' WHERE numero = ''FI-000036''; COMMIT;');
SELECT 'la otra conexión deshace su intento: ' || dblink_exec('otra', 'ROLLBACK');
COMMIT;
SELECT 'reenvío desde la otra conexión: ' || dblink_exec('otra', 'BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = ''broker''; '
       || 'SET LOCAL app.usuario_id = ''00000000-0000-0000-0000-0000000000b1''; SET LOCAL app.usuario_nombre = ''Broker Uno''; '
       || 'UPDATE fichas SET estado = ''enviada'' WHERE numero = ''FI-000036''; COMMIT;');
\echo '    al revés, observada otra vez: con el reenvío abierto en la otra conexión, sumar un hijo espera (debe fallar), y confirmado'
\echo '    el reenvío ya no entra (debe fallar):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{grupo,ddjj,doc:partida,doc:dni_familiar}' WHERE numero = 'FI-000036';
RESET app.usuario_rol; RESET app.usuario_id;
SELECT 'la otra conexión reenvía sin confirmar: ' || dblink_exec('otra', 'BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = ''broker''; '
       || 'SET LOCAL app.usuario_id = ''00000000-0000-0000-0000-0000000000b1''; SET LOCAL app.usuario_nombre = ''Broker Uno''; '
       || 'UPDATE fichas SET estado = ''enviada'' WHERE numero = ''FI-000036''');
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1'; SET LOCAL lock_timeout = '1s';
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, vinculo, edad) VALUES
 ('30000000-0000-0000-0000-000000000362','10000000-0000-0000-0000-000000000036', false, 2, 'Ana','Paz','62111222','Hijo/a', 4);
SELECT 'la otra conexión confirma: ' || dblink_exec('otra', 'COMMIT');
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, vinculo, edad) VALUES
 ('30000000-0000-0000-0000-000000000362','10000000-0000-0000-0000-000000000036', false, 2, 'Ana','Paz','62111222','Hijo/a', 4);
COMMIT;
SELECT 'otra conexión: ' || dblink_disconnect('otra');
\else
\echo '    (sin la extensión dblink este caso no corre: la carrera necesita dos conexiones)'
\endif
SELECT 'FI-000036 ' || f.estado || ': ' || (SELECT string_agg(i.nombre, ', ' ORDER BY i.orden) FROM integrantes i WHERE i.ficha_id = f.id)
       || '; DDJJ ' || coalesce((SELECT string_agg(i.nombre || ' ' || r.pregunta_id || ' ' || r.respuesta, ', ') FROM ddjj_respuestas r JOIN integrantes i ON i.id = r.integrante_id WHERE i.ficha_id = f.id), 'ninguna')
FROM fichas f WHERE f.numero = 'FI-000036';
\echo '44. Se observa una Ficha en curso: el borrador FI-000018 y la rechazada FI-000031 no (deben fallar); la enviada FI-000006 sí (ok):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:codem}' WHERE numero = 'FI-000018';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:codem}' WHERE numero = 'FI-000031';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:codem}' WHERE numero = 'FI-000006';
SELECT string_agg(numero || ' ' || estado || coalesce(' desde ' || estado_antes_de_observar, ''), ', ' ORDER BY numero) FROM fichas WHERE numero IN ('FI-000006', 'FI-000018', 'FI-000031');
\echo '45. Vaciar con TRUNCATE, que no pasa por los controles de cada fila: el legajo, la Clave Fiscal, las firmas, la lista negra,'
\echo '    el audit log, el aporte mínimo y su historial (deben fallar, también para Dirección); borrar la partida suelta de FI-000030 (ok):'
SET app.usuario_rol = 'admin'; SET app.usuario_id = '00000000-0000-0000-0000-00000000000a';
TRUNCATE documentos, lecturas_ia;
TRUNCATE arca_claves;
TRUNCATE firmas_ficha;
TRUNCATE lista_negra;
TRUNCATE transiciones;
TRUNCATE parametros_ventas;
TRUNCATE aporte_minimo_historial;
DELETE FROM documentos WHERE id = '20000000-0000-0000-0000-000000000302';
SELECT 'siguen: legajo ' || (SELECT count(*) > 0 FROM documentos WHERE permanente) || ', claves ' || (SELECT count(*) > 0 FROM arca_claves)
       || ', firmas ' || (SELECT count(*) > 0 FROM firmas_ficha) || ', lista negra ' || (SELECT count(*) > 0 FROM lista_negra)
       || ', audit log ' || (SELECT count(*) > 0 FROM transiciones) || ', mínimo ' || (SELECT count(*) > 0 FROM parametros_ventas)
       || ', historial ' || (SELECT count(*) > 0 FROM aporte_minimo_historial) || '; la partida suelta ' || (SELECT count(*) FROM documentos WHERE id = '20000000-0000-0000-0000-000000000302');
\echo '46. La Clave Fiscal no sirvió. FI-000037: Administración la pide (ok), el broker la carga (ok), Administración la destruye y la'
\echo '    vuelve a pedir (ok: queda la fecha del primer pedido), el broker carga la nueva (ok); borrar cuándo empezó ARCA (debe fallar):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, estado, aporte_per_capita) VALUES
 ('10000000-0000-0000-0000-000000000037','FI-000037','00000000-0000-0000-0000-0000000000b1','care:unico','traspaso', 42000);
UPDATE fichas SET arca_iniciada_en = now() WHERE numero = 'FI-000037';
SELECT arca_iniciada_en AS primer_pedido FROM fichas WHERE numero = 'FI-000037' \gset
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO arca_claves (ficha_id, kid, iv, tag, datos, guardada_por) VALUES ('10000000-0000-0000-0000-000000000037','k','\x00','\x00','\x00','00000000-0000-0000-0000-0000000000b1');
COMMIT;
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
DELETE FROM arca_claves WHERE ficha_id = '10000000-0000-0000-0000-000000000037';
UPDATE fichas SET arca_iniciada_en = now() WHERE numero = 'FI-000037';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO arca_claves (ficha_id, kid, iv, tag, datos, guardada_por) VALUES ('10000000-0000-0000-0000-000000000037','k','\x01','\x01','\x01','00000000-0000-0000-0000-0000000000b1');
COMMIT;
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET arca_iniciada_en = NULL WHERE numero = 'FI-000037';
SELECT 'FI-000037: la fecha del primer pedido ' || (arca_iniciada_en = :'primer_pedido') || ', clave guardada ' || EXISTS (SELECT 1 FROM arca_claves c WHERE c.ficha_id = f.id)
FROM fichas f WHERE numero = 'FI-000037';
\echo '47. Chat con el usuario de la aplicación: broker1 no lee el canal de broker2 ni escribe ahí, y en el suyo no publica como el bot'
\echo '    ni a nombre de otro (deben fallar); en su canal escribe a su nombre (ok); no edita el de broker2 (debe fallar: ningún'
\echo '    mensaje se edita, 58), y lee solo su canal (ok):'
SET app.usuario_rol = 'comercial'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000c1';
INSERT INTO salas_chat (id, tipo, broker_id) VALUES ('brk_2','broker','00000000-0000-0000-0000-0000000000b2');
INSERT INTO sala_miembros VALUES ('brk_2','00000000-0000-0000-0000-0000000000b2','broker',0), ('brk_2','00000000-0000-0000-0000-0000000000c1','equipo',0);
INSERT INTO mensajes (sala_id, seq, autor_id, tipo, texto) VALUES ('brk_2', 1, '00000000-0000-0000-0000-0000000000c1', 'texto', 'Hola, ¿cómo va FI-000024?');
RESET app.usuario_rol; RESET app.usuario_id;
GRANT SELECT, INSERT, UPDATE, DELETE ON mensajes, sala_miembros TO app_salud; GRANT SELECT ON salas_chat TO app_salud;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO mensajes (sala_id, seq, autor_id, tipo, texto) VALUES ('brk_2', 2, '00000000-0000-0000-0000-0000000000b1', 'texto', 'Mensaje de broker1 en el canal de broker2');
INSERT INTO mensajes (sala_id, seq, tipo, texto, ficha) VALUES ('brk_1', 2, 'bot', 'Afiliado: Paula Romero', '{"afiliado":"Paula Romero","cuit":"27-30111222-5","estado":{"id":"aprobada","color":"verde"}}');
INSERT INTO mensajes (sala_id, seq, autor_id, tipo, texto) VALUES ('brk_1', 2, '00000000-0000-0000-0000-0000000000c1', 'texto', 'Aprobada, quedate tranquilo');
INSERT INTO mensajes (sala_id, seq, autor_id, tipo, texto) VALUES ('brk_1', 2, '00000000-0000-0000-0000-0000000000b1', 'texto', 'Consulta por FI-000003');
WITH c AS (UPDATE mensajes SET texto = 'cambiado' WHERE sala_id = 'brk_2' RETURNING 1) SELECT 'broker1 edita el canal de broker2: ' || count(*) || ' filas' FROM c;
SELECT 'broker1 lee: ' || string_agg(sala_id || ' ' || seq || ' ' || tipo, ', ' ORDER BY sala_id, seq) || '; ve los miembros: ' || (SELECT string_agg(sala_id || ' ' || rol, ', ') FROM sala_miembros) FROM mensajes;
COMMIT;
\echo '48. Dos pedidos a la vez sobre la misma Ficha van en fila, sin trabarse (con una segunda conexión, si está la extensión'
\echo '    dblink). En el borrador FI-000038 llega dos veces el mismo «Guardar» de la DDJJ, que guarda la respuesta y después la'
\echo '    Ficha: terminan los dos (ok). En el borrador FI-000039, la IA toma primero la Ficha, anota la lectura del DNI y recalcula'
\echo '    el pre-dictamen mientras el broker borra ese DNI: terminan los dos (ok):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id) VALUES
 ('10000000-0000-0000-0000-000000000038','FI-000038','00000000-0000-0000-0000-0000000000b1','care:hibrido'),
 ('10000000-0000-0000-0000-000000000039','FI-000039','00000000-0000-0000-0000-0000000000b1','care:hibrido');
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, cuit, nacionalidad) VALUES
 ('30000000-0000-0000-0000-000000000038','10000000-0000-0000-0000-000000000038', true, 0, 'Elsa','Ríos','43111222','27431112220','Argentina'),
 ('30000000-0000-0000-0000-000000000039','10000000-0000-0000-0000-000000000039', true, 0, 'Raúl','Vera','44222333','20442223330','Argentina');
INSERT INTO documentos (id, ficha_id, tipo, nombre, mime, tamano, sha256, storage_key) VALUES
 ('20000000-0000-0000-0000-000000000391','10000000-0000-0000-0000-000000000039','dni_frente','dni.jpg','image/jpeg',10,repeat('7',64),'k39-dni');
SET app.usuario_rol = 'sistema'; RESET app.usuario_id;
INSERT INTO lecturas_ia (documento_id, estado) VALUES ('20000000-0000-0000-0000-000000000391', 'pendiente');
RESET app.usuario_rol;
\if :hay_dblink
SELECT 'otra conexión: ' || dblink_connect('otra', format('dbname=%s host=%s port=%s user=%s', current_database(),
       split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_user));
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1'; SET LOCAL app.usuario_nombre = 'Broker Uno';
INSERT INTO ddjj_respuestas VALUES ('30000000-0000-0000-0000-000000000038','medicacion','broker', true, 'Toma enalapril')
  ON CONFLICT (integrante_id, pregunta_id, origen) DO UPDATE SET respuesta = EXCLUDED.respuesta, detalle = EXCLUDED.detalle;
SELECT 'el mismo pedido en la otra conexión: ' || dblink_exec('otra', 'BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = ''broker''; '
       || 'SET LOCAL app.usuario_id = ''00000000-0000-0000-0000-0000000000b1''; SET LOCAL app.usuario_nombre = ''Broker Uno''');
SELECT 'guarda la respuesta sin esperar: ' || dblink_send_query('otra', 'INSERT INTO ddjj_respuestas VALUES (''30000000-0000-0000-0000-000000000038'', '
       || '''medicacion'', ''broker'', true, ''Toma enalapril 10 mg'') ON CONFLICT (integrante_id, pregunta_id, origen) '
       || 'DO UPDATE SET respuesta = EXCLUDED.respuesta, detalle = EXCLUDED.detalle');
DO $$ BEGIN PERFORM pg_sleep(0.5); END $$;
UPDATE fichas SET ddjj_observaciones = 'Toma enalapril' WHERE numero = 'FI-000038';
COMMIT;
SELECT 'la otra conexión guarda la respuesta: ' || r FROM dblink_get_result('otra') AS t(r text);
SELECT 'y queda libre: ' || (count(*) = 0) FROM dblink_get_result('otra') AS t(r text);
SELECT 'y guarda la Ficha: ' || dblink_exec('otra', 'UPDATE fichas SET ddjj_observaciones = ''Toma enalapril 10 mg'' WHERE numero = ''FI-000038''; COMMIT');
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'sistema'; SET LOCAL app.usuario_nombre = 'Sistema';
SELECT 'la IA toma primero la Ficha: ' || numero FROM fichas WHERE numero = 'FI-000039' FOR NO KEY UPDATE;
UPDATE lecturas_ia SET estado = 'lista', datos = '{"dni": "44222333"}', leido_en = now() WHERE documento_id = '20000000-0000-0000-0000-000000000391';
SELECT 'el broker en la otra conexión: ' || dblink_exec('otra', 'BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = ''broker''; '
       || 'SET LOCAL app.usuario_id = ''00000000-0000-0000-0000-0000000000b1''; SET LOCAL app.usuario_nombre = ''Broker Uno''');
SELECT 'borra el DNI sin esperar: ' || dblink_send_query('otra', 'DELETE FROM documentos WHERE id = ''20000000-0000-0000-0000-000000000391''');
DO $$ BEGIN PERFORM pg_sleep(0.5); END $$;
UPDATE fichas SET pre_dictamen = '{"dni": "coincide"}' WHERE numero = 'FI-000039';
COMMIT;
SELECT 'el broker borra el DNI: ' || r FROM dblink_get_result('otra') AS t(r text);
SELECT 'y queda libre: ' || (count(*) = 0) FROM dblink_get_result('otra') AS t(r text);
SELECT 'y confirma: ' || dblink_exec('otra', 'COMMIT');
SELECT 'otra conexión: ' || dblink_disconnect('otra');
SELECT 'FI-000038: observaciones ' || ddjj_observaciones || '; DDJJ ' || (SELECT string_agg(pregunta_id || ' ' || detalle, ', ')
       FROM ddjj_respuestas WHERE integrante_id = '30000000-0000-0000-0000-000000000038') FROM fichas WHERE numero = 'FI-000038';
SELECT 'FI-000039: pre-dictamen ' || coalesce(pre_dictamen::text, '-') || '; DNI ' || (SELECT count(*) FROM documentos WHERE ficha_id = f.id)
       || '; lectura ' || (SELECT count(*) FROM lecturas_ia WHERE documento_id = '20000000-0000-0000-0000-000000000391') FROM fichas f WHERE numero = 'FI-000039';
\else
\echo '    (sin la extensión dblink este caso no corre: la carrera necesita dos conexiones)'
\endif
\echo '49. Del borrador se sale solo al enviarlo (o al desistir), también para el equipo. Auditoría pasa a Auditoría, rechaza u'
\echo '    observa el borrador PMO FI-000040, con un aporte de $ 3.000 (deben fallar), y el envío del broker frena por el mínimo'
\echo '    (debe fallar); Auditoría marca como desistido el borrador FI-000041 (ok):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, aporte_per_capita) VALUES
 ('10000000-0000-0000-0000-000000000040','FI-000040','00000000-0000-0000-0000-0000000000b1','myc:pmo', 3000),
 ('10000000-0000-0000-0000-000000000041','FI-000041','00000000-0000-0000-0000-0000000000b1','care:directo', NULL);
UPDATE fichas SET estado = 'en_auditoria' WHERE numero = 'FI-000040';
UPDATE fichas SET estado = 'rechazada', rechazo_motivo_id = 'rec-ddjj' WHERE numero = 'FI-000040';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:codem}' WHERE numero = 'FI-000040';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1'; SET LOCAL app.usuario_nombre = 'Broker Uno';
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000040';
COMMIT;
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'desistida' WHERE numero = 'FI-000041';
SELECT string_agg(numero || ' ' || estado, ', ' ORDER BY numero) || '; audit log: ' || coalesce((SELECT string_agg(f.numero || ' ' || t.de || '->' || t.a
       || ' (' || t.por_rol || ')', ', ' ORDER BY t.id) FROM transiciones t JOIN fichas f ON f.id = t.ficha_id WHERE f.numero IN ('FI-000040', 'FI-000041')), 'nada')
FROM fichas WHERE numero IN ('FI-000040', 'FI-000041');
\echo '50. El integrante de un documento es de la misma Ficha, también para el equipo. Auditoría liga la partida de FI-000043'
\echo '    (de broker2) a la hija de esa Ficha (ok), y después al hijo de FI-000042, de broker1 (debe fallar):'
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, estado, aporte_per_capita) VALUES
 ('10000000-0000-0000-0000-000000000042','FI-000042','00000000-0000-0000-0000-0000000000b1','care:hibrido','en_auditoria', 42000),
 ('10000000-0000-0000-0000-000000000043','FI-000043','00000000-0000-0000-0000-0000000000b2','care:hibrido','en_auditoria', 42000);
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, cuit, nacionalidad) VALUES
 ('30000000-0000-0000-0000-000000000042','10000000-0000-0000-0000-000000000042', true, 0, 'Inés','Sosa','41222333','27412223330','Argentina'),
 ('30000000-0000-0000-0000-000000000043','10000000-0000-0000-0000-000000000043', true, 0, 'Luis','Mora','42333444','20423334440','Argentina');
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, vinculo, edad) VALUES
 ('30000000-0000-0000-0000-000000000421','10000000-0000-0000-0000-000000000042', false, 1, 'Tomás','Sosa','63111222','Hijo/a', 7),
 ('30000000-0000-0000-0000-000000000431','10000000-0000-0000-0000-000000000043', false, 1, 'Sara','Mora','64111222','Hijo/a', 5);
INSERT INTO documentos (id, ficha_id, integrante_id, tipo, nombre, mime, tamano, sha256, storage_key) VALUES
 ('20000000-0000-0000-0000-000000000421','10000000-0000-0000-0000-000000000042','30000000-0000-0000-0000-000000000421','partida','partida.pdf','application/pdf',10,repeat('8',64),'k42-partida'),
 ('20000000-0000-0000-0000-000000000431','10000000-0000-0000-0000-000000000043','30000000-0000-0000-0000-000000000431','partida','partida.pdf','application/pdf',10,repeat('9',64),'k43-partida');
UPDATE documentos SET integrante_id = '30000000-0000-0000-0000-000000000421' WHERE id = '20000000-0000-0000-0000-000000000431';
\echo '    con FI-000042 en Auditoría y sin observar, broker1 suma una respuesta a la DDJJ (debe fallar). Observada con «Grupo'
\echo '    familiar», quita a su hijo con el usuario de la aplicación (ok): la base desliga solo la partida de su Ficha, y la de'
\echo '    broker2 sigue con su hija:'
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO ddjj_respuestas VALUES ('30000000-0000-0000-0000-000000000042','renal','broker', false, NULL);
COMMIT;
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{grupo,ddjj,doc:partida,doc:dni_familiar}' WHERE numero = 'FI-000042';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
DELETE FROM integrantes WHERE id = '30000000-0000-0000-0000-000000000421';
COMMIT;
SELECT string_agg(f.numero || ' ' || d.tipo || ': ' || coalesce(i.nombre, 'sin integrante'), ', ' ORDER BY f.numero)
FROM documentos d JOIN fichas f ON f.id = d.ficha_id LEFT JOIN integrantes i ON i.id = d.integrante_id
WHERE d.id IN ('20000000-0000-0000-0000-000000000421', '20000000-0000-0000-0000-000000000431');
\echo '51. La comisión lleva el número de la Ficha, su modalidad y el período, como en el núcleo: los copia la base, aunque el'
\echo '    sistema mande otros (ok). Con el usuario de la aplicación, Contable ve la cola con el número de cada Ficha sin leer'
\echo '    las Fichas, y Consulta la lee (ok); Contable no cambia el número (queda el de la Ficha) y Consulta no liquida (0 filas):'
INSERT INTO usuarios (id, usuario, nombre, rol, hash_password) VALUES ('00000000-0000-0000-0000-0000000000f1','consu','Consulta','consulta','x');
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, estado, aporte_per_capita) VALUES
 ('10000000-0000-0000-0000-000000000044','FI-000044','00000000-0000-0000-0000-0000000000b2','myc:pmo','aprobada', 25000);
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'sistema'; SET LOCAL app.usuario_nombre = 'Sistema';
INSERT INTO comisiones (ficha_id, ficha_numero, modalidad, broker_id, capitas, base, monto) VALUES
 ('10000000-0000-0000-0000-000000000044', 'FI-999999', 'directo', '00000000-0000-0000-0000-0000000000b2', 2, 0, 36000);
COMMIT;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'contable'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000d1';
SELECT 'Contable ve: ' || string_agg(ficha_numero || ' ' || modalidad || ' $' || monto || ' ' || estado, ', ' ORDER BY ficha_numero)
       || '; del mes: ' || bool_and(periodo = to_char(now() AT TIME ZONE 'America/Argentina/Buenos_Aires', 'YYYY-MM'))
       || '; Fichas que lee: ' || (SELECT count(*) FROM fichas) FROM comisiones;
UPDATE comisiones SET ficha_numero = 'FI-000001', modalidad = 'directo' WHERE ficha_id = '10000000-0000-0000-0000-000000000044';
SELECT 'Contable cambia el número: queda ' || ficha_numero || ' ' || modalidad FROM comisiones WHERE ficha_id = '10000000-0000-0000-0000-000000000044';
COMMIT;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'consulta'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000f1';
SELECT 'Consulta ve: ' || string_agg(ficha_numero || ' ' || estado, ', ' ORDER BY ficha_numero) FROM comisiones;
WITH c AS (UPDATE comisiones SET estado = 'liquidada' WHERE ficha_id = '10000000-0000-0000-0000-000000000044' RETURNING 1) SELECT 'Consulta liquida: ' || count(*) || ' filas' FROM c;
COMMIT;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
SELECT 'broker1 ve: ' || string_agg(ficha_numero, ', ') FROM comisiones;
COMMIT;
\echo '52. Las funciones que corren como dueñas las ejecuta solo el usuario de la aplicación. Con rol_broker, preguntar si FI-000024'
\echo '    (de broker2) tiene Clave Fiscal, si existe un integrante de broker2 o el aporte mínimo por la función (deben fallar); el'
\echo '    monto lo lee en su vista (ok):'
BEGIN; SET LOCAL ROLE rol_broker; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
SELECT clave_guardada('10000000-0000-0000-0000-000000000024');
SELECT integrante_existe('30000000-0000-0000-0000-000000000043');
SELECT aporte_minimo();
SELECT 'broker1 lee el mínimo en su vista: ' || aporte_minimo_pmo FROM aporte_minimo_vigente;
COMMIT;
\echo '53. TRUNCATE no pasa por los controles de cada fila. Sin el usuario de la aplicación y con rol de broker, vaciar las respuestas'
\echo '    de la DDJJ, las lecturas de la IA, las consultas de la clave, las comisiones, los envíos, los eventos y sus entregas, los'
\echo '    mensajes, los miembros y las salas del chat, los motivos, los integrantes o las Fichas (deben fallar). Fila por fila, sí:'
\echo '    broker1 suma y borra una respuesta de la DDJJ en su borrador FI-000038 (ok):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO arca_consultas (ficha_id, usuario_id, motivo) VALUES ('10000000-0000-0000-0000-000000000024', '00000000-0000-0000-0000-0000000000a1', 'Cargar la clave en ARCA');
SET app.usuario_rol = 'sistema'; RESET app.usuario_id;
INSERT INTO eventos (id, tipo, payload) VALUES ('50000000-0000-0000-0000-000000000044', 'ficha.aprobada', '{"numero": "FI-000044"}');
INSERT INTO eventos_entregas (evento_id, destino, estado) VALUES ('50000000-0000-0000-0000-000000000044', 'comisiones', 'entregado');
INSERT INTO envios (ficha_id, canal, plantilla, destino, estado) VALUES ('10000000-0000-0000-0000-000000000024', 'whatsapp', 'qr_arca', '+5491100000000', 'enviado');
SET app.usuario_rol = 'broker'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000b1'; SET client_min_messages = warning;
TRUNCATE ddjj_respuestas;
TRUNCATE lecturas_ia;
TRUNCATE arca_consultas;
TRUNCATE comisiones;
TRUNCATE envios;
TRUNCATE eventos_entregas;
TRUNCATE eventos CASCADE;
TRUNCATE mensajes;
TRUNCATE sala_miembros;
TRUNCATE salas_chat CASCADE;
TRUNCATE motivos CASCADE;
TRUNCATE integrantes CASCADE;
TRUNCATE fichas CASCADE;
WITH r AS (INSERT INTO ddjj_respuestas VALUES ('30000000-0000-0000-0000-000000000038','renal','broker', false, NULL) RETURNING 1)
SELECT 'broker1 suma una respuesta: ' || count(*) || ' fila' FROM r;
WITH r AS (DELETE FROM ddjj_respuestas WHERE integrante_id = '30000000-0000-0000-0000-000000000038' AND pregunta_id = 'renal' RETURNING 1)
SELECT 'y la borra: ' || count(*) || ' fila' FROM r;
RESET client_min_messages;
SELECT 'siguen: DDJJ ' || (SELECT count(*) > 0 FROM ddjj_respuestas) || ', lecturas ' || (SELECT count(*) > 0 FROM lecturas_ia)
       || ', consultas ' || (SELECT count(*) > 0 FROM arca_consultas) || ', comisiones ' || (SELECT count(*) > 0 FROM comisiones)
       || ', envíos ' || (SELECT count(*) > 0 FROM envios) || ', eventos ' || (SELECT count(*) > 0 FROM eventos)
       || ', entregas ' || (SELECT count(*) > 0 FROM eventos_entregas) || ', mensajes ' || (SELECT count(*) > 0 FROM mensajes)
       || ', miembros ' || (SELECT count(*) > 0 FROM sala_miembros) || ', salas ' || (SELECT count(*) > 0 FROM salas_chat)
       || ', motivos ' || (SELECT count(*) > 0 FROM motivos)
       || ', integrantes ' || (SELECT count(*) > 0 FROM integrantes) || ', Fichas ' || (SELECT count(*) > 0 FROM fichas);
\echo '54. Volver a firmar: las firmas no se borran, la ronda vigente sube de a una. FI-000045 de broker1 (Génesis Directo, con'
\echo '    firma del afiliado) tiene la firma del afiliado y la de la auditora, y Auditoría la observa con «DDJJ». Con el usuario'
\echo '    de la aplicación, broker1 anula las firmas sin reenviarla y borra a mano una respuesta del afiliado (deben fallar); la'
\echo '    auditora las anula con la Ficha observada (debe fallar): de una observada, las anula el reenvío.'
INSERT INTO usuarios (id, usuario, nombre, rol, hash_password) VALUES ('00000000-0000-0000-0000-0000000000e1','medi','Médica Auditora','medico','x');
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, estado, ddjj_aclaracion) VALUES
 ('10000000-0000-0000-0000-000000000045','FI-000045','00000000-0000-0000-0000-0000000000b1','care:directo','firma_afiliado','Lucía Benítez');
INSERT INTO integrantes (id, ficha_id, es_titular, orden, nombre, apellido, dni, cuit, nacionalidad) VALUES
 ('30000000-0000-0000-0000-000000000045','10000000-0000-0000-0000-000000000045', true, 0, 'Lucía','Benítez','45111222','27451112220','Argentina');
INSERT INTO ddjj_respuestas VALUES ('30000000-0000-0000-0000-000000000045','renal','broker', false, NULL),
 ('30000000-0000-0000-0000-000000000045','renal','afiliado', false, NULL), ('30000000-0000-0000-0000-000000000045','cardio','afiliado', true, 'Soplo leve');
INSERT INTO documentos (id, ficha_id, tipo, nombre, mime, tamano, sha256, storage_key) VALUES
 ('20000000-0000-0000-0000-000000000451','10000000-0000-0000-0000-000000000045','ddjj_firmada','ddjj-firmada.pdf','application/pdf',10,repeat('d',64),'k45-ddjj');
SET app.usuario_rol = 'sistema'; RESET app.usuario_id;
INSERT INTO firmas_ficha (ficha_id, orden, tipo, hash_documento, hash_evidencia, hash_anterior, firmado_en, texto_firmado, firma, clave_publica, hash_eslabon, firmante_nombre, evidencia)
 VALUES ('10000000-0000-0000-0000-000000000045',1,'afiliado',repeat('1',64),repeat('2',64),repeat('0',64),now(),'t','f','p',encode(sha256('FI-000045 1.1'),'hex'),'Lucía Benítez','{}');
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'firma_auditora' WHERE numero = 'FI-000045';
INSERT INTO firmas_ficha (ficha_id, orden, tipo, hash_documento, hash_evidencia, hash_anterior, firmado_en, texto_firmado, firma, clave_publica, hash_eslabon, firmante_id, firmante_nombre, evidencia)
 VALUES ('10000000-0000-0000-0000-000000000045',2,'auditora',repeat('1',64),repeat('2',64),encode(sha256('FI-000045 1.1'),'hex'),now(),'t','f','p',encode(sha256('FI-000045 1.2'),'hex'),'00000000-0000-0000-0000-0000000000a1','Auditora','{}');
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{ddjj}' WHERE numero = 'FI-000045';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1'; SET LOCAL app.detalle = 'Corrigió la DDJJ firmada';
UPDATE fichas SET firmas_ronda = firmas_ronda + 1 WHERE numero = 'FI-000045';
DELETE FROM ddjj_respuestas WHERE integrante_id = '30000000-0000-0000-0000-000000000045' AND pregunta_id = 'cardio' AND origen = 'afiliado';
COMMIT;
BEGIN; SET LOCAL app.usuario_rol = 'auditor'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000a1'; SET LOCAL app.detalle = 'Corrigió la DDJJ firmada';
UPDATE fichas SET firmas_ronda = firmas_ronda + 1 WHERE numero = 'FI-000045';
COMMIT;
\echo '    broker1 corrige su respuesta y reenvía la Ficha anulando las firmas, con otro nombre en el pedido (ok): la anulación y'
\echo '    el paso quedan a su nombre, se borran la aclaración y las respuestas del afiliado, la DDJJ firmada sigue en el legajo y'
\echo '    las firmas anuladas siguen guardadas, con su ronda:'
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
SET LOCAL app.usuario_nombre = 'Otro Nombre'; SET LOCAL app.detalle = 'Cambió lo que ya estaba firmado: se vuelve a firmar.';
UPDATE ddjj_respuestas SET respuesta = true, detalle = 'Litiasis renal' WHERE integrante_id = '30000000-0000-0000-0000-000000000045' AND origen = 'broker';
UPDATE fichas SET estado = 'enviada', firmas_ronda = firmas_ronda + 1 WHERE numero = 'FI-000045';
COMMIT;
SELECT 'FI-000045 ' || estado || ', ronda ' || firmas_ronda || ', aclaración ' || coalesce(ddjj_aclaracion, 'borrada')
       || '; DDJJ: ' || (SELECT string_agg(r.origen || ' ' || r.pregunta_id || ' ' || r.respuesta, ', ' ORDER BY r.origen, r.pregunta_id) FROM ddjj_respuestas r WHERE r.integrante_id = '30000000-0000-0000-0000-000000000045')
       || '; legajo: ' || (SELECT string_agg(d.tipo, ', ') FROM documentos d WHERE d.ficha_id = f.id)
       || '; firmas: ' || (SELECT string_agg(w.ronda || '.' || w.orden || ' ' || w.tipo, ', ' ORDER BY w.ronda, w.orden) FROM firmas_ficha w WHERE w.ficha_id = f.id)
FROM fichas f WHERE numero = 'FI-000045';
SELECT 'anulada la ronda ' || ronda || ' (' || firmas || ' firmas) por ' || por_nombre || ' (' || por_rol || '): ' || motivo FROM firmas_anuladas WHERE ficha_id = '10000000-0000-0000-0000-000000000045';
SELECT 'audit log: ' || de || ' -> ' || a || ' por ' || por_nombre || ' (' || por_rol || ')' FROM transiciones WHERE ficha_id = '10000000-0000-0000-0000-000000000045' ORDER BY id DESC LIMIT 1;
\echo '    la cadena nueva empieza de cero. Auditoría la pasa a la firma del afiliado; el afiliado firma en el lugar 3, o en el 1'
\echo '    encadenado con la ronda anulada (deben fallar); firma desde cero, aunque mande otra ronda, y vuelve a responder la DDJJ'
\echo '    (ok: la ronda la pone la base); firman la auditora y la Médica Auditora (ok):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'firma_afiliado' WHERE numero = 'FI-000045';
SET app.usuario_rol = 'sistema'; RESET app.usuario_id;
INSERT INTO firmas_ficha (ficha_id, orden, tipo, hash_documento, hash_evidencia, hash_anterior, firmado_en, texto_firmado, firma, clave_publica, hash_eslabon, firmante_nombre, evidencia)
 VALUES ('10000000-0000-0000-0000-000000000045',3,'afiliado',repeat('1',64),repeat('2',64),encode(sha256('FI-000045 1.2'),'hex'),now(),'t','f','p',encode(sha256('FI-000045 2.1'),'hex'),'Lucía Benítez','{}');
INSERT INTO firmas_ficha (ficha_id, orden, tipo, hash_documento, hash_evidencia, hash_anterior, firmado_en, texto_firmado, firma, clave_publica, hash_eslabon, firmante_nombre, evidencia)
 VALUES ('10000000-0000-0000-0000-000000000045',1,'afiliado',repeat('1',64),repeat('2',64),encode(sha256('FI-000045 1.2'),'hex'),now(),'t','f','p',encode(sha256('FI-000045 2.1'),'hex'),'Lucía Benítez','{}');
INSERT INTO firmas_ficha (ficha_id, ronda, orden, tipo, hash_documento, hash_evidencia, hash_anterior, firmado_en, texto_firmado, firma, clave_publica, hash_eslabon, firmante_nombre, evidencia)
 VALUES ('10000000-0000-0000-0000-000000000045',9,1,'afiliado',repeat('1',64),repeat('2',64),repeat('0',64),now(),'t','f','p',encode(sha256('FI-000045 2.1'),'hex'),'Lucía Benítez','{}');
INSERT INTO ddjj_respuestas VALUES ('30000000-0000-0000-0000-000000000045','renal','afiliado', true, 'Litiasis renal');
UPDATE fichas SET ddjj_aclaracion = 'Lucía Benítez' WHERE numero = 'FI-000045';
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'firma_auditora' WHERE numero = 'FI-000045';
INSERT INTO firmas_ficha (ficha_id, orden, tipo, hash_documento, hash_evidencia, hash_anterior, firmado_en, texto_firmado, firma, clave_publica, hash_eslabon, firmante_id, firmante_nombre, evidencia)
 VALUES ('10000000-0000-0000-0000-000000000045',2,'auditora',repeat('1',64),repeat('2',64),encode(sha256('FI-000045 2.1'),'hex'),now(),'t','f','p',encode(sha256('FI-000045 2.2'),'hex'),'00000000-0000-0000-0000-0000000000a1','Auditora','{}');
UPDATE fichas SET estado = 'firma_medico' WHERE numero = 'FI-000045';
SET app.usuario_rol = 'medico'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000e1';
INSERT INTO firmas_ficha (ficha_id, orden, tipo, hash_documento, hash_evidencia, hash_anterior, firmado_en, texto_firmado, firma, clave_publica, hash_eslabon, firmante_id, firmante_nombre, evidencia)
 VALUES ('10000000-0000-0000-0000-000000000045',3,'medico',repeat('1',64),repeat('2',64),encode(sha256('FI-000045 2.2'),'hex'),now(),'t','f','p',encode(sha256('FI-000045 2.3'),'hex'),'00000000-0000-0000-0000-0000000000e1','Médica Auditora','{"dictamen": "apto"}');
UPDATE fichas SET estado = 'por_aprobar' WHERE numero = 'FI-000045';
SELECT 'FI-000045 ' || estado || ', ronda ' || firmas_ronda || '; firmas: ' || (SELECT string_agg(w.ronda || '.' || w.orden || ' ' || w.tipo || ' ' || w.firmante_nombre, ', ' ORDER BY w.ronda, w.orden) FROM firmas_ficha w WHERE w.ficha_id = f.id)
FROM fichas f WHERE numero = 'FI-000045';
\echo '55. El equipo reinicia las firmas («Reiniciar firmas»). FI-000045 está por aprobar, con la cadena completa: no las reinician'
\echo '    Comercial ni el sistema, ni la Médica Auditora sin motivo o con uno corto, y la ronda no salta ni baja (deben fallar):'
BEGIN; SET LOCAL app.usuario_rol = 'comercial'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000c1'; SET LOCAL app.detalle = 'Cambió la cartilla del plan';
UPDATE fichas SET firmas_ronda = firmas_ronda + 1 WHERE numero = 'FI-000045';
COMMIT;
BEGIN; SET LOCAL app.usuario_rol = 'sistema'; SET LOCAL app.usuario_id = ''; SET LOCAL app.usuario_nombre = 'Sistema'; SET LOCAL app.detalle = 'Cambió la cartilla del plan';
UPDATE fichas SET firmas_ronda = firmas_ronda + 1 WHERE numero = 'FI-000045';
COMMIT;
BEGIN; SET LOCAL app.usuario_rol = 'medico'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000e1'; SET LOCAL app.detalle = '';
UPDATE fichas SET firmas_ronda = firmas_ronda + 1 WHERE numero = 'FI-000045';
SET LOCAL app.detalle = '  ok  ';
UPDATE fichas SET firmas_ronda = firmas_ronda + 1 WHERE numero = 'FI-000045';
SET LOCAL app.detalle = 'Cambió la cartilla del plan';
UPDATE fichas SET firmas_ronda = firmas_ronda + 2 WHERE numero = 'FI-000045';
UPDATE fichas SET firmas_ronda = 1 WHERE numero = 'FI-000045';
COMMIT;
\echo '    la Médica Auditora las reinicia con motivo, y la Ficha vuelve a la firma del afiliado (ok): queda a su nombre, sin la'
\echo '    aclaración ni las respuestas del afiliado; reiniciarlas otra vez, sin firmas en la ronda nueva (debe fallar):'
BEGIN; SET LOCAL app.usuario_rol = 'medico'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000e1'; SET LOCAL app.detalle = 'Cambió la cartilla del plan';
UPDATE fichas SET estado = 'firma_afiliado', firmas_ronda = firmas_ronda + 1 WHERE numero = 'FI-000045';
UPDATE fichas SET firmas_ronda = firmas_ronda + 1 WHERE numero = 'FI-000045';
COMMIT;
SELECT 'FI-000045 ' || estado || ', ronda ' || firmas_ronda || ', aclaración ' || coalesce(ddjj_aclaracion, 'borrada')
       || ', respuestas del afiliado ' || (SELECT count(*) FROM ddjj_respuestas WHERE integrante_id = '30000000-0000-0000-0000-000000000045' AND origen = 'afiliado')
       || '; anuladas: ' || (SELECT string_agg('ronda ' || a.ronda || ' (' || a.firmas || ') por ' || a.por_nombre || ' (' || a.por_rol || ')', ', ' ORDER BY a.ronda) FROM firmas_anuladas a WHERE a.ficha_id = f.id)
       || '; firmas guardadas ' || (SELECT count(*) FROM firmas_ficha w WHERE w.ficha_id = f.id)
       || ', vigentes ' || (SELECT count(*) FROM firmas_ficha w WHERE w.ficha_id = f.id AND w.ronda = f.firmas_ronda)
FROM fichas f WHERE numero = 'FI-000045';
\echo '    nunca en una Ficha cerrada ni en un borrador, ni al cerrarla: Dirección anula las de FI-000003 (aprobada) o las del'
\echo '    borrador FI-000038, o aprueba FI-000045 anulando sus firmas (deben fallar):'
BEGIN; SET LOCAL app.usuario_rol = 'admin'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-00000000000a'; SET LOCAL app.detalle = 'Cambió la cartilla del plan';
UPDATE fichas SET firmas_ronda = firmas_ronda + 1 WHERE numero = 'FI-000003';
UPDATE fichas SET firmas_ronda = firmas_ronda + 1 WHERE numero = 'FI-000038';
UPDATE fichas SET estado = 'aprobada', firmas_ronda = firmas_ronda + 1 WHERE numero = 'FI-000045';
COMMIT;
\echo '56. Con override. FI-000002 (de broker2, Plan Único) tiene la firma de la auditora y el override de Dirección: no reinician'
\echo '    la cadena la auditora ni la Médica Auditora (deben fallar); el Administrador Principal sí (ok), y la cadena nueva empieza'
\echo '    de cero con la auditora y otro override (ok):'
BEGIN; SET LOCAL app.usuario_rol = 'auditor'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000a1'; SET LOCAL app.detalle = 'El afiliado cambió de plan';
UPDATE fichas SET firmas_ronda = firmas_ronda + 1 WHERE numero = 'FI-000002';
COMMIT;
BEGIN; SET LOCAL app.usuario_rol = 'medico'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000e1'; SET LOCAL app.detalle = 'El afiliado cambió de plan';
UPDATE fichas SET firmas_ronda = firmas_ronda + 1 WHERE numero = 'FI-000002';
COMMIT;
BEGIN; SET LOCAL app.usuario_rol = 'admin'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-00000000000a'; SET LOCAL app.detalle = 'El afiliado cambió de plan';
UPDATE fichas SET estado = 'firma_auditora', firmas_ronda = firmas_ronda + 1 WHERE numero = 'FI-000002';
COMMIT;
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
INSERT INTO firmas_ficha (ficha_id, orden, tipo, hash_documento, hash_evidencia, hash_anterior, firmado_en, texto_firmado, firma, clave_publica, hash_eslabon, firmante_id, firmante_nombre, evidencia)
 VALUES ('10000000-0000-0000-0000-000000000002',1,'auditora',repeat('1',64),repeat('2',64),repeat('0',64),now(),'t','f','p',encode(sha256('FI-000002 2.1'),'hex'),'00000000-0000-0000-0000-0000000000a1','Auditora','{}');
UPDATE fichas SET estado = 'firma_medico' WHERE numero = 'FI-000002';
SET app.usuario_rol = 'admin'; SET app.usuario_id = '00000000-0000-0000-0000-00000000000a';
INSERT INTO firmas_ficha (ficha_id, orden, tipo, hash_documento, hash_evidencia, hash_anterior, firmado_en, texto_firmado, firma, clave_publica, hash_eslabon, firmante_id, firmante_nombre, evidencia)
 VALUES ('10000000-0000-0000-0000-000000000002',2,'override',repeat('1',64),repeat('2',64),encode(sha256('FI-000002 2.1'),'hex'),now(),'t','f','p',encode(sha256('FI-000002 2.2'),'hex'),'00000000-0000-0000-0000-00000000000a','Diego Andrés Romano','{"reemplaza":"medico"}');
UPDATE fichas SET estado = 'traspaso' WHERE numero = 'FI-000002';
SELECT 'FI-000002 ' || estado || ', ronda ' || firmas_ronda || '; firmas: ' || (SELECT string_agg(w.ronda || '.' || w.orden || ' ' || w.tipo || ' ' || w.firmante_nombre, ', ' ORDER BY w.ronda, w.orden) FROM firmas_ficha w WHERE w.ficha_id = f.id)
FROM fichas f WHERE numero = 'FI-000002';
\echo '    Auditoría la observa por el CODEM, y broker2 la reenvía sin anular las firmas (ok: siguen vigentes); ya enviada, la'
\echo '    auditora no reinicia las firmas (debe fallar); observada otra vez, broker2 la reenvía y anula la cadena, aunque tenga'
\echo '    override (ok):'
SET app.usuario_rol = 'auditor'; SET app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:codem}' WHERE numero = 'FI-000002';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b2';
UPDATE fichas SET estado = 'enviada' WHERE numero = 'FI-000002';
COMMIT;
BEGIN; SET LOCAL app.usuario_rol = 'auditor'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000a1'; SET LOCAL app.detalle = 'El afiliado cambió de plan';
UPDATE fichas SET firmas_ronda = firmas_ronda + 1 WHERE numero = 'FI-000002';
UPDATE fichas SET estado = 'observada', observacion_motivo_id = 'obs-codem', observacion_permisos = '{doc:codem}' WHERE numero = 'FI-000002';
COMMIT;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b2';
SET LOCAL app.detalle = 'Cambió un documento firmado: se vuelve a firmar.';
UPDATE fichas SET estado = 'enviada', firmas_ronda = firmas_ronda + 1 WHERE numero = 'FI-000002';
COMMIT;
SELECT 'FI-000002 ' || estado || ', ronda ' || firmas_ronda || '; anuladas: ' || (SELECT string_agg('ronda ' || a.ronda || ' (' || a.firmas || ') por ' || a.por_nombre || ' (' || a.por_rol || ')', ', ' ORDER BY a.ronda) FROM firmas_anuladas a WHERE a.ficha_id = f.id)
FROM fichas f WHERE numero = 'FI-000002';
\echo '57. Las anulaciones las anota solo la base: agregar una, cambiarla, borrarla o vaciar la tabla (deben fallar, también para'
\echo '    Dirección). Con el usuario de la aplicación y permiso de lectura, broker1 no las lee (0 filas) y Auditoría sí (ok); la'
\echo '    ronda que manda broker1 al crear su borrador FI-000046 no cuenta: empieza en la 1 (ok):'
SET app.usuario_rol = 'admin'; SET app.usuario_id = '00000000-0000-0000-0000-00000000000a';
INSERT INTO firmas_anuladas (ficha_id, ronda, firmas, por_id, por_nombre, por_rol, motivo) VALUES
 ('10000000-0000-0000-0000-000000000045', 9, 1, '00000000-0000-0000-0000-00000000000a', 'Diego Andrés Romano', 'admin', 'Anulada a mano');
UPDATE firmas_anuladas SET motivo = 'Otro motivo' WHERE ficha_id = '10000000-0000-0000-0000-000000000045';
DELETE FROM firmas_anuladas WHERE ficha_id = '10000000-0000-0000-0000-000000000045';
TRUNCATE firmas_anuladas;
RESET app.usuario_rol; RESET app.usuario_id;
GRANT SELECT, INSERT, UPDATE, DELETE ON firmas_anuladas TO app_salud;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
SELECT 'broker1 lee anulaciones: ' || count(*) || ' filas' FROM firmas_anuladas;
INSERT INTO fichas (id, numero, broker_id, plan_unidad_id, firmas_ronda) VALUES ('10000000-0000-0000-0000-000000000046','FI-000046','00000000-0000-0000-0000-0000000000b1','care:directo', 7);
SELECT 'su borrador FI-000046 empieza en la ronda ' || firmas_ronda FROM fichas WHERE numero = 'FI-000046';
COMMIT;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'auditor'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
SELECT 'Auditoría lee: ' || string_agg(f.numero || ' ronda ' || a.ronda || ' por ' || a.por_nombre, ', ' ORDER BY f.numero, a.ronda) FROM firmas_anuladas a JOIN fichas f ON f.id = a.ficha_id;
COMMIT;
\echo '58. El chat es inmutable: ningún mensaje se edita ni se borra, para nadie. Con el usuario de la aplicación, broker1'
\echo '    escribe en su canal un mensaje con otra fecha (ok: queda con la fecha de ahora); cambiarle el texto o la fecha, o'
\echo '    borrarlo, aunque sea suyo y recién escrito (deben fallar):'
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'broker'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO mensajes (sala_id, seq, autor_id, tipo, texto, creado_en) VALUES
 ('brk_1', 3, '00000000-0000-0000-0000-0000000000b1', 'texto', 'Adjunto el CODEM', now() - interval '3 hours');
SELECT 'broker1 escribe: con la fecha de ahora ' || (creado_en = now()) FROM mensajes WHERE sala_id = 'brk_1' AND seq = 3;
UPDATE mensajes SET texto = 'Adjunto el CODEM corregido' WHERE sala_id = 'brk_1' AND seq = 3;
UPDATE mensajes SET creado_en = now() + interval '1 day' WHERE sala_id = 'brk_1' AND seq = 3;
DELETE FROM mensajes WHERE sala_id = 'brk_1' AND seq = 3;
COMMIT;
\echo '    Comercial, con el usuario de la aplicación, no edita ni borra el suyo, el de broker1 ni el del bot; el sistema no'
\echo '    corrige un aviso del bot (deben fallar):'
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'comercial'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000c1';
UPDATE mensajes SET texto = 'Aprobada' WHERE sala_id = 'brk_1' AND seq = 2;
DELETE FROM mensajes WHERE sala_id = 'brk_2' AND seq = 1;
UPDATE mensajes SET texto = 'Otra cosa' WHERE sala_id = 'brk_1' AND seq = 3;
DELETE FROM mensajes WHERE sala_id = 'brk_1' AND seq = 1;
COMMIT;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'sistema'; SET LOCAL app.usuario_nombre = 'Sistema';
UPDATE mensajes SET ficha = ficha || '{"comentario": "corregido"}' WHERE sala_id = 'brk_1' AND seq = 1;
COMMIT;
\echo '    tampoco el dueño de las tablas con el rol de Dirección: editar, borrar uno o vaciar el canal de broker1 (deben fallar).'
\echo '    Los mensajes siguen todos, como se escribieron (ok):'
SET app.usuario_rol = 'admin'; SET app.usuario_id = '00000000-0000-0000-0000-00000000000a';
UPDATE mensajes SET texto = 'Cambiado por Dirección' WHERE sala_id = 'brk_1' AND seq = 2;
DELETE FROM mensajes WHERE sala_id = 'brk_1' AND seq = 3;
DELETE FROM mensajes WHERE sala_id = 'brk_1';
RESET app.usuario_rol; RESET app.usuario_id;
SELECT 'mensajes: ' || string_agg(sala_id || ' ' || seq || ' ' || tipo || ' «' || left(texto, 24) || '»', ', ' ORDER BY sala_id, seq) FROM mensajes;
\echo '59. Comisiones: las crea solo la aprobación de la Ficha (el sistema). Dirección aprueba FI-000043 de broker2 (ok). Con el'
\echo '    usuario de la aplicación, no crean su comisión Contable, Comercial ni Dirección, ni el sistema crea una para la observada'
\echo '    FI-000042 (deben fallar); el sistema crea la de FI-000043 aunque la mande liquidada (ok: queda pendiente), y no crea'
\echo '    otra para la misma Ficha (debe fallar):'
SET app.usuario_rol = 'admin'; SET app.usuario_id = '00000000-0000-0000-0000-00000000000a';
UPDATE fichas SET estado = 'aprobada' WHERE numero = 'FI-000043';
RESET app.usuario_rol; RESET app.usuario_id;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'contable'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000d1';
INSERT INTO comisiones (ficha_id, broker_id, capitas, base, monto) VALUES ('10000000-0000-0000-0000-000000000043', '00000000-0000-0000-0000-0000000000b2', 2, 42000, 84000);
COMMIT;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'comercial'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000c1';
INSERT INTO comisiones (ficha_id, broker_id, capitas, base, monto) VALUES ('10000000-0000-0000-0000-000000000043', '00000000-0000-0000-0000-0000000000b2', 2, 42000, 84000);
COMMIT;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'admin'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-00000000000a';
INSERT INTO comisiones (ficha_id, broker_id, capitas, base, monto) VALUES ('10000000-0000-0000-0000-000000000043', '00000000-0000-0000-0000-0000000000b2', 2, 42000, 84000);
COMMIT;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'sistema'; SET LOCAL app.usuario_nombre = 'Sistema';
INSERT INTO comisiones (ficha_id, broker_id, capitas, base, monto) VALUES ('10000000-0000-0000-0000-000000000042', '00000000-0000-0000-0000-0000000000b1', 1, 42000, 42000);
INSERT INTO comisiones (ficha_id, broker_id, capitas, base, monto, estado, liquidada_en) VALUES
 ('10000000-0000-0000-0000-000000000043', '00000000-0000-0000-0000-0000000000b2', 2, 42000, 84000, 'liquidada', now());
SELECT 'el sistema crea la de FI-000043: ' || estado || ', liquidada ' || coalesce(liquidada_en::text, 'nunca') FROM comisiones WHERE ficha_id = '10000000-0000-0000-0000-000000000043';
INSERT INTO comisiones (ficha_id, broker_id, capitas, base, monto) VALUES ('10000000-0000-0000-0000-000000000043', '00000000-0000-0000-0000-0000000000b2', 2, 42000, 84000);
COMMIT;
\echo '    liquidar: Comercial no liquida, y Contable no cambia el monto ni salta de pendiente a pagada (deben fallar); Contable'
\echo '    liquida la de FI-000043 aunque mande otra fecha y otro usuario (ok: los anota la base), y no la vuelve a pendiente (debe'
\echo '    fallar); Dirección liquida la de FI-000024 y paga la de FI-000003 (ok), y no la vuelve a liquidada (debe fallar):'
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'comercial'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000c1';
UPDATE comisiones SET estado = 'liquidada' WHERE ficha_id = '10000000-0000-0000-0000-000000000043';
COMMIT;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'contable'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000d1';
UPDATE comisiones SET monto = 90000 WHERE ficha_id = '10000000-0000-0000-0000-000000000043';
UPDATE comisiones SET estado = 'pagada' WHERE ficha_id = '10000000-0000-0000-0000-000000000043';
UPDATE comisiones SET estado = 'liquidada', liquidada_en = now() - interval '1 day', liquidada_por = '00000000-0000-0000-0000-0000000000a1'
 WHERE ficha_id = '10000000-0000-0000-0000-000000000043';
UPDATE comisiones SET estado = 'pendiente' WHERE ficha_id = '10000000-0000-0000-0000-000000000043';
COMMIT;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'admin'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-00000000000a';
UPDATE comisiones SET estado = 'liquidada' WHERE ficha_id = '10000000-0000-0000-0000-000000000024';
UPDATE comisiones SET estado = 'pagada' WHERE ficha_id = '10000000-0000-0000-0000-000000000003';
UPDATE comisiones SET estado = 'liquidada' WHERE ficha_id = '10000000-0000-0000-0000-000000000003';
COMMIT;
\echo '    borrar una comisión: Contable con el usuario de la aplicación, y Dirección como dueña de las tablas (deben fallar). La'
\echo '    cola queda con quién liquidó cada una, y Consulta la lee (ok):'
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'contable'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000d1';
DELETE FROM comisiones WHERE ficha_id = '10000000-0000-0000-0000-000000000044';
COMMIT;
SET app.usuario_rol = 'admin'; SET app.usuario_id = '00000000-0000-0000-0000-00000000000a';
DELETE FROM comisiones WHERE ficha_id = '10000000-0000-0000-0000-000000000044';
RESET app.usuario_rol; RESET app.usuario_id;
SELECT 'cola: ' || string_agg(c.ficha_numero || ' ' || c.estado || coalesce(' (liquidó ' || u.nombre
       || CASE WHEN c.liquidada_en > now() - interval '1 hour' THEN ', hoy)' ELSE ', otro día)' END, ''), ', ' ORDER BY c.ficha_numero)
FROM comisiones c LEFT JOIN usuarios u ON u.id = c.liquidada_por;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'consulta'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000f1';
SELECT 'Consulta ve: ' || string_agg(ficha_numero || ' ' || estado, ', ' ORDER BY ficha_numero) FROM comisiones;
COMMIT;
\echo '60. Quién queda en el audit log lo pone la base, con el nombre y el rol de usuarios. Dirección pasa FI-000030 a Auditoría'
\echo '    aunque el pedido traiga otro nombre (ok: queda Diego Andrés Romano). Si la sesión no coincide, el cambio de estado no'
\echo '    pasa: el rol de auditora con el usuario de broker1, un usuario que no existe o uno dado de baja, la auditora sin'
\echo '    usuario y el sistema sin nombre (deben fallar):'
SELECT max(id) AS ultimo_paso FROM transiciones \gset
INSERT INTO usuarios (id, usuario, nombre, rol, hash_password, activo) VALUES ('00000000-0000-0000-0000-0000000000a2','audi2','Auditora de Baja','auditor','x', false);
BEGIN; SET LOCAL app.usuario_rol = 'admin'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-00000000000a'; SET LOCAL app.usuario_nombre = 'Alguien';
UPDATE fichas SET estado = 'en_auditoria' WHERE numero = 'FI-000030';
COMMIT;
BEGIN; SET LOCAL app.usuario_rol = 'auditor'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000b1';
UPDATE fichas SET estado = 'auditoria_medica' WHERE numero = 'FI-000030';
SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000ff';
UPDATE fichas SET estado = 'auditoria_medica' WHERE numero = 'FI-000030';
SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000a2';
UPDATE fichas SET estado = 'auditoria_medica' WHERE numero = 'FI-000030';
SET LOCAL app.usuario_id = '';
UPDATE fichas SET estado = 'auditoria_medica' WHERE numero = 'FI-000030';
SET LOCAL app.usuario_rol = 'sistema'; SET LOCAL app.usuario_nombre = ' ';
UPDATE fichas SET estado = 'auditoria_medica' WHERE numero = 'FI-000030';
COMMIT;
\echo '    el afiliado firma en la página pública y el sistema pasa FI-000045 a la firma de la auditora con su nombre (ok: sin'
\echo '    usuario, quedan el nombre del pedido y el rol del sistema). Con la sesión de otro usuario, Dirección no reinicia esas'
\echo '    firmas y Contable no liquida la comisión de FI-000044 (deben fallar):'
BEGIN; SET LOCAL app.usuario_rol = 'sistema'; SET LOCAL app.usuario_id = ''; SET LOCAL app.usuario_nombre = 'Lucía Benítez';
INSERT INTO firmas_ficha (ficha_id, orden, tipo, hash_documento, hash_evidencia, hash_anterior, firmado_en, texto_firmado, firma, clave_publica, hash_eslabon, firmante_nombre, evidencia)
 VALUES ('10000000-0000-0000-0000-000000000045',1,'afiliado',repeat('1',64),repeat('2',64),repeat('0',64),now(),'t','f','p',encode(sha256('FI-000045 3.1'),'hex'),'Lucía Benítez','{}');
UPDATE fichas SET estado = 'firma_auditora', ddjj_aclaracion = 'Lucía Benítez' WHERE numero = 'FI-000045';
COMMIT;
BEGIN; SET LOCAL app.usuario_rol = 'admin'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000a1'; SET LOCAL app.detalle = 'Cambió la cartilla del plan';
UPDATE fichas SET firmas_ronda = firmas_ronda + 1 WHERE numero = 'FI-000045';
COMMIT;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'contable'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000a1';
UPDATE comisiones SET estado = 'liquidada' WHERE ficha_id = '10000000-0000-0000-0000-000000000044';
COMMIT;
SELECT 'audit log: ' || string_agg(f.numero || ' ' || t.de || ' -> ' || t.a || ' por ' || t.por_nombre || ' (' || t.por_rol
       || CASE WHEN t.por_id IS NULL THEN ', sin usuario' ELSE '' END || ')', '; ' ORDER BY t.id)
FROM transiciones t JOIN fichas f ON f.id = t.ficha_id WHERE t.id > :ultimo_paso;
\echo '61. Ninguna sala del chat se elimina, para nadie. Dirección crea el grupo «Recepción» (ok) y no borra ese grupo vacío, el'
\echo '    grupo «Auditoría», el canal de broker1 ni todas las salas (deben fallar). El canal de broker1 no pasa a broker2, no se'
\echo '    vuelve un grupo ni cambia de identificador (deben fallar); Dirección le cambia el nombre a su grupo y el contador de'
\echo '    mensajes del canal avanza (ok). Comercial, con el usuario de la aplicación y permiso de borrado, tampoco borra el'
\echo '    canal de broker2 (debe fallar). Quedan las cuatro salas (ok):'
SET app.usuario_rol = 'admin'; SET app.usuario_id = '00000000-0000-0000-0000-00000000000a';
INSERT INTO salas_chat (id, tipo, nombre, creado_por) VALUES ('grp_2', 'grupo', 'Recepción', '00000000-0000-0000-0000-00000000000a');
DELETE FROM salas_chat WHERE id = 'grp_2';
DELETE FROM salas_chat WHERE id = 'grp_1';
DELETE FROM salas_chat WHERE id = 'brk_1';
DELETE FROM salas_chat;
UPDATE salas_chat SET broker_id = '00000000-0000-0000-0000-0000000000b2' WHERE id = 'brk_1';
UPDATE salas_chat SET tipo = 'grupo', broker_id = NULL, nombre = 'Ex canal' WHERE id = 'brk_1';
UPDATE salas_chat SET id = 'brk_x' WHERE id = 'brk_1';
WITH c AS (UPDATE salas_chat SET nombre = 'Recepción y turnos' WHERE id = 'grp_2' RETURNING nombre)
SELECT 'grupo renombrado: «' || nombre || '»' FROM c;
WITH c AS (UPDATE salas_chat SET seq = seq + 1 WHERE id = 'brk_1' RETURNING seq)
SELECT 'contador del canal de broker1: ' || seq FROM c;
RESET app.usuario_rol; RESET app.usuario_id;
GRANT DELETE ON salas_chat TO app_salud;
BEGIN; SET LOCAL ROLE app_salud; SET LOCAL app.usuario_rol = 'comercial'; SET LOCAL app.usuario_id = '00000000-0000-0000-0000-0000000000c1';
DELETE FROM salas_chat WHERE id = 'brk_2';
COMMIT;
SELECT 'salas: ' || string_agg(s.id || ' ' || s.tipo || coalesce(' «' || s.nombre || '»', '') || coalesce(' de ' || u.nombre, ''), ', ' ORDER BY s.id)
FROM salas_chat s LEFT JOIN usuarios u ON u.id = s.broker_id;
\set ON_ERROR_ROLLBACK off
RESET app.usuario_rol; RESET app.usuario_id;
