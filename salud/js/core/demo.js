/* ==========================================================================
   Sistema de Gestión en Salud · Datos de demostración
   ---------------------------------------------------------------------------
   Genera 12 meses de operación coherente de una empresa de salud ficticia:
   afiliados y cuotas, consultorios, gastos fijos y variables, personal con
   recibos de haberes, cobros, pagos, CRM y tareas. Determinista (misma
   semilla → mismos datos). Todos los nombres son inventados.
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./modelo.js'), require('./calculos.js'), require('./prestacional.js'), require('./credenciales.js'), require('./firmas.js'), require('./juridico.js'), require('./voz.js'), require('./atencion.js'), require('./ventas.js'), require('./normativa.js'), require('./rnas.js'), require('./padron.js'), require('./credenciales-alta.js'), require('./telefonica.js'), require('./mesa-autorizaciones.js'), require('./internaciones.js'));
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.demo = factory(root.SALUD.modelo, root.SALUD.calculos, root.SALUD.prestacional, root.SALUD.credenciales, root.SALUD.firmas, root.SALUD.juridico, root.SALUD.voz, root.SALUD.atencion, root.SALUD.ventas, root.SALUD.normativa, root.SALUD.rnas, root.SALUD.padron, root.SALUD.credAlta, root.SALUD.telefonica, root.SALUD.mesaAut, root.SALUD.internaciones);
  }
})(typeof self !== 'undefined' ? self : this, function (modelo, calc, prest, cred, firmas, juridico, voz, atencion, ventas, normativa, rnas, padron, credAlta, tel, mesaAut, intern) {
  'use strict';

  /** Versión de los datos de ejemplo: si cambia, la demostración regenera los guardados en el navegador. */
  const VERSION = 21; // 2: legajos, vacaciones, legales y prestacional · 3: credenciales digitales · 4: firmas de la Dirección médica · 5: expedientes y buzón de Legales · 6: asistente telefónico, autorizaciones y telemedicina · 7: Ventas y Auditoría de Fichas · 8: Clave Fiscal al final, domicilio completo y trazabilidad por nombre · 9: Celius y MyC (antes Celsius y MIC) · 10: código de plan MyC-PMO · 11: correcciones que habilita Auditoría al observar y aporte mínimo PMO · 12: etapas con nombre claro, broker y auditora con nombre y apellido · 13: obra social del padrón RNAS y modalidad de pago de la cuota · 14: importaciones de altas y bajas del padrón ARCA/SSS · 15: altas de credenciales por plan, provisorias de 15 días, robot de avisos y tilde manual · 16: pedidos de autorización de familiares con la credencial suspendida o provisoria · 17: auditoría telefónica con rol propio, cuestionario de la empresa, intentos de llamado e informe orientativo · 18: DNI y CUIL/CUIT de cada titular y de cada familiar (buscador de la App del afiliado) · 19: Prestacional en cinco sectores: internaciones y cirugías, red por zona y empresa, consumo por zona y cobertura por fecha de la práctica · 20: comparador entre empresas: valores propios de cada empresa con prestadores compartidos, renegociaciones y días de internación por mes · 21: mesa de entradas de Autorizaciones: canal de ingreso, toma exclusiva, bono y documentación completa

  const { fechas, r2 } = calc;

  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const NOMBRES_F = ['María', 'Lucía', 'Florencia', 'Carolina', 'Valeria', 'Sofía', 'Julieta', 'Paula', 'Romina', 'Natalia', 'Agustina', 'Camila', 'Gabriela', 'Silvina', 'Laura', 'Mariana', 'Daniela', 'Verónica', 'Ana', 'Belén'];
  const NOMBRES_M = ['Juan', 'Martín', 'Diego', 'Pablo', 'Federico', 'Lucas', 'Matías', 'Santiago', 'Nicolás', 'Gustavo', 'Hernán', 'Sebastián', 'Alejandro', 'Ezequiel', 'Tomás', 'Leandro', 'Facundo', 'Rodrigo', 'Ignacio', 'Marcelo'];
  const APELLIDOS = ['González', 'Rodríguez', 'Fernández', 'López', 'Martínez', 'Pérez', 'Gómez', 'Díaz', 'Sánchez', 'Romero', 'Sosa', 'Álvarez', 'Torres', 'Ruiz', 'Ramírez', 'Flores', 'Benítez', 'Acosta', 'Medina', 'Herrera', 'Aguirre', 'Pereyra', 'Gutiérrez', 'Giménez', 'Molina', 'Silva', 'Castro', 'Rojas', 'Ortiz', 'Núñez', 'Luna', 'Juárez', 'Cabrera', 'Ríos', 'Ferreyra', 'Godoy', 'Morales', 'Domínguez', 'Moreno', 'Peralta'];

  /* ---------- Legajos completos: contacto, emergencias, salud, entrevista, CV y ausencias ----------
     Usa su propio generador de números para no alterar el resto de la demostración. */
  function legajosCompletos(db, personal, hoy, semilla, id, ts) {
    const rnd = rng(semilla + 7);
    const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
    const ent = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const tel = () => `11 ${ent(3000, 6999)}-${ent(1000, 9999)}`;
    const habil = (d) => { const w = new Date(`${d}T12:00:00`).getDay(); return w === 0 ? fechas.sumarDias(d, 1) : w === 6 ? fechas.sumarDias(d, 2) : d; };
    const LUGARES = [['Almagro', '', 'CABA', 'C1174'], ['Caballito', '', 'CABA', 'C1405'], ['Villa Crespo', '', 'CABA', 'C1414'], ['Flores', '', 'CABA', 'C1406'], ['Lanús Oeste', 'Lanús', 'Buenos Aires', 'B1824'], ['Ramos Mejía', 'La Matanza', 'Buenos Aires', 'B1704'], ['Avellaneda', 'Avellaneda', 'Buenos Aires', 'B1870'], ['Villa Urquiza', '', 'CABA', 'C1431']];
    const CALLES = ['Av. Rivadavia', 'Billinghurst', 'Gascón', 'Thames', 'Av. San Martín', 'Mitre', 'Belgrano', 'Yatay', 'Av. Díaz Vélez', 'Bogotá'];
    const MEDICOS = [['Dra. Paula Ferrari', 'MN 87.412', 'Clínica médica'], ['Dr. Ramiro Ledesma', 'MN 102.338', 'Clínica médica'], ['Dra. Inés Carballo', 'MP 33.905', 'Medicina familiar'], ['Dr. Tomás Arrieta', 'MN 95.120', 'Traumatología'], ['Dra. Sol Benavídez', 'MN 118.774', 'Pediatría']];
    const CENTROS = ['Centro Médico Plaza (ejemplo)', 'Consultorios del Parque (ejemplo)', 'Policlínica Norte (ejemplo)', 'Guardia del Hospital Central (ejemplo)'];
    const DIAG = ['faringitis aguda', 'gastroenteritis', 'cuadro gripal', 'lumbalgia aguda', 'migraña', 'bronquitis', 'conjuntivitis'];
    db.ausencias = db.ausencias || [];
    db.documentos = db.documentos || [];
    personal.forEach((p, i) => {
      const [localidad, partido, provincia, cp] = pick(LUGARES);
      const casado = /casad|unión/i.test(p.estadoCivil);
      const pareja = p.sexo === 'M' ? pick(['Paula', 'Mariana', 'Verónica', 'Silvina']) : pick(['Martín', 'Diego', 'Pablo', 'Federico']);
      Object.assign(p, {
        celular: tel(), domicilio: `${pick(CALLES)} ${ent(120, 4800)}`, pisoDepto: rnd() < 0.5 ? `${ent(1, 12)}.º ${pick(['A', 'B', 'C', 'D'])}` : '', entreCalles: `${pick(CALLES)} y ${pick(CALLES)}`,
        localidad, partido, provincia, cp, nivelEstudios: p.titulo ? 'Universitario completo' : pick(['Secundario completo', 'Terciario completo', 'Universitario en curso']), talle: pick(['S', 'M', 'L', 'XL']), fotoId: null,
        contactos: [
          { nombre: casado ? `${pareja} ${p.apellido}` : `${pick(['Graciela', 'Norma', 'Susana', 'Mónica'])} ${p.apellido}`, vinculo: casado ? 'Cónyuge' : 'Madre', telefono: tel(), telefonoAlt: '', convive: casado, confianza: true, notas: casado ? '' : 'Llamar al celular; trabaja de mañana.' },
          { nombre: `${pick(['Lucía', 'Ezequiel', 'Romina', 'Facundo', 'Camila'])} ${pick(['Gómez', 'Sosa', 'Ríos', 'Molina'])}`, vinculo: pick(['Hermano/a', 'Amigo/a', 'Vecino/a']), telefono: tel(), telefonoAlt: '', convive: false, confianza: rnd() < 0.4, notas: '' }
        ].slice(0, i % 3 === 2 ? 1 : 2),
        salud: {
          cobertura: p.obraSocial || 'Mi empresa de salud', plan: p.obraSocial ? pick(['Plan base', 'Plan integral']) : 'Plan Integral', afiliado: `${ent(100000, 999999)}/0${ent(0, 3)}`,
          emergencias: 'Emergencias de la cobertura', emergenciasTel: `0800 555 ${ent(1000, 9999)}`,
          grupo: pick(['0+', '0+', 'A+', 'A+', 'B+', '0−', 'AB+']), alergias: pick(['', '', '', 'Penicilina', 'Ibuprofeno', 'Látex']), condiciones: pick(['', '', '', '', 'Asma leve: usa inhalador.', 'Hipertensión controlada.']),
          medicacion: '', medico: '', medicoTel: '', apto: fechas.sumarDias(p.ingreso, -ent(5, 15)),
          vacunas: /enfermer|médic/i.test(p.puesto) ? 'Hepatitis B, doble adultos, antigripal' : 'Doble adultos, antigripal'
        },
        entrevista: {
          fecha: fechas.sumarDias(p.ingreso, -ent(12, 35)), entrevistador: i < 2 ? 'Dirección' : pick(['Laura Méndez', 'Carolina Suárez']),
          fuente: pick(['Aviso de búsqueda', 'Portal de empleo', 'Referido por alguien de la empresa', 'Presentación espontánea']), referido: '',
          notas: pick(['Muy buena predisposición y experiencia en atención al público.', 'Perfil técnico sólido; buenas referencias de su empleo anterior.', 'Comunicación clara. Se le explicó el período de prueba.', 'Disponibilidad inmediata. Buen manejo de sistemas.'])
        }
      });
      if (p.entrevista.fuente === 'Referido por alguien de la empresa') p.entrevista.referido = pick(['Hernán Lucero', 'Rocío Villalba', 'Gustavo Ibarra']);
      // Currículum que trajo a la entrevista
      if (i % 4 !== 3) {
        db.documentos.push({
          id: id('doc'), entidad: 'personal', entidadId: p.id, categoria: 'CV', nombre: `CV ${p.nombre} ${p.apellido}.pdf`, tipo: 'application/pdf', tamano: ent(90000, 420000),
          subidoPor: 'rrhh', subidoEn: `${p.entrevista.fecha}T10:30:00.000Z`, creadoEn: ts,
          demo: {
            tipo: 'cv', nombre: `${p.nombre} ${p.apellido}`, puesto: p.puesto, email: p.email, telefono: p.celular,
            perfil: `${p.puesto} con experiencia en el sector salud. Orientación al afiliado, trabajo en equipo y manejo de sistemas de gestión.`,
            experiencia: [{ puesto: p.puesto, lugar: 'Clínica de ejemplo', periodo: `${Number(p.ingreso.slice(0, 4)) - 4} – ${Number(p.ingreso.slice(0, 4))}` }, { puesto: 'Atención al público', lugar: 'Comercio de ejemplo', periodo: `${Number(p.ingreso.slice(0, 4)) - 7} – ${Number(p.ingreso.slice(0, 4)) - 4}` }],
            estudios: p.titulo || p.nivelEstudios
          }
        });
      }
      // Ausencias del último año (solo personal en relación con la empresa, activo)
      if (/monotributo/i.test(p.modalidad || '') || p.egreso) return;
      const cantidad = ent(1, 4);
      for (let k = 0; k < cantidad; k++) {
        const desde = habil(fechas.sumarDias(hoy, -ent(8, 340)));
        if (desde < p.ingreso) continue;
        const r = rnd();
        const tipo = r < 0.55 ? 'Enfermedad' : r < 0.7 ? 'Consulta o estudio médico' : r < 0.8 ? 'Enfermedad de un familiar' : r < 0.9 ? 'Trámite personal' : 'Sin aviso';
        const conCert = ['Enfermedad', 'Consulta o estudio médico', 'Enfermedad de un familiar'].includes(tipo) && rnd() < 0.88;
        const dias = tipo === 'Enfermedad' ? ent(1, 3) : tipo === 'Enfermedad de un familiar' ? ent(1, 2) : 1;
        agregar(p, { desde, dias, tipo, conCert, justificada: conCert || (tipo === 'Trámite personal' && rnd() < 0.5) });
      }
    });
    // Una persona ausente hoy (el certificado se leyó con IA) y otro certificado para revisar
    const recepcion = personal[3];
    agregar(recepcion, { desde: habil(fechas.sumarDias(hoy, -1)), dias: 3, tipo: 'Enfermedad', conCert: true, justificada: true, diag: 'cuadro gripal' });
    agregar(personal[5], { desde: habil(fechas.sumarDias(hoy, -26)), dias: 2, tipo: 'Enfermedad', conCert: true, justificada: true, revisar: 'No se lee con claridad la matrícula del profesional.' });
    agregar(personal[7], { desde: habil(fechas.sumarDias(hoy, -20)), dias: 3, tipo: 'Enfermedad', conCert: true, justificada: true, diag: 'lumbalgia aguda' });

    /* Sectores, convenio, vacaciones programadas y legales */
    const SECTOR = ['Dirección', 'Administración', 'Administración', 'Recepción', 'Enfermería', 'Comercial', 'Comercial', 'Atención al afiliado', 'Control de prestaciones', 'Comercial'];
    const CONV = (v) => (/108\/75/.test(v) ? 'sanidad-108-75' : /122\/75/.test(v) ? 'sanidad-122-75' : /130\/75/.test(v) ? 'comercio-130-75' : /fuera/i.test(v) ? 'fuera' : 'no-aplica');
    const lunes = (d) => { let x = d; while (new Date(`${x}T12:00:00`).getDay() !== 1) x = fechas.sumarDias(x, 1); return x; };
    const periodoVac = (d) => (Number(d.slice(5, 7)) <= 4 ? String(Number(d.slice(0, 4)) - 1) : d.slice(0, 4));
    personal.forEach((p, i) => {
      p.sector = SECTOR[i] || 'Administración';
      p.convenio = CONV(p.convenio);
      p.categoria = String(p.categoria || '').replace(/^Administrativo de/, 'Administrativo/a de');
    });
    const vacaciones = (p, desdeEn, dias) => {
      const desde = lunes(fechas.sumarDias(hoy, desdeEn));
      const v = { tipo: 'Vacaciones', desde, hasta: fechas.sumarDias(desde, dias - 1), dias, periodo: periodoVac(desde), nota: '', notificacionId: null };
      p.licencias = (p.licencias || []).concat(v).sort((x, y) => x.desde.localeCompare(y.desde));
      return v;
    };
    const vMartin = vacaciones(personal[5], 20, 14);
    vacaciones(personal[4], 30, 21);
    vacaciones(personal[2], 40, 14);
    vacaciones(personal[7], 55, 21);
    vacaciones(personal[1], 70, 21);
    vacaciones(personal[3], 90, 14);
    db.legales = db.legales || [];
    const legal = (o) => { const r = Object.assign({ id: id('leg'), archivoId: null, creadoEn: ts }, o); db.legales.push(r); return r; };
    const notif = legal({ personalId: personal[5].id, clase: 'notificacion', tipo: 'Notificación de vacaciones', plantillaId: 'vacaciones', fecha: fechas.sumarDias(vMartin.desde, -46), valores: { fecha: fechas.sumarDias(vMartin.desde, -46), lugar: 'Ciudad Autónoma de Buenos Aires', periodo: vMartin.periodo, dias: vMartin.dias, desde: vMartin.desde }, motivo: '', dias: vMartin.dias, desde: vMartin.desde, hasta: vMartin.hasta, firma: 'Firmada', notificada: fechas.sumarDias(vMartin.desde, -45) });
    vMartin.notificacionId = notif.id;
    // Gustavo: apercibimiento por una falta sin aviso
    const faltaGustavo = db.ausencias.find((a) => a.personalId === personal[2].id && !a.justificada);
    const fG = faltaGustavo ? faltaGustavo.desde : fechas.sumarDias(hoy, -90);
    legal({ personalId: personal[2].id, clase: 'medida', tipo: 'Apercibimiento', plantillaId: 'apercibimiento', fecha: fechas.sumarDias(fG, 2), valores: { fecha: fechas.sumarDias(fG, 2), lugar: 'Ciudad Autónoma de Buenos Aires', fecha_hechos: fG, hechos: 'Inasistencia sin aviso previo ni justificación posterior, que obligó a reorganizar las tareas del sector' }, motivo: 'Inasistencia sin aviso previo ni justificación posterior', firma: 'Firmada', notificada: fechas.sumarDias(fG, 2) });
    personal[2].novedades.push({ fecha: fechas.sumarDias(fG, 2), tipo: 'Apercibimiento', detalle: 'Apercibimiento: inasistencia sin aviso' });
    // Hernán: llamado de atención (se negó a firmar)
    legal({ personalId: personal[7].id, clase: 'medida', tipo: 'Llamado de atención', plantillaId: 'llamado-atencion', fecha: fechas.sumarDias(hoy, -150), valores: { fecha: fechas.sumarDias(hoy, -150), lugar: 'Ciudad Autónoma de Buenos Aires', hechos: 'Respuestas fuera de los plazos establecidos a reclamos de afiliados durante la última semana' }, motivo: 'Respuestas fuera de plazo a reclamos de afiliados', firma: 'Se negó a firmar', notificada: fechas.sumarDias(hoy, -150) });
    // Martín: intercambio de telegramas y una suspensión
    const fM = fechas.sumarDias(hoy, -64);
    const cd = legal({ personalId: personal[5].id, clase: 'comunicacion', fecha: fM, sentido: 'enviado', medio: 'Carta documento', numero: 'CD 912345678', asunto: 'Intimación', estado: 'Entregado', plazo: fechas.sumarDias(fM, 2), resumen: `Atento a su inasistencia del día ${fechas.sumarDias(fM, -3).split('-').reverse().join('/')} sin aviso, lo intimamos para que en el plazo de 48 horas justifique la misma y se reintegre a sus tareas, bajo apercibimiento de ley.` });
    const tl = legal({ personalId: personal[5].id, clase: 'comunicacion', fecha: fechas.sumarDias(fM, 1), sentido: 'recibido', medio: 'Telegrama laboral (Ley 23.789)', numero: 'TL 55120098', asunto: 'Respuesta o rechazo', estado: 'Recibido', respondeA: cd.id, resumen: 'Rechazo carta documento por improcedente. Mi inasistencia obedeció a un cuadro febril, conforme certificado médico que presentaré en la empresa. Me reintegro a mis tareas en el día de la fecha.' });
    legal({ personalId: personal[5].id, clase: 'comunicacion', fecha: fechas.sumarDias(fM, 3), sentido: 'enviado', medio: 'Nota entregada en mano', asunto: 'Otro', estado: 'Respondido', respondeA: tl.id, resumen: 'Se toma conocimiento del certificado médico presentado y se deja sin efecto la intimación cursada.' });
    cd.estado = 'Respondido';
    legal({ personalId: personal[5].id, clase: 'medida', tipo: 'Suspensión', plantillaId: 'suspension', fecha: fechas.sumarDias(hoy, -130), valores: { fecha: fechas.sumarDias(hoy, -130), lugar: 'Ciudad Autónoma de Buenos Aires', fecha_hechos: fechas.sumarDias(hoy, -133), hechos: 'Se retiró de su puesto dos horas antes del fin del turno sin autorización ni aviso, dejando citas comerciales sin atender', dias: 1, desde: fechas.sumarDias(hoy, -128) }, motivo: 'Retiro anticipado sin autorización', dias: 1, desde: fechas.sumarDias(hoy, -128), hasta: fechas.sumarDias(hoy, -128), firma: 'Firmada', notificada: fechas.sumarDias(hoy, -130) });
    personal[5].novedades.push({ fecha: fechas.sumarDias(hoy, -130), tipo: 'Suspensión', detalle: 'Suspensión de 1 día: retiro anticipado sin autorización' });
    // Sergio: renuncia por telegrama
    const sergio = personal[9];
    if (sergio.egreso) {
      legal({ personalId: sergio.id, clase: 'comunicacion', fecha: fechas.sumarDias(sergio.egreso, -1), sentido: 'recibido', medio: 'Telegrama laboral (Ley 23.789)', numero: 'TL 55098871', asunto: 'Renuncia', estado: 'Recibido', resumen: `Renuncio a mi puesto de trabajo a partir del ${sergio.egreso.split('-').reverse().join('/')}. Solicito liquidación final y certificado de trabajo (art. 80 LCT).` });
      Object.assign(sergio, { preaviso: 'No corresponde', notasEgreso: 'Renuncia por telegrama laboral. Entregó uniforme y credencial.' });
    }

    function agregar(p, { desde, dias, tipo, conCert, justificada, diag, revisar }) {
      const hasta = fechas.sumarDias(desde, dias - 1);
      const [medico, matricula, especialidad] = tipo === 'Enfermedad de un familiar' ? MEDICOS[4] : tipo === 'Consulta o estudio médico' ? pick([MEDICOS[2], MEDICOS[3]]) : pick(MEDICOS.slice(0, 3));
      const institucion = pick(CENTROS);
      const diagnostico = tipo === 'Enfermedad' ? diag || pick(DIAG) : tipo === 'Enfermedad de un familiar' ? 'cuadro febril de su hijo/a' : '';
      const aus = { id: id('aus'), personalId: p.id, desde, hasta, dias, tipo, justificada: !!justificada, certificadoId: null, origen: conCert ? 'ia' : 'manual', revisar: !!revisar, observaciones: revisar || '', creadoEn: ts };
      if (conCert) {
        const doc = {
          id: id('doc'), entidad: 'ausencia', entidadId: p.id, categoria: 'Certificado médico', nombre: `certificado-${desde}.jpg`, tipo: 'image/jpeg', tamano: ent(380000, 2400000),
          subidoPor: 'rrhh', subidoEn: `${hasta}T11:15:00.000Z`, creadoEn: ts,
          demo: {
            tipo: 'certificado', paciente: `${p.nombre} ${p.apellido}`, dni: p.dni ? Number(p.dni).toLocaleString('es-AR') : '', medico, matricula, especialidad, institucion, desde, dias, fecha: desde,
            diagnostico, texto: tipo === 'Consulta o estudio médico' ? `Se deja constancia de que ${p.nombre} ${p.apellido}, DNI ${p.dni ? Number(p.dni).toLocaleString('es-AR') : '—'}, concurrió a consulta y estudios médicos el día de la fecha.` : tipo === 'Enfermedad de un familiar' ? `Certifico que ${p.nombre} ${p.apellido} debe acompañar a su hijo/a, que presenta ${diagnostico}, durante ${dias} ${dias === 1 ? 'día' : 'días'} a partir de la fecha.` : ''
          }
        };
        db.documentos.push(doc);
        Object.assign(aus, { certificadoId: doc.id, medico, matricula, institucion, fechaCertificado: desde, diagnostico });
      }
      db.ausencias.push(aus);
    }
  }

  /* ---------- Módulo prestacional: prestadores, convenios, valores, auditorías y liquidaciones ----------
     Usa su propio generador de números para no alterar el resto de la demostración. */
  function prestacionalDemo(db, { hoy, semilla, id, ts, P, actual }) {
    const rnd = rng(semilla + 11);
    const ent = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
    const primero = (mesesAtras) => `${fechas.sumarMeses(actual, -mesesAtras)}-01`;
    const AMB = [['42.01.01', 'Consulta médica en consultorio', 18000], ['42.01.02', 'Consulta en guardia', 24000], ['17.01.01', 'Electrocardiograma', 12000], ['18.01.01', 'Ergometría', 45000], ['34.02.01', 'Ecografía abdominal', 38000], ['34.02.05', 'Ecografía ginecológica', 34000], ['32.01.01', 'Radiografía de tórax (frente y perfil)', 16000], ['34.03.01', 'Tomografía computada de cerebro', 120000, true], ['34.04.01', 'Resonancia magnética de rodilla', 210000, true], ['25.01.01', 'Kinesiología (sesión)', 9000]];
    const LAB = [['66.01.01', 'Hemograma completo', 6500], ['66.01.02', 'Glucemia', 3200], ['66.01.03', 'Perfil lipídico', 9800], ['66.01.04', 'Uremia', 3100], ['66.01.05', 'Creatininemia', 3300], ['66.01.10', 'TSH', 8900], ['66.01.11', 'T4 libre', 9100], ['66.01.20', 'Urocultivo', 7500], ['66.01.21', 'Orina completa', 4200], ['66.01.30', 'Hemoglobina glicosilada', 11200], ['66.01.40', 'PCR ultrasensible', 9600], ['66.01.50', 'Vitamina D', 22000, true]];
    const IMG = [['32.01.01', 'Radiografía de tórax (frente y perfil)', 16000], ['32.01.05', 'Radiografía de columna lumbar', 21000], ['34.02.01', 'Ecografía abdominal', 38000], ['34.02.05', 'Ecografía ginecológica', 34000], ['34.02.10', 'Ecografía Doppler de miembros', 62000], ['34.03.01', 'Tomografía computada de cerebro', 120000, true], ['34.03.05', 'Tomografía de abdomen y pelvis', 185000, true], ['34.04.01', 'Resonancia magnética de rodilla', 210000, true], ['34.04.05', 'Resonancia magnética de columna', 240000, true], ['36.01.01', 'Mamografía bilateral', 41000]];
    const INT = [['M001', 'Día de internación clínica', 420000], ['M002', 'Día de terapia intensiva', 1100000], ['M003', 'Día de unidad coronaria', 950000], ['M010', 'Módulo parto normal', 1400000], ['M011', 'Módulo cesárea', 1900000], ['M020', 'Módulo apendicectomía', 2300000], ['M021', 'Módulo colecistectomía laparoscópica', 3100000]];
    const ODO = [['01.01', 'Consulta odontológica y fichado', 15000], ['02.01', 'Obturación simple', 22000], ['03.01', 'Tratamiento de conducto (unirradicular)', 68000], ['05.01', 'Limpieza y profilaxis', 18000], ['09.01', 'Radiografía periapical', 6000]];
    const MED = [['42.01.01', 'Consulta médica en consultorio', 18000], ['42.01.05', 'Consulta a domicilio', 32000], ['17.01.01', 'Electrocardiograma', 12000]];

    db.prestadores = []; db.habilitaciones = []; db.contratosPrest = []; db.listasValores = []; db.legalesPrest = []; db.auditorias = []; db.liquidaciones = [];
    const pre = (o) => { const p = Object.assign({ id: id('pre'), estado: 'Activo', condicionIva: 'Exento', provincia: 'CABA', planes: ['Integral', 'Plus'], contacto: {}, notas: '', creadoEn: ts }, o); db.prestadores.push(p); return p; };
    const sanatorio = pre({ codigo: 'PR-0001', tipo: 'Sanatorio', razonSocial: 'Sanatorio del Parque S.A. (demo)', nombreFantasia: 'Sanatorio del Parque (demo)', cuit: '30712345671', condicionIva: 'Responsable Inscripto', complejidad: 'Alta', camas: 180, zona: 'CABA', domicilio: 'Av. Rivadavia 5800', localidad: 'Caballito', cp: 'C1406', contacto: { telefono: '011 4555-0100', email: 'convenios@sanatorio-demo.com.ar', emailFacturacion: 'facturacion@sanatorio-demo.com.ar', responsable: 'Lic. Marta Giménez' }, proveedorId: P.sanatorio.id, planes: ['Esencial', 'Integral', 'Plus', 'Corporativo'] });
    const clinica = pre({ codigo: 'PR-0002', tipo: 'Clínica', razonSocial: 'Clínica San Martín S.R.L. (demo)', nombreFantasia: 'Clínica San Martín (demo)', cuit: '30709876542', complejidad: 'Media', camas: 60, zona: 'AMBA Oeste', domicilio: 'Av. San Martín 2140', localidad: 'Ramos Mejía', partido: 'La Matanza', provincia: 'Buenos Aires', cp: 'B1704', contacto: { telefono: '011 4654-2200', email: 'prestaciones@clinica-demo.com.ar' }, proveedorId: P.clinica.id });
    const hospital = pre({ codigo: 'PR-0003', tipo: 'Hospital', razonSocial: 'Hospital Privado del Oeste (demo)', cuit: '30700011122', complejidad: 'Alta', camas: 240, zona: 'AMBA Oeste', domicilio: 'Av. Gaona 3500', localidad: 'Haedo', partido: 'Morón', provincia: 'Buenos Aires', estado: 'En alta' });
    const laboratorio = pre({ codigo: 'PR-0004', tipo: 'Clínica', razonSocial: 'Laboratorio Diagnóstico Sur S.A. (demo)', nombreFantasia: 'Laboratorio Diagnóstico Sur (demo)', cuit: '30715551113', domicilio: 'Av. Mitre 1500', localidad: 'Avellaneda', partido: 'Avellaneda', provincia: 'Buenos Aires', proveedorId: P.laboratorio.id, contacto: { telefono: '011 4201-3300', email: 'convenios@labsur-demo.com.ar' } });
    const imagenes = pre({ codigo: 'PR-0005', tipo: 'Clínica', razonSocial: 'Centro de Imágenes Norte S.A. (demo)', nombreFantasia: 'Centro de Imágenes Norte (demo)', cuit: '30716662224', domicilio: 'Av. Cabildo 2200', localidad: 'Belgrano', cp: 'C1428', proveedorId: P.imagenes.id });
    const farmacia = pre({ codigo: 'PR-0006', tipo: 'Red de Farmacia', razonSocial: 'Red de Farmacias Integral (demo)', cuit: '30717773335', condicionIva: 'Responsable Inscripto', zona: 'AMBA', domicilio: 'Av. Corrientes 3800', localidad: 'Almagro', proveedorId: P.farmacia.id, notas: 'Red de 48 farmacias adheridas. Dispensa con validación en línea.' });
    const odonto = pre({ codigo: 'PR-0007', tipo: 'Red de Odontología', razonSocial: 'Red Odontológica Sonrisa S.R.L. (demo)', nombreFantasia: 'Red Odontológica Sonrisa (demo)', cuit: '30718884446', zona: 'CABA y AMBA', domicilio: 'Av. Santa Fe 2900', localidad: 'Palermo' });
    const medico = pre({ codigo: 'PR-0008', tipo: 'Médico Particular', especialidad: 'Clínica médica', matricula: 'MN 77.310', razonSocial: 'Dr. Ricardo Paz', cuit: '20251112227', condicionIva: 'Monotributo', domicilio: 'Thames 1450', localidad: 'Palermo', proveedorId: P.medico.id, planes: ['Integral', 'Plus'] });
    pre({ codigo: 'PR-0009', tipo: 'Médico Particular', especialidad: 'Pediatría', matricula: 'MN 102.441', razonSocial: 'Dra. Florencia Ocampo', cuit: '27281113338', condicionIva: 'Monotributo', domicilio: 'Gascón 980', localidad: 'Almagro', estado: 'Activo' });

    // Habilitaciones
    const hab = (p, tipo, numero, organismo, otorgada, vence, extra = {}) => db.habilitaciones.push(Object.assign({ id: id('hab'), prestadorId: p.id, tipo, numero, organismo, expediente: '', fechaOtorgamiento: otorgada, vencimiento: vence, domicilio: p.domicilio, localidad: p.localidad, provincia: p.provincia, alcance: '', documentoId: null, origen: 'manual', revisar: false, observaciones: '', creadoEn: ts }, extra));
    hab(sanatorio, 'Habilitación sanitaria (Ministerio de Salud)', 'DI-2022-1180', 'Ministerio de Salud de la Ciudad', '2022-03-14', '2027-03-14', { alcance: 'Internación general, terapia intensiva de adultos, unidad coronaria, quirófanos (6), guardia 24 h.', origen: 'ia' });
    hab(sanatorio, 'Inscripción en la Superintendencia de Servicios de Salud', 'RNP 1-2345-6', 'Superintendencia de Servicios de Salud', '2021-08-01', '');
    hab(sanatorio, 'Seguro de mala praxis', 'Póliza 778.120', 'Aseguradora de ejemplo', fechas.sumarDias(hoy, -330), fechas.sumarDias(hoy, 35));
    hab(clinica, 'Habilitación sanitaria (Ministerio de Salud)', 'HS-4471/2021', 'Ministerio de Salud de la Provincia de Buenos Aires', '2021-06-10', fechas.sumarDias(hoy, 22), { alcance: 'Internación clínica y quirúrgica (60 camas), consultorios externos.' });
    hab(clinica, 'Habilitación municipal', 'HM-88123', 'Municipio de La Matanza', '2020-02-01', '2028-02-01');
    hab(hospital, 'Habilitación sanitaria (Ministerio de Salud)', 'HS-1002/2019', 'Ministerio de Salud de la Provincia de Buenos Aires', '2019-04-01', '2029-04-01');
    hab(laboratorio, 'Habilitación de servicio o unidad', 'LAB-3312', 'Ministerio de Salud de la Provincia de Buenos Aires', '2023-01-15', '2028-01-15', { alcance: 'Laboratorio de análisis clínicos de alta complejidad.' });
    hab(imagenes, 'Habilitación de servicio o unidad', 'DIM-2290', 'Autoridad Regulatoria Nuclear / Ministerio de Salud', '2022-09-01', '2027-09-01', { alcance: 'Tomografía, resonancia, radiología, ecografía y mamografía.' });
    hab(farmacia, 'Habilitación de farmacia', 'FAR-55012', 'Ministerio de Salud de la Ciudad', '2018-05-20', fechas.sumarDias(hoy, -12), { observaciones: 'Vencida: pedir la renovación.' });
    hab(odonto, 'Habilitación municipal', 'HM-30455', 'Gobierno de la Ciudad', '2024-02-01', '2029-02-01');
    hab(medico, 'Matrícula profesional', 'MN 77.310', 'Ministerio de Salud de la Nación', '2008-03-01', '2027-12-31');
    hab(medico, 'Seguro de mala praxis', 'Póliza 10-445', 'Aseguradora de ejemplo', fechas.sumarDias(hoy, -200), fechas.sumarDias(hoy, 165));

    // Contratos
    const ctr = (p, o) => db.contratosPrest.push(Object.assign({ id: id('ctr'), prestadorId: p.id, numero: '', estado: 'Vigente', modalidad: 'Por prestación (nomenclador)', objeto: '', vigenciaDesde: '2025-01-01', vigenciaHasta: '2027-12-31', renovacionAutomatica: true, preavisoDias: 60, plazoPagoDias: 30, plazoPresentacionDias: 10, topeMensual: 0, actualizacion: 'Ajuste trimestral según acuerdo de partes, con referencia al índice de precios al consumidor (INDEC).', observaciones: '', documentoId: null, origen: 'manual', revisar: false, adendas: [], creadoEn: ts }, o));
    ctr(sanatorio, { numero: 'C-2025/014', modalidad: 'Mixta', objeto: 'Internación por módulos y prestaciones ambulatorias por nomenclador.', plazoPagoDias: 45, plazoPresentacionDias: 15, adendas: [{ fecha: fechas.sumarDias(hoy, -180), detalle: 'Incorporación de la unidad coronaria', documentoId: null }] });
    ctr(clinica, { numero: 'C-2024/031', modalidad: 'Mixta', vigenciaDesde: '2024-03-01', vigenciaHasta: fechas.sumarDias(hoy, 50), renovacionAutomatica: false, preavisoDias: 30 });
    ctr(hospital, { numero: 'C-2026/007', estado: 'En negociación', vigenciaDesde: fechas.sumarDias(hoy, 30), vigenciaHasta: '', objeto: 'Alta complejidad y trasplantes.' });
    ctr(laboratorio, { numero: 'C-2025/002', objeto: 'Análisis clínicos ambulatorios.', plazoPagoDias: 30 });
    ctr(imagenes, { numero: 'C-2025/003', objeto: 'Diagnóstico por imágenes ambulatorio.', plazoPagoDias: 30 });
    ctr(farmacia, { numero: 'C-2023/020', modalidad: 'Por prestación (nomenclador)', objeto: 'Dispensa de medicamentos con descuento según plan.', plazoPagoDias: 20 });
    ctr(odonto, { numero: 'C-2026/011', modalidad: 'Por cápita', objeto: 'Odontología general por cápita.', vigenciaDesde: '2026-01-01' });
    ctr(medico, { numero: 'C-2025/040', objeto: 'Consultas en consultorio y a domicilio.', plazoPagoDias: 15 });

    // Listas de valores: tres versiones (hace 12, 6 y 2 meses) y una pendiente en el sanatorio
    const factor = (base, pct) => Math.round(base * (1 + pct / 100) / 10) * 10;
    const versiones = (p, grupo, items, aumentos, pendiente) => {
      let valores = items.map(([c, d, v, aut]) => ({ codigo: c, descripcion: d, valor: Math.round(v / aumentos.reduce((f, a) => f * (1 + a / 100), 1) / 10) * 10, ambito: grupo.includes('nternac') ? 'Internación' : 'Ambulatorio', tipo: grupo.includes('nternac') ? (c === 'M001' || c === 'M002' || c === 'M003' ? 'Día de internación' : 'Módulo') : 'Práctica', requiereAutorizacion: !!aut }));
      const desdes = [primero(12), primero(6), primero(2)];
      let anterior = null;
      desdes.forEach((desde, k) => {
        if (k > 0) valores = valores.map((it) => Object.assign({}, it, { valor: factor(it.valor, aumentos[k - 1] + (rnd() - 0.5) * 4) }));
        const l = { id: id('lst'), prestadorId: p.id, grupo, version: k + 1, estado: 'aprobada', vigenciaDesde: desde, vigenciaHasta: desdes[k + 1] ? fechas.sumarDias(desdes[k + 1], -1) : null, items: valores.map((x) => Object.assign({}, x)), documentoId: null, origen: k === 2 ? 'planilla' : 'manual', conIA: k === 2, confianza: 'alta', observaciones: '', aprobadaPor: 'prestaciones', aprobadaEn: `${desde}T12:00:00.000Z`, creadoEn: ts };
        l.comparativo = anterior ? Object.assign({ contraId: anterior.id }, prest.comparar(anterior, l).resumen) : null;
        db.listasValores.push(l);
        anterior = l;
      });
      if (pendiente) {
        const items2 = anterior.items.map((it) => Object.assign({}, it, { valor: factor(it.valor, pendiente + (rnd() - 0.5) * 6) }));
        items2.push({ codigo: items === INT ? 'M030' : '34.05.01', descripcion: items === INT ? 'Módulo internación domiciliaria (día)' : 'PET-TC', valor: items === INT ? 180000 : 650000, ambito: items === INT ? 'Internación' : 'Ambulatorio', tipo: 'Módulo', requiereAutorizacion: true });
        const l = { id: id('lst'), prestadorId: p.id, grupo, version: 4, estado: 'pendiente', vigenciaDesde: primero(-1), vigenciaHasta: null, items: items2, documentoId: null, origen: 'planilla', conIA: true, confianza: 'alta', observaciones: 'Planilla enviada por el prestador con el aumento del próximo mes.', creadoEn: ts };
        l.comparativo = Object.assign({ contraId: anterior.id }, prest.comparar(anterior, l).resumen);
        db.listasValores.push(l);
      }
    };
    versiones(sanatorio, 'Valores ambulatorios', AMB, [12, 9.5]);
    versiones(sanatorio, 'Módulos de internación', INT, [11, 9], 8.5);
    versiones(clinica, 'Valores generales', AMB.slice(0, 8), [13, 10]);
    versiones(laboratorio, 'Valores generales', LAB, [12, 9.5]);
    versiones(imagenes, 'Valores generales', IMG, [11.5, 9]);
    versiones(odonto, 'Valores generales', ODO, [10, 8]);
    versiones(medico, 'Honorarios', MED, [12, 10]);

    // Legales con el sanatorio
    const fl = fechas.sumarDias(hoy, -40);
    const cd = { id: id('lgp'), prestadorId: sanatorio.id, fecha: fl, sentido: 'recibido', medio: 'Carta documento', numero: 'CD 845512330', asunto: 'Aumento de valores', estado: 'Respondido', plazo: fechas.sumarDias(fl, 10), resumen: 'Notifica que a partir del mes próximo actualizará los módulos de internación un 8,5 % conforme la cláusula de actualización del contrato, y adjunta la planilla de valores.', archivoId: null, creadoEn: ts };
    db.legalesPrest.push(cd, { id: id('lgp'), prestadorId: sanatorio.id, fecha: fechas.sumarDias(fl, 6), sentido: 'enviado', medio: 'Nota formal', numero: '', asunto: 'Aumento de valores', estado: 'Entregado', respondeA: cd.id, resumen: 'Se toma conocimiento. La nueva lista queda sujeta a revisión y aprobación de Prestaciones; se propone reunión para revisar los módulos de terapia intensiva.', archivoId: null, creadoEn: ts });
    db.legalesPrest.push({ id: id('lgp'), prestadorId: clinica.id, fecha: fechas.sumarDias(hoy, -15), sentido: 'enviado', medio: 'Carta documento', numero: 'CD 845519901', asunto: 'Renovación', estado: 'Entregado', plazo: fechas.sumarDias(hoy, 15), resumen: 'Se comunica la intención de renovar el contrato que vence próximamente y se solicita la habilitación sanitaria actualizada.', archivoId: null, creadoEn: ts });

    // Liquidaciones aprobadas (laboratorio e imágenes, dos meses), enlazadas con su factura en gastos
    const liquidar = (p, proveedor, items, periodo, n) => {
      const g = db.gastos.find((x) => x.proveedorId === proveedor.id && x.periodo === periodo && !x.liquidacionId);
      const lineas = [];
      for (let k = 0; k < n; k++) {
        const [cod, desc] = pick(items);
        const v = prest.valorVigente(db, p.id, cod, `${periodo}-15`);
        const cant = 1;
        let imp = v ? v.valor * cant : 5000;
        if (rnd() < 0.08) imp = Math.round(imp * 1.12);
        const af = db.afiliados[ent(0, Math.min(400, db.afiliados.length - 1))];
        lineas.push({ fecha: `${periodo}-${String(ent(1, 27)).padStart(2, '0')}`, afiliado: af ? `${af.numero} · ${af.apellido}, ${af.nombre}` : 'AF-000', codigo: cod, descripcion: desc, cantidad: cant, importe: imp, autorizacion: v && v.item.requiereAutorizacion ? (rnd() < 0.9 ? `AUT-${ent(10000, 99999)}` : '') : '' });
      }
      lineas.push(Object.assign({}, lineas[0])); // un duplicado
      lineas.push({ fecha: `${periodo}-20`, afiliado: lineas[1].afiliado, codigo: '99.99.99', descripcion: 'Práctica no convenida', cantidad: 1, importe: 15000, autorizacion: '' });
      const q = { id: id('liq'), prestadorId: p.id, periodo, tipo: 'Ambulatorio', estado: 'Borrador', factura: { tipo: 'Factura B', puntoVenta: '0004', numero: String(ent(10000, 99999)).padStart(8, '0'), fecha: fechas.sumarDias(`${fechas.sumarMeses(periodo, 1)}-01`, 4), importe: 0 }, lineas, documentoId: null, observaciones: '', creadoEn: ts };
      db.liquidaciones.push(q);
      const v = prest.valorizar(db, q);
      q.factura.importe = v.totales.facturado;
      q.estado = 'Aprobada';
      q.aprobadaPor = 'prestaciones';
      q.aprobadaEn = `${q.factura.fecha}T15:00:00.000Z`;
      q.valorizacion = { totales: v.totales, ajustes: v.ajustes, lineas: v.lineas.map((l) => ({ indice: l.indice, valorUnitario: l.valorUnitario, importeConvenio: l.importeConvenio, debito: l.debito, motivo: l.motivo, listaNombre: l.listaNombre })), forzada: false };
      if (g) {
        Object.assign(g, { neto: v.totales.aLiquidar, iva: 0, total: v.totales.aLiquidar, percepciones: 0, origen: 'liquidacion', liquidacionId: q.id, tipoComprobante: 'Factura B', puntoVenta: q.factura.puntoVenta, numero: q.factura.numero, detalle: `Liquidación ambulatorio ${periodo} · débitos ${v.totales.pctDebito} %` });
        db.movimientos.filter((m) => m.gastoId === g.id).forEach((m) => { m.importe = g.total; });
        q.gastoId = g.id;
      }
    };
    [2, 1].forEach((m) => { const per = fechas.sumarMeses(actual, -m); liquidar(laboratorio, P.laboratorio, LAB, per, 60); liquidar(imagenes, P.imagenes, IMG, per, 30); });

    // Internación del sanatorio del mes pasado, en revisión: falta una auditoría compartida
    const per = fechas.sumarMeses(actual, -1);
    const afs = db.afiliados.filter((a) => a.estado === 'activo').slice(30, 34);
    const nombreAf = (a) => `${a.numero} · ${a.apellido}, ${a.nombre}`;
    const internaciones = [[afs[0], [['M001', 4], ['M002', 2]]], [afs[1], [['M011', 1], ['M001', 2]]], [afs[2], [['M021', 1], ['M001', 1]]], [afs[3], [['M003', 3], ['M001', 3]]]];
    const lineasInt = [];
    internaciones.forEach(([af, prs], k) => prs.forEach(([cod, cant]) => {
      const v = prest.valorVigente(db, sanatorio.id, cod, `${per}-10`);
      lineasInt.push({ fecha: `${per}-${String(5 + k * 5).padStart(2, '0')}`, afiliado: nombreAf(af), codigo: cod, descripcion: v ? v.item.descripcion : '', cantidad: cant, importe: v ? v.valor * cant * (k === 3 && cod === 'M003' ? 1.06 : 1) : 0, autorizacion: `AUT-${ent(10000, 99999)}` });
    }));
    const aud = (o) => db.auditorias.push(Object.assign({ id: id('aud'), prestadorId: sanatorio.id, periodo: per, ambito: 'Internación', auditor: 'Dr. Andrés Bianchi', auditorPrestador: 'Dra. Paula Arias', resultado: 'Conforme', hallazgos: '', observaciones: '', debitos: [], actaId: null, liquidacionId: null, creadoEn: ts }, o));
    aud({ tipo: 'Compartida', fecha: `${per}-12`, afiliado: nombreAf(afs[0]), internacion: { ingreso: `${per}-05`, egreso: `${per}-11`, diagnostico: 'Neumonía de la comunidad', diasFacturados: 6, diasReconocidos: 5 }, resultado: 'Con observaciones', hallazgos: 'Un día de terapia intensiva sin criterio de internación en UTI según la historia clínica: se reconoce como internación clínica.', debitos: [{ codigo: 'M002', concepto: '1 día de UTI reconocido como clínica', importe: 680000, motivo: 'Días de internación no justificados' }] });
    aud({ tipo: 'Compartida', fecha: `${per}-14`, afiliado: nombreAf(afs[1]), internacion: { ingreso: `${per}-10`, egreso: `${per}-12`, diagnostico: 'Cesárea programada', diasFacturados: 2, diasReconocidos: 2 } });
    aud({ tipo: 'Compartida', fecha: `${per}-18`, afiliado: nombreAf(afs[2]), internacion: { ingreso: `${per}-15`, egreso: `${per}-16`, diagnostico: 'Colecistitis litiásica', diasFacturados: 1, diasReconocidos: 1 } });
    aud({ tipo: 'Terreno', fecha: `${per}-22`, afiliado: nombreAf(afs[3]), auditorPrestador: '', internacion: { ingreso: `${per}-20`, egreso: '', diagnostico: 'Síndrome coronario agudo', diasFacturados: 3, diasReconocidos: 3 }, hallazgos: 'Visita en unidad coronaria: evolución favorable, se prevé pase a sala general en 48 h.' });
    aud({ tipo: 'Terreno', prestadorId: clinica.id, fecha: fechas.sumarDias(hoy, -6), periodo: actual, ambito: 'Ambulatorio', afiliado: '', auditorPrestador: '', internacion: null, resultado: 'Con observaciones', hallazgos: 'Control de consultorios externos: falta la señalización de accesibilidad y se constató demora en la entrega de turnos de ecografía.' });
    db.liquidaciones.push({ id: id('liq'), prestadorId: sanatorio.id, periodo: per, tipo: 'Internación', estado: 'En revisión', factura: { tipo: 'Factura A', puntoVenta: '0007', numero: String(ent(10000, 99999)).padStart(8, '0'), fecha: fechas.sumarDias(`${actual}-01`, 3), importe: Math.round(lineasInt.reduce((s, l) => s + l.importe, 0)) }, lineas: lineasInt, documentoId: null, observaciones: '', creadoEn: ts });
  }

  /* ---------- Prestacional en cinco sectores: red por zona y empresa, consumo por práctica e internaciones ----------
     Corre al final de generar() con su propio azar, así el resto de los datos de ejemplo queda igual.
     · Prestadores en CABA, Zona Sur, Zona Oeste, Zona Norte e Interior (4 a 7 comparables por práctica en cada zona
       del AMBA), cada uno con las empresas que atiende, su habilitación, un contrato por empresa y dos versiones de
       valores aprobadas.
     · Consumo mensual de 12 meses y el mes en curso (al día de hoy) por prestador y práctica, repartido por empresa.
     · Internaciones y cirugías en curso, programadas, derivadas por Autorizaciones, egresadas y una cancelada.
     · Dos pedidos de internación o cirugía abiertos en Autorizaciones, para probar «Derivar a Internaciones y Cirugías».
     · Una factura en borrador de un laboratorio de Zona Sur con prácticas de personas activas, dadas de baja antes de
       la práctica, sin alta todavía y sin identificar, para probar la cobertura a la fecha de la práctica. */
  function redZonasDemo(db, { hoy, semilla, id, ts, actual }) {
    const rnd = rng(semilla + 97);
    const ent = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const entre = (a, b) => a + rnd() * (b - a);
    const primero = (m) => `${fechas.sumarMeses(actual, -m)}-01`;
    ['prestadores', 'habilitaciones', 'contratosPrest', 'listasValores', 'consumosPrest', 'internaciones', 'autorizaciones', 'liquidaciones'].forEach((c) => { if (!Array.isArray(db[c])) db[c] = []; });
    const instante = (fecha, hh, mm = 0) => new Date(`${fecha}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00-03:00`).toISOString();
    const EMPRESAS = ['care', 'celius', 'myc'];
    const NOMBRE_EMPRESA = { care: 'Care Salud', celius: 'Celius', myc: 'MyC' };

    // Códigos de cada práctica con su valor de referencia en CABA (cada prestador aplica su factor)
    const CODIGOS = {
      rx: [['32.01.01', 'Radiografía de tórax (frente y perfil)', 16000], ['32.01.05', 'Radiografía de columna lumbar', 21000]],
      eco: [['34.02.01', 'Ecografía abdominal', 38000], ['34.02.05', 'Ecografía ginecológica', 34000], ['34.02.10', 'Ecografía Doppler de miembros', 62000]],
      mamo: [['36.01.01', 'Mamografía bilateral', 41000]],
      rmn: [['34.03.01', 'Tomografía computada de cerebro', 120000, true], ['34.03.05', 'Tomografía de abdomen y pelvis', 185000, true], ['34.04.01', 'Resonancia magnética de rodilla', 210000, true], ['34.04.05', 'Resonancia magnética de columna', 240000, true]],
      lab: [['66.01.01', 'Hemograma completo', 6500], ['66.01.02', 'Glucemia', 3200], ['66.01.03', 'Perfil lipídico', 9800], ['66.01.04', 'Uremia', 3100], ['66.01.05', 'Creatininemia', 3300], ['66.01.10', 'TSH', 8900], ['66.01.11', 'T4 libre', 9100], ['66.01.20', 'Urocultivo', 7500], ['66.01.21', 'Orina completa', 4200], ['66.01.30', 'Hemoglobina glicosilada', 11200], ['66.01.40', 'PCR ultrasensible', 9600], ['66.01.50', 'Vitamina D', 22000, true]],
      consulta: [['42.01.01', 'Consulta médica en consultorio', 18000], ['42.01.02', 'Consulta en guardia', 24000]],
      ecg: [['17.01.01', 'Electrocardiograma', 12000], ['18.01.01', 'Ergometría', 45000]],
      kine: [['25.01.01', 'Kinesiología (sesión)', 9000]]
    };
    const PLANTILLAS = {
      img1: { tipo: 'Clínica', practicas: ['rx', 'eco', 'mamo', 'rmn'], nombres: ['Diagnóstico por Imágenes', 'Centro de Imágenes'] },
      img2: { tipo: 'Clínica', practicas: ['rx', 'eco', 'mamo', 'rmn'], nombres: ['Instituto de Diagnóstico', 'Imágenes Médicas'] },
      img3: { tipo: 'Clínica', practicas: ['rx', 'eco', 'mamo'], nombres: ['Centro Radiológico', 'Rayos y Ecografía'] },
      img4: { tipo: 'Clínica', practicas: ['rx', 'eco', 'rmn'], nombres: ['Resonancia y Tomografía', 'Centro de Alta Complejidad en Imágenes'] },
      img5: { tipo: 'Clínica', practicas: ['rx', 'eco'], nombres: ['Radiología'] },
      san: { tipo: 'Sanatorio', practicas: ['consulta', 'ecg', 'rx', 'eco', 'lab', 'kine'], nombres: ['Sanatorio'], camas: true },
      cli: { tipo: 'Clínica', practicas: ['consulta', 'ecg', 'lab', 'kine'], nombres: ['Clínica', 'Policlínico'], camas: true },
      cm1: { tipo: 'Clínica', practicas: ['consulta', 'ecg', 'kine'], nombres: ['Centro Médico'] },
      cm2: { tipo: 'Clínica', practicas: ['consulta', 'ecg', 'mamo', 'rmn'], nombres: ['Instituto Médico', 'Consultorios Médicos'] },
      lab1: { tipo: 'Clínica', practicas: ['lab'], nombres: ['Laboratorio'] },
      lab2: { tipo: 'Clínica', practicas: ['lab'], nombres: ['Análisis Clínicos'] },
      lab3: { tipo: 'Clínica', practicas: ['lab'], nombres: ['Bioquímica'] },
      lab4: { tipo: 'Clínica', practicas: ['lab'], nombres: ['Laboratorio Central'] },
      kin: { tipo: 'Clínica', practicas: ['kine'], nombres: ['Kinesiología y Rehabilitación', 'Centro de Rehabilitación'] }
    };
    // [plantilla, localidad, partido, provincia]
    const RED = {
      CABA: { factor: 1.08, cp: 'C1', lugares: [['img1', 'Flores', '', 'CABA'], ['img2', 'Villa Urquiza', '', 'CABA'], ['img3', 'Recoleta', '', 'CABA'], ['cli', 'Balvanera', '', 'CABA'], ['cm1', 'Barracas', '', 'CABA'], ['cm2', 'Villa Devoto', '', 'CABA'], ['lab1', 'Colegiales', '', 'CABA'], ['lab2', 'Núñez', '', 'CABA'], ['lab3', 'Boedo', '', 'CABA'], ['kin', 'San Telmo', '', 'CABA']] },
      'Zona Sur': { factor: 0.95, cp: 'B18', lugares: [['img1', 'Lomas de Zamora', 'Lomas de Zamora', 'Buenos Aires'], ['img2', 'Lanús', 'Lanús', 'Buenos Aires'], ['img3', 'Quilmes', 'Quilmes', 'Buenos Aires'], ['img4', 'Banfield', 'Lomas de Zamora', 'Buenos Aires'], ['img5', 'Adrogué', 'Almirante Brown', 'Buenos Aires'], ['san', 'Temperley', 'Lomas de Zamora', 'Buenos Aires'], ['cli', 'Avellaneda', 'Avellaneda', 'Buenos Aires'], ['cm1', 'Monte Grande', 'Esteban Echeverría', 'Buenos Aires'], ['cm2', 'Berazategui', 'Berazategui', 'Buenos Aires'], ['lab1', 'Bernal', 'Quilmes', 'Buenos Aires'], ['lab2', 'Wilde', 'Avellaneda', 'Buenos Aires'], ['lab3', 'Florencio Varela', 'Florencio Varela', 'Buenos Aires'], ['lab4', 'Burzaco', 'Almirante Brown', 'Buenos Aires'], ['kin', 'Remedios de Escalada', 'Lanús', 'Buenos Aires']] },
      'Zona Oeste': { factor: 0.97, cp: 'B17', lugares: [['img1', 'Morón', 'Morón', 'Buenos Aires'], ['img2', 'Castelar', 'Morón', 'Buenos Aires'], ['img3', 'Ituzaingó', 'Ituzaingó', 'Buenos Aires'], ['img4', 'San Justo', 'La Matanza', 'Buenos Aires'], ['san', 'Haedo', 'Morón', 'Buenos Aires'], ['cli', 'Merlo', 'Merlo', 'Buenos Aires'], ['cm1', 'Moreno', 'Moreno', 'Buenos Aires'], ['cm2', 'Hurlingham', 'Hurlingham', 'Buenos Aires'], ['lab1', 'Caseros', 'Tres de Febrero', 'Buenos Aires'], ['lab2', 'Ciudadela', 'Tres de Febrero', 'Buenos Aires'], ['lab3', 'Padua', 'Merlo', 'Buenos Aires'], ['kin', 'Ramos Mejía', 'La Matanza', 'Buenos Aires']] },
      'Zona Norte': { factor: 1.05, cp: 'B16', lugares: [['img1', 'San Isidro', 'San Isidro', 'Buenos Aires'], ['img2', 'Martínez', 'San Isidro', 'Buenos Aires'], ['img3', 'Olivos', 'Vicente López', 'Buenos Aires'], ['img4', 'Pilar', 'Pilar', 'Buenos Aires'], ['san', 'Tigre', 'Tigre', 'Buenos Aires'], ['cli', 'San Fernando', 'San Fernando', 'Buenos Aires'], ['cm1', 'Florida', 'Vicente López', 'Buenos Aires'], ['cm2', 'Munro', 'Vicente López', 'Buenos Aires'], ['lab1', 'Beccar', 'San Isidro', 'Buenos Aires'], ['lab2', 'Escobar', 'Escobar', 'Buenos Aires'], ['lab3', 'San Miguel', 'San Miguel', 'Buenos Aires'], ['kin', 'Vicente López', 'Vicente López', 'Buenos Aires']] },
      Interior: { factor: 0.88, cp: '', lugares: [['san', 'Rosario', 'Rosario', 'Santa Fe'], ['cli', 'Córdoba', 'Capital', 'Córdoba'], ['img1', 'Mar del Plata', 'General Pueyrredón', 'Buenos Aires'], ['img3', 'Mendoza', 'Capital', 'Mendoza'], ['lab1', 'Villa Carlos Paz', 'Punilla', 'Córdoba'], ['cm1', 'Neuquén', 'Confluencia', 'Neuquén']] }
    };
    const CALLES = ['Av. Hipólito Yrigoyen', 'Av. Mitre', 'Av. Rivadavia', 'Av. San Martín', 'Belgrano', 'Sarmiento', 'Av. Libertador', 'Moreno', 'Av. Pavón', 'Italia', 'Alsina', '25 de Mayo', 'Av. Calchaquí', 'España', 'Av. Maipú'];
    const ORGANISMO = { CABA: 'Ministerio de Salud de la Ciudad', 'Buenos Aires': 'Ministerio de Salud de la Provincia de Buenos Aires' };
    const VOLUMEN = { // prácticas por mes en toda la zona, todas las empresas
      rx: { CABA: 380, 'Zona Sur': 342, 'Zona Oeste': 290, 'Zona Norte': 260, Interior: 90 },
      lab: { CABA: 2050, 'Zona Sur': 1820, 'Zona Oeste': 1510, 'Zona Norte': 1360, Interior: 480 },
      eco: { CABA: 260, 'Zona Sur': 214, 'Zona Oeste': 182, 'Zona Norte': 171, Interior: 58 },
      rmn: { CABA: 112, 'Zona Sur': 71, 'Zona Oeste': 63, 'Zona Norte': 66, Interior: 19 },
      consulta: { CABA: 1210, 'Zona Sur': 905, 'Zona Oeste': 812, 'Zona Norte': 748, Interior: 296 },
      kine: { CABA: 505, 'Zona Sur': 426, 'Zona Oeste': 381, 'Zona Norte': 358, Interior: 137 },
      mamo: { CABA: 121, 'Zona Sur': 96, 'Zona Oeste': 81, 'Zona Norte': 87, Interior: 26 },
      ecg: { CABA: 188, 'Zona Sur': 163, 'Zona Oeste': 139, 'Zona Norte': 131, Interior: 48 }
    };
    const cuitPrestador = (n) => cuilPara(70000000 + n, '30');
    const redondo10 = (v) => Math.round(v / 10) * 10;

    // Los prestadores que ya existían quedan con su zona normalizada y las empresas que atienden
    const UNIDADES_EXISTENTES = { 'PR-0001': ['care', 'celius', 'myc'], 'PR-0002': ['care', 'celius'], 'PR-0003': ['care', 'celius', 'myc'], 'PR-0004': ['care', 'myc'], 'PR-0005': ['care', 'celius', 'myc'], 'PR-0006': ['care', 'celius', 'myc'], 'PR-0007': ['care'], 'PR-0008': ['care', 'celius'], 'PR-0009': ['care'] };
    db.prestadores.forEach((p) => { p.zona = prest.zonaDe(p); if (!p.unidades && UNIDADES_EXISTENTES[p.codigo]) p.unidades = UNIDADES_EXISTENTES[p.codigo].slice(); });

    let n = db.prestadores.reduce((mx, p) => Math.max(mx, Number(String(p.codigo || '').replace(/\D/g, '')) || 0), 0);
    const nuevos = [];
    Object.keys(RED).forEach((zona) => {
      const z = RED[zona];
      const usados = {};
      z.lugares.forEach(([pl, localidad, partido, provincia], k) => {
        const t = PLANTILLAS[pl];
        const base = t.nombres[(usados[pl] = (usados[pl] || 0) + 1) % t.nombres.length];
        n += 1;
        const nombre = `${base} ${localidad} (demo)`;
        const unidades = EMPRESAS.filter((e, i) => (i === 0 ? rnd() < 0.92 : rnd() < (i === 1 ? 0.62 : 0.56)));
        if (!unidades.length) unidades.push('care');
        const p = {
          id: id('pre'), codigo: `PR-${String(n).padStart(4, '0')}`, tipo: t.tipo, estado: 'Activo',
          razonSocial: `${base} ${localidad} ${k % 2 ? 'S.R.L.' : 'S.A.'} (demo)`, nombreFantasia: nombre, cuit: cuitPrestador(n),
          condicionIva: t.tipo === 'Sanatorio' ? 'Responsable Inscripto' : 'Exento', complejidad: t.tipo === 'Sanatorio' ? 'Alta' : (t.camas ? 'Media' : 'Baja'), camas: t.tipo === 'Sanatorio' ? ent(90, 220) : (t.camas ? ent(30, 70) : 0),
          zona, unidades, domicilio: `${CALLES[ent(0, CALLES.length - 1)]} ${ent(100, 4800)}`, localidad, partido, provincia, cp: z.cp ? `${z.cp}${ent(10, 99)}` : '',
          contacto: { telefono: `${provincia === 'CABA' || provincia === 'Buenos Aires' && zona !== 'Interior' ? '011' : '0' + ent(220, 380)} ${ent(4200, 4799)}-${String(ent(0, 9999)).padStart(4, '0')}`, email: `convenios@${base.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '').slice(0, 14)}-${localidad.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '').slice(0, 10)}-demo.com.ar` },
          planes: ['Integral', 'Plus'], notas: '', creadoEn: ts, practicasRed: t.practicas.slice()
        };
        db.prestadores.push(p);
        nuevos.push({ p, t, zona, factor: z.factor * entre(0.8, 1.32) });
      });
    });
    // En el AMBA cada práctica queda con al menos 3 prestadores por empresa
    Object.keys(RED).filter((z) => z !== 'Interior').forEach((zona) => {
      Object.keys(CODIGOS).forEach((pr) => {
        const de = nuevos.filter((x) => x.zona === zona && x.t.practicas.includes(pr));
        ['celius', 'myc'].forEach((e) => {
          let tienen = de.filter((x) => x.p.unidades.includes(e)).length;
          de.filter((x) => !x.p.unidades.includes(e)).forEach((x) => { if (tienen < 3) { x.p.unidades.push(e); tienen += 1; } });
        });
      });
    });
    nuevos.forEach(({ p }) => { p.unidades = EMPRESAS.filter((e) => p.unidades.includes(e)); delete p.practicasRed; });

    // Habilitación, un contrato por empresa y dos versiones de valores aprobadas (hace 13 y 5 meses)
    let nc = 100;
    nuevos.forEach(({ p, t, factor }) => {
      const otorgada = fechas.sumarDias(hoy, -ent(400, 2200));
      const vence = rnd() < 0.08 ? fechas.sumarDias(hoy, ent(10, 55)) : fechas.sumarDias(hoy, ent(150, 1500));
      db.habilitaciones.push({ id: id('hab'), prestadorId: p.id, tipo: t.camas || t.tipo === 'Sanatorio' ? 'Habilitación sanitaria (Ministerio de Salud)' : 'Habilitación de servicio o unidad', numero: `${t.tipo === 'Sanatorio' ? 'HS' : 'HSU'}-${ent(1000, 9999)}/${otorgada.slice(0, 4)}`, organismo: ORGANISMO[p.provincia] || `Ministerio de Salud de la Provincia de ${p.provincia}`, expediente: '', fechaOtorgamiento: otorgada, vencimiento: vence, domicilio: p.domicilio, localidad: p.localidad, provincia: p.provincia, alcance: t.practicas.map((x) => prest.practicaZona(x).nombre).join(', '), documentoId: null, origen: 'manual', revisar: false, observaciones: '', creadoEn: ts });
      p.unidades.forEach((e) => {
        nc += 1;
        db.contratosPrest.push({ id: id('ctr'), prestadorId: p.id, unidad: e, numero: `C-2025/${nc}`, estado: 'Vigente', modalidad: 'Por prestación (nomenclador)', objeto: `Prácticas ambulatorias (${t.practicas.map((x) => prest.practicaZona(x).nombre.toLowerCase()).join(', ')}) para afiliados de ${NOMBRE_EMPRESA[e]}.`, vigenciaDesde: '2025-07-01', vigenciaHasta: '2027-06-30', renovacionAutomatica: true, preavisoDias: 60, plazoPagoDias: 30, plazoPresentacionDias: 10, topeMensual: 0, actualizacion: 'Ajuste trimestral según acuerdo de partes, con referencia al índice de precios al consumidor (INDEC).', observaciones: '', documentoId: null, origen: 'manual', revisar: false, adendas: [], creadoEn: ts });
      });
      const items = [];
      t.practicas.forEach((pr) => CODIGOS[pr].forEach(([c, d, v, aut]) => items.push({ codigo: c, descripcion: d, valor: redondo10(v * factor * entre(0.97, 1.03)), ambito: 'Ambulatorio', tipo: 'Práctica', requiereAutorizacion: !!aut })));
      const aumento = entre(1.09, 1.14);
      const desdes = [primero(13), primero(5)];
      const v1 = items.map((x) => Object.assign({}, x, { valor: redondo10(x.valor / aumento) }));
      const l1 = { id: id('lst'), prestadorId: p.id, grupo: 'Valores generales', version: 1, estado: 'aprobada', vigenciaDesde: desdes[0], vigenciaHasta: fechas.sumarDias(desdes[1], -1), items: v1, documentoId: null, origen: 'manual', conIA: false, confianza: 'alta', observaciones: '', aprobadaPor: 'prestaciones', aprobadaEn: `${desdes[0]}T12:00:00.000Z`, creadoEn: ts, comparativo: null };
      const l2 = { id: id('lst'), prestadorId: p.id, grupo: 'Valores generales', version: 2, estado: 'aprobada', vigenciaDesde: desdes[1], vigenciaHasta: null, items, documentoId: null, origen: 'planilla', conIA: true, confianza: 'alta', observaciones: '', aprobadaPor: 'prestaciones', aprobadaEn: `${desdes[1]}T12:00:00.000Z`, creadoEn: ts };
      l2.comparativo = Object.assign({ contraId: l1.id }, prest.comparar(l1, l2).resumen);
      db.listasValores.push(l1, l2);
    });

    // Consumo mensual por prestador y práctica: 12 meses y el mes en curso hasta hoy
    const meses = fechas.rango(fechas.sumarMeses(actual, -12), actual);
    const diaHoy = Number(hoy.slice(8, 10));
    const diasMes = Number(fechas.ultimoDia(actual).slice(8, 10));
    const PESO_EMPRESA = { care: 0.62, celius: 0.22, myc: 0.16 };
    const valorMedio = (p, pr, fecha) => {
      let suma = 0; let peso = 0;
      CODIGOS[pr].forEach(([c], k) => { const v = prest.valorVigente(db, p.id, c, fecha); if (v) { const w = k === 0 ? 2 : 1; suma += v.valor * w; peso += w; } });
      return peso ? suma / peso : 0;
    };
    const estacional = (pr, periodo, k) => {
      const mes = Number(periodo.slice(5, 7));
      let f = 1 + 0.006 * (k - 12);
      if (mes === 1) f *= 0.84; else if (mes === 2) f *= 0.9; else if (mes === 12) f *= 0.95;
      if ((pr === 'consulta' || pr === 'rx' || pr === 'lab') && mes >= 6 && mes <= 8) f *= 1.1;
      return f * entre(0.93, 1.07);
    };
    const reparto = (cantidad, unidades) => {
      const tot = unidades.reduce((s, e) => s + PESO_EMPRESA[e], 0);
      const crudo = unidades.map((e) => ({ e, x: (cantidad * PESO_EMPRESA[e]) / tot }));
      const out = {};
      let asignado = 0;
      crudo.forEach((c) => { out[c.e] = Math.floor(c.x); asignado += out[c.e]; });
      crudo.sort((a, b) => (b.x - Math.floor(b.x)) - (a.x - Math.floor(a.x))).forEach((c) => { if (asignado < cantidad) { out[c.e] += 1; asignado += 1; } });
      return out;
    };
    Object.keys(RED).forEach((zona) => {
      Object.keys(CODIGOS).forEach((pr) => {
        const ref = prest.practicaZona(pr).referencia;
        const enZona = db.prestadores.filter((p) => !p.directorio && p.estado !== 'Baja' && prest.zonaDe(p) === zona && prest.valorVigente(db, p.id, ref, hoy));
        if (!enZona.length) return;
        // Más volumen a algunos de los caros: la derivación de hoy no sigue al precio (de ahí la oportunidad de ahorro)
        const valores = enZona.map((p) => prest.valorVigente(db, p.id, ref, hoy).valor).sort((a, b) => a - b);
        const mediana = valores[Math.floor(valores.length / 2)];
        const pesos = enZona.map((p) => { const v = prest.valorVigente(db, p.id, ref, hoy).valor; return { p, w: entre(0.55, 1.45) * (v > mediana && rnd() < 0.6 ? 1.25 : 1) }; });
        const tot = pesos.reduce((s, x) => s + x.w, 0);
        pesos.forEach(({ p, w }) => {
          const unidades = prest.unidadesDe(p);
          meses.forEach((periodo, k) => {
            let cant = (VOLUMEN[pr][zona] * w) / tot * estacional(pr, periodo, k);
            if (periodo === actual) cant *= diaHoy / diasMes;
            cant = Math.round(cant);
            if (cant < 1) return;
            const valor = valorMedio(p, pr, `${periodo}-15`);
            if (!valor) return;
            db.consumosPrest.push({ id: id('cns'), periodo, prestadorId: p.id, practica: pr, cantidad: cant, importe: Math.round(cant * valor), porUnidad: reparto(cant, unidades), origen: 'historico' });
          });
        });
      });
    });
    // Y lo que sumaron las liquidaciones ya aprobadas
    db.liquidaciones.filter((q) => q.estado === 'Aprobada').forEach((q) => prest.consumoDeLiquidacion(db, q).forEach((c) => db.consumosPrest.push(Object.assign({ id: id('cns') }, c))));

    /* ----- Internaciones y cirugías ----- */
    const porCodigo = (c) => db.prestadores.find((p) => p.codigo === c);
    const sanatorioParque = porCodigo('PR-0001');
    const clinicaSM = porCodigo('PR-0002');
    const sanSur = nuevos.find((x) => x.zona === 'Zona Sur' && x.t.tipo === 'Sanatorio').p;
    const sanNorte = nuevos.find((x) => x.zona === 'Zona Norte' && x.t.tipo === 'Sanatorio').p;
    const sanInterior = nuevos.find((x) => x.zona === 'Interior' && x.t.tipo === 'Sanatorio').p;
    const edadDe = (nac) => (nac ? fechas.edad(nac, hoy) : null);
    const usados = new Set();
    const activos = db.afiliados.filter((a) => a.estado === 'activo' && a.alta).sort((a, b) => String(a.numero).localeCompare(String(b.numero)));
    const habilitado = (a, mid) => { try { return credAlta.coberturaPersona(db, a, mid, hoy).habilitado; } catch (e) { return true; } };
    // Paciente con cobertura vigente, de la empresa preferida (en orden), con la edad y el sexo del caso y dado de alta
    // antes de la fecha del caso; si no hay, amplía la edad y después pasa a la empresa siguiente.
    const elegir = (empresas, { sexo, min = 25, max = 85, familiar, desde = hoy } = {}) => {
      const lista = Array.isArray(empresas) ? empresas : [empresas];
      for (const [mn, mx] of [[min, max], [Math.max(0, min - 10), max + 10]]) {
        for (const empresa of lista) {
          const cand = activos.filter((a) => !usados.has(a.id) && prest.empresaAfiliado(db, a) === empresa && a.alta <= desde);
          const k0 = cand.length ? ent(0, cand.length - 1) : 0;
          for (let k = 0; k < cand.length; k++) {
            const a = cand[(k + k0) % cand.length];
            if (familiar) {
              const ms = cred.miembros(a).filter((m) => !m.titular && m.vinculo === familiar && edadDe(m.nacimiento) !== null && edadDe(m.nacimiento) >= mn && edadDe(m.nacimiento) <= mx && habilitado(a, m.miembroId));
              if (ms.length) { usados.add(a.id); return { a, m: ms[0] }; }
              continue;
            }
            const e = edadDe(a.nacimiento);
            if ((sexo && a.sexo !== sexo) || e === null || e < mn || e > mx || !habilitado(a, a.id)) continue;
            usados.add(a.id);
            return { a, m: cred.miembros(a)[0] };
          }
        }
      }
      const a = activos.find((x) => !usados.has(x.id)) || activos[0];
      usados.add(a.id);
      return { a, m: cred.miembros(a)[0] };
    };
    const pacienteDe = ({ a, m }) => {
      const plan = db.planes.find((p) => p.id === a.planId);
      const datos = m.titular ? a : (m.datos || {});
      return { nombre: m.titular ? `${a.nombre} ${a.apellido}` : m.nombre, dni: String(m.dni || datos.dni || ''), cuit: String(datos.cuit || ''), vinculo: m.titular ? 'Titular' : (m.vinculo || 'Familiar'), titular: `${a.nombre} ${a.apellido}`, numeroAfiliado: a.numero || '', plan: plan ? plan.nombre : '', edad: edadDe(datos.nacimiento) };
    };
    const OPERADORA = 'Lic. Carla Benítez';
    const OPERADOR = 'Lic. Sergio Paredes';
    let ni = 0;
    const internacion = (o) => {
      ni += 1;
      const x = Object.assign({
        id: id('int'), numero: `INT-${String(ni).padStart(6, '0')}`, urgente: false, sector: '', habitacion: '', procedimiento: '', cirugia: null, ingreso: '', diasAutorizados: 0,
        prorrogas: [], materiales: [], egreso: null, autorizacionId: '', origen: 'Carga directa del sector', creadoPor: OPERADORA
      }, o);
      const sel = o.sel;
      delete x.sel;
      x.unidad = prest.empresaAfiliado(db, sel.a);
      x.afiliadoId = sel.a.id; x.miembroId = sel.m.miembroId; x.paciente = pacienteDe(sel);
      const pr = o.prestador;
      delete x.prestador;
      x.prestadorId = pr ? pr.id : ''; x.sanatorio = pr ? prest.nombre(pr) : (o.sanatorio || '');
      x.creadoEn = x.creadoEn || (x.historial && x.historial[0] ? x.historial[0].en : ts);
      x.actualizadoEn = x.historial && x.historial.length ? x.historial[x.historial.length - 1].en : x.creadoEn;
      db.internaciones.push(x);
      return x;
    };
    const d = (n2) => fechas.sumarDias(hoy, n2);
    const dmy = (f) => f.split('-').reverse().join('/');
    // En curso
    internacion({ estado: 'internado', tipo: 'Internación por urgencia', urgente: true, sel: elegir('care', { min: 60, desde: d(-4) }), prestador: sanatorioParque, sector: 'Terapia intensiva (UTI)', habitacion: 'UTI 4', medicoTratante: 'Dr. Gustavo Ferrer', diagnostico: 'Neumonía grave adquirida en la comunidad (CIE-10 J18.9)', ingreso: d(-4), diasAutorizados: 3, origen: 'Aviso del sanatorio (guardia)',
      prorrogas: [{ en: instante(d(-1), 11, 20), dias: 3, motivo: 'Requiere oxigenoterapia de alto flujo; el médico tratante pide 72 h más en UTI.', por: OPERADORA }],
      historial: [{ en: instante(d(-4), 3, 40), por: OPERADORA, texto: `Ingreso el ${dmy(d(-4))} en Sanatorio del Parque (demo) · Terapia intensiva (UTI) · hab. UTI 4 · 3 días autorizados.` }, { en: instante(d(-1), 11, 20), por: OPERADORA, texto: 'Prórroga de 3 días: requiere oxigenoterapia de alto flujo; el médico tratante pide 72 h más en UTI.' }] });
    internacion({ estado: 'internado', tipo: 'Cirugía programada', sel: elegir(['celius', 'care'], { min: 30, max: 70, desde: d(-9) }), prestador: sanatorioParque, sector: 'Habitación (piso)', habitacion: '412', medicoTratante: 'Dra. Laura Méndez', diagnostico: 'Colecistitis aguda litiásica (CIE-10 K80.0)', procedimiento: 'Colecistectomía laparoscópica', cirugia: { fecha: d(-2), procedimiento: 'Colecistectomía laparoscópica' }, ingreso: d(-2), diasAutorizados: 3,
      historial: [{ en: instante(d(-9), 10, 5), por: OPERADOR, texto: `Cirugía programada para el ${dmy(d(-2))} en Sanatorio del Parque (demo).` }, { en: instante(d(-2), 7, 15), por: OPERADOR, texto: `Ingreso el ${dmy(d(-2))} en Sanatorio del Parque (demo) · Habitación (piso) · hab. 412 · 3 días autorizados.` }] });
    internacion({ estado: 'internado', tipo: 'Internación clínica', sel: elegir('care', { min: 65, desde: d(-8) }), prestador: clinicaSM, sector: 'Habitación (piso)', habitacion: '208', medicoTratante: 'Dr. Martín Aguirre', diagnostico: 'Insuficiencia cardíaca descompensada (CIE-10 I50.0)', ingreso: d(-8), diasAutorizados: 6, origen: 'Aviso del sanatorio (guardia)',
      historial: [{ en: instante(d(-8), 22, 10), por: OPERADORA, texto: `Ingreso el ${dmy(d(-8))} en Clínica San Martín (demo) · Habitación (piso) · hab. 208 · 6 días autorizados.` }] });
    internacion({ estado: 'internado', tipo: 'Internación por urgencia', urgente: true, sel: elegir(['myc', 'care'], { sexo: 'M', min: 40, desde: d(-1) }), prestador: sanSur, sector: 'Unidad coronaria (UCO)', habitacion: 'UCO 2', medicoTratante: 'Dr. Pablo Rinaldi', diagnostico: 'Síndrome coronario agudo sin elevación del ST (CIE-10 I21.4)', procedimiento: 'Cinecoronariografía con angioplastia y stent', ingreso: d(-1), diasAutorizados: 3, origen: 'Aviso del sanatorio (guardia)',
      materiales: [{ id: id('mat'), descripcion: 'Stent coronario liberador de fármaco', cantidad: 1, proveedor: 'Cardiomed Insumos (demo)', estado: 'Autorizado', en: instante(d(-1), 9, 30), por: OPERADORA }],
      historial: [{ en: instante(d(-1), 4, 55), por: OPERADORA, texto: `Ingreso el ${dmy(d(-1))} en ${prest.nombre(sanSur)} · Unidad coronaria (UCO) · hab. UCO 2 · 3 días autorizados.` }, { en: instante(d(-1), 9, 30), por: OPERADORA, texto: 'Material o prótesis: Stent coronario liberador de fármaco × 1 (autorizado).' }] });
    const selFx = elegir(['celius', 'care'], { min: 18, max: 85, desde: d(-3) });
    const mayor = (edadDe(selFx.m.titular ? selFx.a.nacimiento : selFx.m.nacimiento) || 0) >= 65;
    const fx = mayor
      ? { diagnostico: 'Fractura de cuello de fémur (CIE-10 S72.0)', procedimiento: 'Reemplazo parcial de cadera', material: 'Prótesis parcial de cadera (cementada)', dias: 5 }
      : { diagnostico: 'Fractura bimaleolar de tobillo (CIE-10 S82.8)', procedimiento: 'Osteosíntesis de tobillo con placa y tornillos', material: 'Placa y tornillos de osteosíntesis', dias: 4 };
    internacion({ estado: 'internado', tipo: 'Cirugía de urgencia', urgente: true, sel: selFx, prestador: sanNorte, sector: 'Habitación (piso)', habitacion: '305', medicoTratante: 'Dr. Federico Lanza', diagnostico: fx.diagnostico, procedimiento: fx.procedimiento, cirugia: { fecha: d(-3), procedimiento: fx.procedimiento }, ingreso: d(-3), diasAutorizados: fx.dias, origen: 'Aviso del sanatorio (guardia)',
      materiales: [{ id: id('mat'), descripcion: fx.material, cantidad: 1, proveedor: 'Ortopedia Norte (demo)', estado: 'Entregado', en: instante(d(-3), 10, 0), por: OPERADOR }],
      historial: [{ en: instante(d(-3), 6, 20), por: OPERADOR, texto: `Ingreso el ${dmy(d(-3))} en ${prest.nombre(sanNorte)} · Habitación (piso) · hab. 305 · ${fx.dias} días autorizados.` }, { en: instante(d(-3), 10, 0), por: OPERADOR, texto: `Material o prótesis: ${fx.material} × 1 (entregado).` }] });
    internacion({ estado: 'internado', tipo: 'Cirugía de urgencia', urgente: true, sel: elegir(['myc', 'care'], { min: 18, max: 45, desde: d(-1) }), prestador: sanInterior, sector: 'Habitación (piso)', habitacion: '116', medicoTratante: 'Dra. Julieta Sosa', diagnostico: 'Apendicitis aguda (CIE-10 K35.8)', procedimiento: 'Apendicectomía laparoscópica', cirugia: { fecha: d(-1), procedimiento: 'Apendicectomía laparoscópica' }, ingreso: d(-1), diasAutorizados: 2, origen: 'Aviso del sanatorio (guardia)',
      historial: [{ en: instante(d(-1), 1, 10), por: OPERADOR, texto: `Ingreso el ${dmy(d(-1))} en ${prest.nombre(sanInterior)} · Habitación (piso) · hab. 116 · 2 días autorizados.` }] });
    internacion({ estado: 'internado', tipo: 'Internación clínica', sel: elegir('care', { familiar: 'Hijo/a', min: 1, max: 12, desde: d(-2) }), prestador: sanNorte, sector: 'Habitación (piso)', habitacion: '520 (pediatría)', medicoTratante: 'Dra. Florencia Ocampo', diagnostico: 'Bronquiolitis aguda (CIE-10 J21.9)', ingreso: d(-2), diasAutorizados: 3,
      historial: [{ en: instante(d(-2), 18, 45), por: OPERADORA, texto: `Ingreso el ${dmy(d(-2))} en ${prest.nombre(sanNorte)} · Habitación (piso) · hab. 520 (pediatría) · 3 días autorizados.` }] });
    // Programadas
    internacion({ estado: 'programada', tipo: 'Cirugía programada', sel: elegir('care', { min: 55, desde: d(-6) }), prestador: sanatorioParque, medicoTratante: 'Dr. Ignacio Varela', diagnostico: 'Gonartrosis primaria bilateral (CIE-10 M17.0)', procedimiento: 'Artroplastia total de rodilla derecha', cirugia: { fecha: d(3), procedimiento: 'Artroplastia total de rodilla derecha' }, diasAutorizados: 3,
      materiales: [{ id: id('mat'), descripcion: 'Prótesis total de rodilla', cantidad: 1, proveedor: 'Implantes del Plata (demo)', estado: 'Solicitado', en: instante(d(-5), 12, 0), por: OPERADORA }],
      historial: [{ en: instante(d(-6), 15, 30), por: OPERADORA, texto: `Cirugía programada para el ${dmy(d(3))} en Sanatorio del Parque (demo).` }, { en: instante(d(-5), 12, 0), por: OPERADORA, texto: 'Material o prótesis: Prótesis total de rodilla × 1 (solicitado).' }] });
    internacion({ estado: 'programada', tipo: 'Cirugía programada', sel: elegir(['celius', 'myc', 'care'], { sexo: 'M', min: 30, max: 75, desde: d(-3) }), prestador: sanSur, medicoTratante: 'Dr. Hernán Quiroga', diagnostico: 'Hernia inguinal unilateral (CIE-10 K40.9)', procedimiento: 'Hernioplastia inguinal con malla', cirugia: { fecha: d(8), procedimiento: 'Hernioplastia inguinal con malla' }, diasAutorizados: 1,
      historial: [{ en: instante(d(-3), 9, 50), por: OPERADOR, texto: `Cirugía programada para el ${dmy(d(8))} en ${prest.nombre(sanSur)}.` }] });
    internacion({ estado: 'programada', tipo: 'Cirugía programada', sel: elegir(['myc', 'celius', 'care'], { sexo: 'F', min: 35, max: 60, desde: d(-2) }), prestador: sanNorte, medicoTratante: 'Dra. Paula Arias', diagnostico: 'Leiomioma uterino (CIE-10 D25.9)', procedimiento: 'Histerectomía laparoscópica', cirugia: { fecha: d(16), procedimiento: 'Histerectomía laparoscópica' }, diasAutorizados: 2,
      historial: [{ en: instante(d(-2), 13, 15), por: OPERADORA, texto: `Cirugía programada para el ${dmy(d(16))} en ${prest.nombre(sanNorte)}.` }] });
    // Egresadas y cancelada
    internacion({ estado: 'egresado', tipo: 'Internación clínica', sel: elegir('care', { min: 50, desde: d(-18) }), prestador: sanatorioParque, sector: 'Habitación (piso)', habitacion: '307', medicoTratante: 'Dr. Gustavo Ferrer', diagnostico: 'Neumonía adquirida en la comunidad (CIE-10 J18.9)', ingreso: d(-18), diasAutorizados: 5, prorrogas: [{ en: instante(d(-14), 10, 0), dias: 1, motivo: 'Completa el antibiótico endovenoso.', por: OPERADORA }],
      egreso: { fecha: d(-12), tipo: 'Alta médica', nota: 'Continúa el tratamiento por boca y control por consultorio.', por: OPERADORA, en: instante(d(-12), 13, 10) },
      historial: [{ en: instante(d(-18), 20, 30), por: OPERADORA, texto: `Ingreso el ${dmy(d(-18))} en Sanatorio del Parque (demo) · Habitación (piso) · hab. 307 · 5 días autorizados.` }, { en: instante(d(-14), 10, 0), por: OPERADORA, texto: 'Prórroga de 1 día: completa el antibiótico endovenoso.' }, { en: instante(d(-12), 13, 10), por: OPERADORA, texto: `Egreso el ${dmy(d(-12))}: Alta médica.` }] });
    internacion({ estado: 'egresado', tipo: 'Cirugía programada', sel: elegir(['myc', 'care'], { min: 30, max: 65, desde: d(-20) }), prestador: clinicaSM, sector: 'Habitación (piso)', habitacion: '112', medicoTratante: 'Dr. Martín Aguirre', diagnostico: 'Lesión de menisco medial (CIE-10 S83.2)', procedimiento: 'Artroscopía de rodilla', cirugia: { fecha: d(-10), procedimiento: 'Artroscopía de rodilla' }, ingreso: d(-10), diasAutorizados: 1,
      egreso: { fecha: d(-9), tipo: 'Alta médica', nota: 'Kinesiología ambulatoria indicada.', por: OPERADOR, en: instante(d(-9), 11, 40) },
      historial: [{ en: instante(d(-20), 16, 0), por: OPERADOR, texto: `Cirugía programada para el ${dmy(d(-10))} en Clínica San Martín (demo).` }, { en: instante(d(-10), 7, 0), por: OPERADOR, texto: `Ingreso el ${dmy(d(-10))} en Clínica San Martín (demo) · Habitación (piso) · hab. 112 · 1 día autorizado.` }, { en: instante(d(-9), 11, 40), por: OPERADOR, texto: `Egreso el ${dmy(d(-9))}: Alta médica.` }] });
    internacion({ estado: 'cancelada', tipo: 'Cirugía programada', sel: elegir('care', { min: 40, max: 75, desde: d(-7) }), prestador: sanSur, medicoTratante: 'Dr. Hernán Quiroga', diagnostico: 'Litiasis vesicular (CIE-10 K80.2)', procedimiento: 'Colecistectomía laparoscópica', cirugia: { fecha: d(4), procedimiento: 'Colecistectomía laparoscópica' }, diasAutorizados: 1,
      cancelacion: { motivo: 'El cardiólogo pidió postergarla hasta completar estudios prequirúrgicos.', por: OPERADORA, en: instante(d(-1), 16, 25) },
      historial: [{ en: instante(d(-7), 10, 30), por: OPERADORA, texto: `Cirugía programada para el ${dmy(d(4))} en ${prest.nombre(sanSur)}.` }, { en: instante(d(-1), 16, 25), por: OPERADORA, texto: 'Cancelada: el cardiólogo pidió postergarla hasta completar estudios prequirúrgicos.' }] });

    /* ----- Pedidos de internación o cirugía en Autorizaciones ----- */
    let na = db.autorizaciones.reduce((mx, x) => Math.max(mx, Number(String(x.numero || '').replace(/\D/g, '')) || 0), 0);
    const autorizacion = (sel, o) => {
      na += 1;
      const x = Object.assign({ id: id('aut'), numero: `AUT-${String(na).padStart(6, '0')}`, afiliadoId: sel.a.id, miembroId: sel.m.miembroId, beneficiario: sel.m.titular ? `${sel.a.nombre} ${sel.a.apellido}` : sel.m.nombre, origen: 'prestador', urgente: false, resueltaEn: null, vence: null, observacion: '', observacionAfiliado: '', adjuntos: [] }, o);
      x.historial = x.historial || [{ estado: 'pendiente', en: x.solicitadaEn, por: o.origen === 'app' ? 'App del afiliado' : `Prestador (${prest.nombre(db.prestadores.find((p) => p.id === x.prestadorId))})` }];
      x.creadoEn = x.solicitadaEn;
      db.autorizaciones.push(x);
      return x;
    };
    autorizacion(elegir('care', { min: 35, max: 70, desde: d(-30) }), { practica: 'Colecistectomía laparoscópica', codigo: '110402', prestadorId: sanSur.id, estado: 'pendiente', solicitadaEn: instante(hoy, 9, 40), observacion: '' });
    autorizacion(elegir(['celius', 'care'], { min: 30, max: 60, desde: d(-30) }), { practica: 'Artroscopía de rodilla', codigo: '110501', prestadorId: sanatorioParque.id, origen: 'app', estado: 'en_auditoria', solicitadaEn: instante(d(-1), 17, 5), observacionAfiliado: 'El traumatólogo me indicó operarme después de las fiestas.' });
    // Uno ya derivado: está en Internaciones y cirugías como pedido derivado
    const selDer = elegir('care', { sexo: 'M', min: 50, max: 80, desde: d(-30) });
    const autDer = autorizacion(selDer, { practica: 'Cinecoronariografía con angioplastia y stent', codigo: '170630', prestadorId: sanatorioParque.id, estado: 'en_auditoria', urgente: true, solicitadaEn: instante(d(-1), 10, 20) });
    const intDer = internacion({ estado: 'derivada', tipo: 'Cirugía programada', urgente: true, sel: selDer, prestador: sanatorioParque, medicoTratante: '', diagnostico: '', procedimiento: 'Cinecoronariografía con angioplastia y stent', autorizacionId: autDer.id, origen: 'Autorizaciones',
      pedido: { numero: autDer.numero, practica: autDer.practica, recibidaEn: autDer.solicitadaEn, urgente: true, derivadaPor: 'Lic. Romina Acosta', derivadaEn: instante(d(-1), 10, 45), notas: 'Angina inestable: la cardióloga pide la hemodinamia esta semana.' },
      creadoPor: 'Lic. Romina Acosta', historial: [{ en: instante(d(-1), 10, 45), por: 'Lic. Romina Acosta', texto: `Pedido derivado por Autorizaciones (${autDer.numero}): angina inestable; la cardióloga pide la hemodinamia esta semana.` }] });
    Object.assign(autDer, { area: 'Internaciones', derivada: { en: instante(d(-1), 10, 45), por: 'Lic. Romina Acosta', internacionId: intDer.id, numero: intDer.numero }, historial: autDer.historial.concat([{ estado: 'en_auditoria', en: instante(d(-1), 10, 45), por: 'Lic. Romina Acosta', nota: `Derivada a Internaciones y cirugías (${intDer.numero})` }]) });

    /* ----- Factura en borrador para probar la cobertura a la fecha de la práctica ----- */
    const labSur = nuevos.find((x) => x.zona === 'Zona Sur' && x.p.codigo && x.t === PLANTILLAS.lab1).p;
    const per = fechas.sumarMeses(actual, -1);
    const nombreLinea = (a) => `${a.numero} · ${a.apellido}, ${a.nombre}`;
    const lineas = [];
    const linea = (fecha, afiliado, [cod, desc]) => { const v = prest.valorVigente(db, labSur.id, cod, fecha); lineas.push({ fecha, afiliado, codigo: cod, descripcion: desc, cantidad: 1, importe: v ? v.valor : 5000, autorizacion: '' }); };
    const LABS = CODIGOS.lab;
    activos.filter((a) => !usados.has(a.id) && a.alta < `${per}-01`).slice(0, 9).forEach((a, k) => linea(`${per}-${String(3 + k * 2).padStart(2, '0')}`, nombreLinea(a), LABS[k % LABS.length]));
    const conFamilia = activos.find((a) => !usados.has(a.id) && (a.integrantes || []).some((i) => i.dni));
    if (conFamilia) { const i = conFamilia.integrantes.find((x) => x.dni); linea(`${per}-12`, `DNI ${i.dni} · ${i.nombre}`, LABS[2]); }
    const bajaPrevia = db.afiliados.filter((a) => a.estado === 'baja' && a.baja && a.baja < `${per}-08`).sort((a, b) => String(b.baja).localeCompare(String(a.baja))).slice(0, 2);
    bajaPrevia.forEach((a, k) => linea(`${per}-${String(14 + k * 4).padStart(2, '0')}`, nombreLinea(a), LABS[k]));
    const sinAlta = db.afiliados.find((a) => a.estado === 'activo' && a.alta && a.alta > `${per}-25`);
    if (sinAlta) linea(`${per}-24`, nombreLinea(sinAlta), LABS[0]);
    linea(`${per}-26`, 'AF-099871 · Quiroga, Ramiro', LABS[1]);
    lineas.sort((a, b) => a.fecha.localeCompare(b.fecha));
    db.liquidaciones.push({ id: id('liq'), prestadorId: labSur.id, periodo: per, tipo: 'Ambulatorio', estado: 'Borrador', factura: { tipo: 'Factura B', puntoVenta: '0003', numero: String(ent(10000, 99999)).padStart(8, '0'), fecha: `${actual}-05`, importe: lineas.reduce((s, l) => s + l.importe, 0) }, lineas, documentoId: null, observaciones: 'Factura recibida por mail. Revisar la cobertura de cada práctica antes de valorizar.', creadoEn: ts });
  }

  /* ---------- DNI y CUIL/CUIT de todos los afiliados de prueba ---------- */
  // La App del afiliado se busca por CUIL/CUIT o DNI: cada titular lleva su CUIL/CUIT y cada familiar, su DNI,
  // su sexo y su CUIL. No usa el azar del ejemplo, así que el resto de los datos queda igual. Un DNI nuevo no
  // repite ningún número que ya figure en los datos y queda fuera del tramo de 30.000.000 a 45.999.999, del que
  // salen las personas que los archivos de ejemplo del padrón ARCA/SSS traen sin estar en el padrón.
  function cuilPara(dni, prefijo) {
    const d = String(dni).padStart(8, '0').slice(-8);
    const calcular = (pre) => { const s = pre + d; const ps = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]; const t = ps.reduce((a, p, i) => a + p * Number(s[i]), 0); const v = 11 - (t % 11); return v === 11 ? `${s}0` : v === 10 ? null : `${s}${v}`; };
    return calcular(prefijo) || calcular('23') || calcular('24') || `${prefijo}${d}9`;
  }
  function completarIdentidad(db) {
    const dig = (v) => String(v == null ? '' : v).replace(/\D/g, '');
    const dniOk = (v) => /^\d{7,8}$/.test(String(Number(dig(v)) || ''));
    const usados = new Set();
    (JSON.stringify(db).replace(/(\d)\.(?=\d)/g, '$1').match(/\d{7,11}/g) || []).forEach((n) => usados.add(String(Number(n.length === 11 ? n.slice(2, 10) : n))));
    const libre = (desde, min, max) => {
      let x = Math.min(max, Math.max(min, desde));
      for (let vueltas = 0; usados.has(String(x)) && vueltas <= max - min; vueltas++) x = x >= max ? min : x + 1;
      usados.add(String(x));
      return String(x);
    };
    // Según el año de nacimiento: los nacidos desde 2003, de 46 a 59,9 millones; los mayores, de 4 a 29,9 millones
    let k = 0;
    const dniPara = (nacimiento) => {
      const y = Number(String(nacimiento || '').slice(0, 4)) || 1985;
      k += 1;
      const extra = (k * 7919) % 300000;
      return y >= 2003 ? libre(46000000 + (y - 2003) * 640000 + extra, 46000000, 59900000) : libre(4000000 + Math.max(0, y - 1940) * 470000 + extra, 4000000, 29900000);
    };
    const F = new Set(NOMBRES_F), M = new Set(NOMBRES_M);
    const sexoDe = (m, titular) => {
      const pila = String(m.nombre || '').trim().split(/\s+/)[0];
      if (F.has(pila)) return 'F';
      if (M.has(pila)) return 'M';
      if (/c[oó]nyuge|concubin|conviviente/i.test(m.vinculo || '') && (titular.sexo === 'F' || titular.sexo === 'M')) return titular.sexo === 'F' ? 'M' : 'F';
      return /a$/i.test(pila) ? 'F' : 'M';
    };
    const prefijo = (sexo) => (sexo === 'F' ? '27' : '20');
    (db.afiliados || []).forEach((a) => {
      if (!a || a.nombre === 'Convenio' || Number(a.capitas) > 0) return;
      if (!dniOk(a.dni)) a.dni = dniPara(a.nacimiento);
      if (dig(a.cuit).length !== 11) a.cuit = cuilPara(dig(a.dni), prefijo(a.sexo));
      (a.integrantes || []).forEach((m) => {
        if (!m) return;
        if (!dniOk(m.dni)) m.dni = dniPara(m.nacimiento);
        if (m.sexo !== 'F' && m.sexo !== 'M') m.sexo = sexoDe(m, a);
        if (dig(m.cuit).length !== 11) m.cuit = cuilPara(dig(m.dni), prefijo(m.sexo));
      });
    });
    return db;
  }

  function generar({ hoy = fechas.hoy(), semilla = 20261 } = {}) {
    const rnd = rng(semilla);
    const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
    const entre = (a, b) => a + rnd() * (b - a);
    const ent = (a, b) => Math.floor(entre(a, b + 1));
    let seq = 0;
    const id = (p) => `${p}_d${(++seq).toString(36)}`;
    const ts = new Date().toISOString();

    const actual = fechas.periodo(hoy);
    const inicio = fechas.sumarMeses(actual, -11);
    const periodos = fechas.rango(inicio, actual);
    const mesesAtras = (p) => periodos.length - 1 - periodos.indexOf(p);
    const indice = (p) => Math.pow(1.022, -mesesAtras(p)); // ~2,2 % mensual de actualización de precios
    const fechaEn = (p, dia) => fechas.diaDelPeriodo(p, dia);
    const pasado = (f) => f <= hoy;

    const db = modelo.baseVacia();
    db.meta = { rev: 0, demo: true, demoVersion: VERSION, creado: ts, semilla };
    const cfg = db.config;
    cfg.empresa = Object.assign(cfg.empresa, { nombre: 'Mi empresa de salud', razonSocial: '', cuit: '', domicilio: '', art: 'ART de ejemplo S.A.', artPoliza: '40.118', artTelefono: '0800 555 0278', emergencias: 'Área protegida de ejemplo', emergenciasTelefono: '0800 555 0911' });
    cfg.alertas.siniestralidadMax = 80;
    const pres = { alquileres: 3300000, expensas: 700000, remuneraciones: 13500000, cargas: 6200000, honorarios: 1000000, servicios: 700000, sistemas: 500000, seguros: 350000, limpieza: 800000, tasas: 250000, prestaciones: 58000000, medicamentos: 2600000, 'honorarios-medicos': 3200000, insumos: 800000, comisiones: 900000, marketing: 1100000, impuestos: 3400000, bancarios: 550000, mantenimiento: 400000, libreria: 250000 };
    cfg.categorias.forEach((c) => { if (pres[c.id]) c.presupuesto = pres[c.id]; });

    /* ---------- Cuentas ---------- */
    const cuentas = [
      { id: id('cta'), nombre: 'Banco Nación · Cta. Cte.', tipo: 'banco', banco: 'Banco de la Nación Argentina', saldoInicial: 18500000 },
      { id: id('cta'), nombre: 'Banco Galicia · Cta. Cte.', tipo: 'banco', banco: 'Banco Galicia', saldoInicial: 9200000 },
      { id: id('cta'), nombre: 'Caja de administración', tipo: 'caja', saldoInicial: 450000 },
      { id: id('cta'), nombre: 'Mercado Pago', tipo: 'billetera', saldoInicial: 1300000 },
      { id: id('cta'), nombre: 'Plazo fijo', tipo: 'inversion', banco: 'Banco de la Nación Argentina', saldoInicial: 12000000 }
    ];
    cuentas.forEach((c) => Object.assign(c, { fechaSaldoInicial: `${inicio}-01`, moneda: 'ARS', activa: true, cbu: '', alias: '', creadoEn: ts }));
    db.cuentas = cuentas;
    const [nacion, galicia, caja, mp, pf] = cuentas;

    /* ---------- Proveedores ---------- */
    const prov = (nombre, categoriaId, extra = {}) => {
      const p = Object.assign({ id: id('prv'), nombre, razonSocial: '', cuit: '', condicionIva: 'Responsable Inscripto', categoriaId, email: '', telefono: '', contacto: '', cbu: '', alias: '', notas: '', activo: true, creadoEn: ts }, extra);
      db.proveedores.push(p);
      return p;
    };
    const P = {
      sanatorio: prov('Sanatorio del Parque (demo)', 'prestaciones', { contacto: 'Facturación prestacional' }),
      clinica: prov('Clínica San Martín (demo)', 'prestaciones'),
      laboratorio: prov('Laboratorio Diagnóstico Sur (demo)', 'prestaciones'),
      imagenes: prov('Centro de Imágenes Norte (demo)', 'prestaciones'),
      farmacia: prov('Red de Farmacias Integral (demo)', 'medicamentos'),
      insumos: prov('Insumos Médicos del Plata (demo)', 'insumos'),
      inmobiliaria: prov('Inmobiliaria Torres (alquiler de la sede)', 'alquileres', { condicionIva: 'Monotributo' }),
      consorcio: prov('Consorcio Edificio Sede', 'expensas', { condicionIva: 'Exento' }),
      luz: prov('Distribuidora eléctrica', 'servicios'),
      internet: prov('Proveedor de internet y telefonía', 'servicios'),
      software: prov('Software de gestión y turnos', 'sistemas'),
      seguros: prov('Aseguradora (integral de comercio)', 'seguros'),
      limpieza: prov('Limpieza Integral SRL (demo)', 'limpieza'),
      contador: prov('Estudio contable (honorarios)', 'honorarios'),
      municipio: prov('Municipalidad · tasas', 'tasas', { condicionIva: 'Exento' }),
      rentas: prov('Rentas · Ingresos Brutos', 'impuestos', { condicionIva: 'Exento' }),
      agencia: prov('Agencia de marketing digital (demo)', 'marketing'),
      productores: prov('Red de productores asesores (demo)', 'comisiones', { condicionIva: 'Monotributo' }),
      banco: prov('Comisiones bancarias', 'bancarios', { condicionIva: 'Exento' }),
      medico: prov('Dr. Ricardo Paz (honorarios de guardia)', 'honorarios-medicos', { condicionIva: 'Monotributo' }),
      libreria: prov('Librería Comercial (demo)', 'libreria'),
      mantenimiento: prov('Servicios técnicos y mantenimiento', 'mantenimiento', { condicionIva: 'Monotributo' })
    };

    /* ---------- Gastos recurrentes (fijos) ---------- */
    const rec = (nombre, proveedor, categoriaId, importe, dia, extra = {}) => {
      const r = Object.assign({ id: id('rec'), nombre, proveedorId: proveedor.id, categoriaId, importe, diaVencimiento: dia, unidad: 'general', iva: 21, tipoComprobante: 'Factura A', activo: true, creadoEn: ts }, extra);
      db.recurrentes.push(r);
      return r;
    };
    const R = [
      rec('Alquiler de la sede', P.inmobiliaria, 'alquileres', 3200000, 5, { iva: 0, tipoComprobante: 'Factura C' }),
      rec('Expensas de la sede', P.consorcio, 'expensas', 680000, 10, { iva: 0, tipoComprobante: 'Recibo' }),
      rec('Energía eléctrica', P.luz, 'servicios', 420000, 18),
      rec('Internet y telefonía', P.internet, 'servicios', 265000, 12),
      rec('Software de gestión y turnos', P.software, 'sistemas', 480000, 8),
      rec('Seguro integral', P.seguros, 'seguros', 340000, 15),
      rec('Limpieza y mantenimiento', P.limpieza, 'limpieza', 790000, 10),
      rec('Honorarios del estudio contable', P.contador, 'honorarios', 950000, 10, { tipoComprobante: 'Factura C', iva: 0 }),
      rec('Tasa de seguridad e higiene', P.municipio, 'tasas', 230000, 20, { iva: 0, tipoComprobante: 'Boleta / liquidación de impuestos' })
    ];

    /* ---------- Planes ---------- */
    const franjas = (base) => [
      { desde: 0, hasta: 17, precio: base * 0.55 }, { desde: 18, hasta: 29, precio: base * 0.8 }, { desde: 30, hasta: 39, precio: base },
      { desde: 40, hasta: 49, precio: base * 1.22 }, { desde: 50, hasta: 59, precio: base * 1.7 }, { desde: 60, hasta: 64, precio: base * 2.35 }, { desde: 65, hasta: '', precio: base * 3.1 }
    ].map((f) => Object.assign(f, { precio: Math.round(f.precio / 100) * 100 }));
    const plan = (codigo, nombre, base, segmento, cobertura, extra = {}) => {
      const p = Object.assign({ id: id('pln'), codigo, nombre, segmento, precios: franjas(base), iva: 10.5, copagos: '', cobertura, activo: true, creadoEn: ts }, extra);
      db.planes.push(p);
      return p;
    };
    const planes = [
      plan('E100', 'Esencial', 118000, 'Individual', 'Cartilla cerrada. Consultas, urgencias, internación y PMO completo. Copagos en prácticas de baja complejidad.', { copagos: 'Consultas $ 3.500 · prácticas $ 2.000' }),
      plan('I200', 'Integral', 158000, 'Individual y familiar', 'Cartilla abierta en red propia y prestadores. Sin copagos en consultas. Odontología general.', { copagos: 'Sin copagos en consultas' }),
      plan('P300', 'Plus', 214000, 'Familiar', 'Libre elección con reintegros, habitación individual, odontología integral, cobertura en viajes.', { copagos: 'Sin copagos' }),
      plan('C400', 'Corporativo', 0, 'Empresas', 'Plan a medida para empresas, con cuota pactada por cápita y cartilla según convenio.', { precios: [], iva: 10.5 })
    ];
    const [esencial, integral, plus, corporativo] = planes;

    /* ---------- Personal ---------- */
    const tasas = cfg.haberes;
    const legajo = (n, o) => Object.assign({
      id: id('per'), legajo: `LP-${String(n).padStart(4, '0')}`, sexo: 'F', estadoCivil: 'Soltero/a', nacionalidad: 'Argentina',
      domicilio: '', localidad: 'CABA', telefono: '', email: '', emergenciaNombre: '', emergenciaVinculo: '', emergenciaTelefono: '',
      convenio: 'CCT 108/75 · FATSA (clínicas y sanatorios)', categoria: '', cargaHoraria: 40, noRemunerativo: 0, obraSocial: 'OSPSA',
      banco: 'Banco de la Nación Argentina', cbu: '', titulo: '', matricula: '', matriculaVence: '', familia: [], novedades: [], licencias: [], notas: '', egreso: '', motivoEgreso: '', creadoEn: ts
    }, o);
    const dni = () => String(ent(20000000, 42000000));
    const personal = [
      legajo(1, { nombre: 'Laura', apellido: 'Méndez', dni: dni(), cuil: '', nacimiento: '1974-03-12', puesto: 'Directora médica', area: 'prepaga', modalidad: 'LCT · tiempo indeterminado', convenio: 'Fuera de convenio', ingreso: '2016-02-01', basico: 3150000, titulo: 'Médica (UBA) · Especialista en Medicina Interna', matricula: 'MN 98.231', matriculaVence: '2028-05-30', estadoCivil: 'Casado/a', familia: [{ nombre: 'Tomás Méndez', vinculo: 'Hijo/a', dni: '', nacimiento: '2009-06-01' }] }),
      legajo(2, { nombre: 'Carolina', apellido: 'Suárez', dni: dni(), nacimiento: '1985-09-04', puesto: 'Coordinadora administrativa', area: 'general', modalidad: 'LCT · tiempo indeterminado', categoria: 'Administrativo de 1.ª', ingreso: '2018-07-16', basico: 1720000 }),
      legajo(3, { nombre: 'Gustavo', apellido: 'Ibarra', sexo: 'M', dni: dni(), nacimiento: '1990-01-22', puesto: 'Analista contable', area: 'general', modalidad: 'LCT · tiempo indeterminado', categoria: 'Administrativo de 1.ª', ingreso: '2021-03-01', basico: 1530000, titulo: 'Contador Público (UNLaM)' }),
      legajo(4, { nombre: 'Agustina', apellido: 'Paredes', dni: dni(), nacimiento: '1998-11-30', puesto: 'Recepción de consultorios', area: 'consultorios', modalidad: 'LCT · tiempo indeterminado', categoria: 'Administrativo de 2.ª', ingreso: '2023-05-02', basico: 1160000, cargaHoraria: 36 }),
      legajo(5, { nombre: 'Rocío', apellido: 'Villalba', dni: dni(), nacimiento: '1988-06-15', puesto: 'Enfermera profesional', area: 'consultorios', modalidad: 'LCT · tiempo indeterminado', categoria: 'Enfermería profesional', ingreso: '2019-10-01', basico: 1380000, cargaHoraria: 36, titulo: 'Licenciada en Enfermería', matricula: 'MP 41.187', matriculaVence: fechas.sumarDias(hoy, 38) }),
      legajo(6, { nombre: 'Martín', apellido: 'Quiroga', sexo: 'M', dni: dni(), nacimiento: '1993-04-08', puesto: 'Asesor comercial', area: 'planes', modalidad: 'LCT · tiempo indeterminado', convenio: 'CCT 130/75 · Comercio', categoria: 'Vendedor B', ingreso: '2022-08-01', basico: 1120000 }),
      legajo(7, { nombre: 'Julieta', apellido: 'Arce', dni: dni(), nacimiento: '1996-12-19', puesto: 'Asesora comercial', area: 'planes', modalidad: 'LCT · período de prueba', convenio: 'CCT 130/75 · Comercio', categoria: 'Vendedor B', ingreso: fechas.sumarDias(hoy, -75), basico: 1080000 }),
      legajo(8, { nombre: 'Hernán', apellido: 'Lucero', sexo: 'M', dni: dni(), nacimiento: '1982-02-27', puesto: 'Atención al afiliado', area: 'prepaga', modalidad: 'LCT · tiempo indeterminado', categoria: 'Administrativo de 1.ª', ingreso: '2017-04-03', basico: 1250000, estadoCivil: 'Casado/a', familia: [{ nombre: 'Paula Lucero', vinculo: 'Cónyuge', dni: '', nacimiento: '1984-08-10' }, { nombre: 'Bruno Lucero', vinculo: 'Hijo/a', dni: '', nacimiento: '2014-02-02' }] }),
      legajo(9, { nombre: 'Andrés', apellido: 'Bianchi', sexo: 'M', dni: dni(), nacimiento: '1979-07-01', puesto: 'Médico de control de prestaciones', area: 'prepaga', modalidad: 'Monotributo · prestador de servicios', convenio: 'No aplica', ingreso: '2020-09-01', basico: 1850000, cargaHoraria: 20, titulo: 'Médico (UNLP)', matricula: 'MN 112.554', matriculaVence: '2027-08-31', obraSocial: '' }),
      legajo(10, { nombre: 'Sergio', apellido: 'Funes', sexo: 'M', dni: dni(), nacimiento: '1987-05-09', puesto: 'Asesor comercial', area: 'planes', modalidad: 'LCT · tiempo indeterminado', convenio: 'CCT 130/75 · Comercio', categoria: 'Vendedor B', ingreso: '2020-01-06', basico: 1110000, egreso: fechas.sumarDias(`${fechas.sumarMeses(actual, -4)}-01`, 14), motivoEgreso: 'Renuncia' })
    ];
    personal.forEach((p) => {
      p.novedades = [{ fecha: p.ingreso, tipo: 'Alta', detalle: `Ingreso como ${p.puesto}` }];
      if (p.egreso) p.novedades.push({ fecha: p.egreso, tipo: 'Baja', detalle: p.motivoEgreso });
      const limpio = (t) => t.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');
      p.email = `${limpio(p.nombre)}.${limpio(p.apellido)}@empresa-demo.com.ar`;
    });
    personal[1].licencias = [{ tipo: 'Vacaciones', desde: `${actual.slice(0, 4)}-01-13`, hasta: `${actual.slice(0, 4)}-01-26`, dias: 14, nota: '' }];
    personal[7].licencias = [{ tipo: 'Vacaciones', desde: `${actual.slice(0, 4)}-02-03`, hasta: `${actual.slice(0, 4)}-02-23`, dias: 21, nota: '' }];
    personal[1].novedades.push({ fecha: `${fechas.sumarMeses(actual, -5)}-01`, tipo: 'Aumento', detalle: 'Recategorización a Administrativo de 1.ª' });
    personal[2].novedades.push({ fecha: `${fechas.sumarMeses(actual, -2)}-10`, tipo: 'Capacitación', detalle: 'Curso de liquidación de IIBB · Convenio Multilateral' });
    db.personal = personal;
    legajosCompletos(db, personal, hoy, semilla, id, ts);
    const [dirMedica, coordinadora, , , , asesor1, asesor2, , medicoControl, asesorBaja] = personal;

    /* ---------- Recibos de haberes ---------- */
    periodos.forEach((p) => {
      if (p === actual) return; // el mes en curso todavía no se liquidó
      personal.forEach((x) => {
        if (/monotributo|honorarios/i.test(x.modalidad) || x.ingreso > fechas.ultimoDia(p) || (x.egreso && x.egreso < `${p}-01`)) return;
        const bruto = r2(x.basico * indice(p) * 1.022); // el básico del legajo es el vigente para el mes en curso
        const comision = x.area === 'planes' ? r2(entre(120000, 420000) * indice(p)) : 0;
        const h = calc.calcularHaberes({ bruto: bruto + comision, noRemunerativo: 0 }, tasas);
        const reciente = mesesAtras(p) <= 1;
        db.recibos.push({
          id: id('rcb'), personalId: x.id, periodo: p, tipo: 'Mensual', bruto: h.bruto, noRemunerativo: 0, aportes: h.aportes.total, neto: h.neto,
          contribuciones: h.contribuciones.total, costoTotal: h.costoTotal, detalle: comision ? `Incluye comisiones por ${Math.round(comision).toLocaleString('es-AR')}` : '',
          fechaPago: fechaEn(fechas.sumarMeses(p, 1), 4), firmado: !reciente || rnd() < 0.4, archivoId: null, creadoEn: ts
        });
        // SAC (aguinaldo) en junio y diciembre
        if (p.endsWith('-06') || p.endsWith('-12')) {
          const sac = calc.calcularHaberes({ bruto: r2((bruto + comision) / 2) }, tasas);
          db.recibos.push({ id: id('rcb'), personalId: x.id, periodo: p, tipo: p.endsWith('-06') ? 'SAC · 1.ª cuota' : 'SAC · 2.ª cuota', bruto: sac.bruto, noRemunerativo: 0, aportes: sac.aportes.total, neto: sac.neto, contribuciones: sac.contribuciones.total, costoTotal: sac.costoTotal, detalle: '', fechaPago: fechaEn(fechas.sumarMeses(p, 0), 30), firmado: !reciente, archivoId: null, creadoEn: ts });
        }
      });
    });

    /* ---------- Profesionales y consultorios ---------- */
    const consultorios = ['Consultorio 1', 'Consultorio 2', 'Consultorio 3', 'Consultorio 4', 'Sala de procedimientos'].map((nombre, i) => ({ id: id('cns'), nombre, sede: 'Sede central', piso: i < 3 ? 'Planta baja' : 'Primer piso', equipamiento: i === 4 ? 'Camilla, monitor multiparamétrico, carro de curaciones' : 'Escritorio, camilla, negatoscopio', estado: 'disponible', activo: true, creadoEn: ts }));
    db.consultorios = consultorios;
    const profesional = (nombre, especialidad, consultorio, modalidad, extra) => {
      const p = Object.assign({ id: id('pro'), nombre, especialidad, matricula: `MN ${ent(60, 160)}.${ent(100, 999)}`, cuit: '', condicionIva: 'Monotributo', telefono: '', email: '', consultorioId: consultorio.id, modalidad, monto: 0, modulosMes: 0, precioModulo: 0, porcentaje: 0, dias: '', desde: '', hasta: '', diaVencimiento: 10, activo: true, notas: '', creadoEn: ts }, extra);
      db.profesionales.push(p);
      return p;
    };
    const profesionales = [
      profesional('Dra. Silvia Ocampo', 'Cardiología', consultorios[0], 'mensual', { monto: 780000, dias: 'Lunes a miércoles · 8 a 14 h', desde: '2023-03-01', hasta: fechas.sumarDias(hoy, 30), condicionIva: 'Responsable Inscripto' }),
      profesional('Dr. Pablo Herrera', 'Traumatología', consultorios[0], 'modulo', { modulosMes: 12, precioModulo: 52000, dias: 'Jueves y viernes · tarde', desde: '2024-01-15' }),
      profesional('Dra. Mariana Costa', 'Pediatría', consultorios[1], 'mensual', { monto: 840000, dias: 'Lunes a viernes · mañana', desde: '2022-06-01' }),
      profesional('Lic. Federico Ríos', 'Psicología', consultorios[2], 'modulo', { modulosMes: 16, precioModulo: 38000, dias: 'Martes y jueves', desde: '2024-04-01' }),
      profesional('Dra. Natalia Vega', 'Dermatología', consultorios[2], 'mensual', { monto: 690000, dias: 'Lunes, miércoles y viernes · tarde', desde: '2023-09-01' }),
      profesional('Dr. Esteban Morales', 'Ginecología', consultorios[3], 'mensual', { monto: 760000, dias: 'Lunes a jueves · tarde', desde: '2021-11-01', condicionIva: 'Responsable Inscripto' }),
      profesional('Lic. Daniela Sosa', 'Nutrición', consultorios[3], 'modulo', { modulosMes: 10, precioModulo: 35000, dias: 'Viernes', desde: '2025-02-01' }),
      profesional('Dr. Ignacio Paz', 'Clínica médica', consultorios[1], 'mensual', { monto: 720000, dias: 'Martes a viernes · tarde', desde: fechas.sumarDias(`${fechas.sumarMeses(actual, -3)}-01`, 0) })
    ];

    /* ---------- Afiliados ---------- */
    const nacimientoPara = (edad) => fechas.sumarDias(hoy, -Math.round(edad * 365.25 + ent(0, 360)));
    const mediosAfiliado = ['Débito automático', 'Débito automático', 'Débito automático', 'Transferencia', 'Tarjeta de crédito', 'Mercado Pago'];
    for (let i = 0; i < 136; i++) {
      const fem = rnd() < 0.52;
      const edad = ent(22, 74);
      const apellido = pick(APELLIDOS);
      const pl = edad > 55 ? pick([integral, plus, integral, esencial]) : pick([esencial, esencial, integral, integral, plus]);
      const integrantes = [];
      if (edad < 66 && rnd() < 0.55) integrantes.push({ nombre: `${pick(fem ? NOMBRES_M : NOMBRES_F)} ${apellido}`, vinculo: 'Cónyuge', dni: '', nacimiento: nacimientoPara(Math.max(21, edad + ent(-5, 5))) });
      if (edad < 52 && rnd() < 0.6) for (let k = ent(1, 3); k > 0; k--) integrantes.push({ nombre: `${pick(rnd() < 0.5 ? NOMBRES_M : NOMBRES_F)} ${apellido}`, vinculo: 'Hijo/a', dni: '', nacimiento: nacimientoPara(ent(0, Math.min(24, edad - 20))) });
      // Antigüedad: 70 % de la cartera es anterior al período mostrado
      const alta = rnd() < 0.7 ? fechas.sumarDias(`${inicio}-01`, -ent(30, 1400)) : fechas.sumarDias(`${inicio}-01`, ent(0, Math.max(1, fechas.dias(`${inicio}-01`, hoy) - 5)));
      let baja = '', motivoBaja = '', estado = 'activo';
      if (rnd() < 0.11) {
        const b = fechas.sumarDias(alta > `${inicio}-01` ? alta : `${inicio}-01`, ent(40, 330));
        if (b < hoy) { baja = b; motivoBaja = pick(modelo.LISTAS.motivosBaja.slice(0, 6)); estado = 'baja'; }
      }
      db.afiliados.push({
        id: id('afi'), numero: `AF-${String(10231 + i).padStart(6, '0')}`, nombre: pick(fem ? NOMBRES_F : NOMBRES_M), apellido, sexo: fem ? 'F' : 'M',
        dni: dni(), nacimiento: nacimientoPara(edad), telefono: `11 ${ent(3000, 6999)}-${ent(1000, 9999)}`, email: '', domicilio: '', localidad: pick(['CABA', 'Avellaneda', 'Lanús', 'Quilmes', 'Lomas de Zamora', 'Vicente López', 'San Isidro', 'Morón']),
        planId: pl.id, alta, baja, motivoBaja, estado, medioPago: pick(mediosAfiliado), bonificacion: rnd() < 0.12 ? pick([5, 10, 15]) : 0, cuotaFija: 0, capitas: 0,
        integrantes, empresa: '', vendedorId: alta >= `${inicio}-01` ? pick([asesor1.id, asesorBaja.id, asesor2.id]) : null, notas: '', creadoEn: ts
      });
    }
    // Suspendidos por falta de pago
    db.afiliados.filter((a) => a.estado === 'activo').slice(5, 8).forEach((a) => (a.estado = 'suspendido'));
    // Contratos corporativos
    [['Constructora del Sur S.A. (demo)', 96, 205000], ['Logística Pampeana S.R.L. (demo)', 64, 198000], ['Estudio Jurídico Asociados (demo)', 21, 232000], ['Colegio Bilingüe del Oeste (demo)', 58, 189000]].forEach(([empresa, capitas, porCapita], i) => {
      db.afiliados.push({
        id: id('afi'), numero: `AF-C${String(i + 1).padStart(5, '0')}`, nombre: 'Convenio', apellido: empresa, empresa, sexo: '', dni: '', nacimiento: '', telefono: '', email: '', domicilio: '', localidad: 'CABA',
        planId: corporativo.id, alta: fechas.sumarDias(`${inicio}-01`, i === 3 ? 160 : -ent(200, 900)), baja: '', motivoBaja: '', estado: 'activo', medioPago: 'Transferencia', bonificacion: 0,
        cuotaFija: Math.round(capitas * porCapita), capitas, integrantes: [], vendedorId: i === 3 ? asesor1.id : null, notas: 'Facturación mensual por padrón de cápitas informado por la empresa.', creadoEn: ts
      });
    });

    /* ---------- Ventas (cuotas y alquileres) con sus cobros ---------- */
    const cobrar = (v, cuenta, fecha, importe) => db.movimientos.push({ id: id('mov'), tipo: 'ingreso', fecha, cuentaId: cuenta.id, importe: r2(importe), categoriaId: v.categoriaId, unidad: v.unidad, concepto: `Cobro · ${v.concepto}`, medio: v.medio || 'Transferencia', ventaId: v.id, terceroTipo: v.terceroTipo, terceroId: v.terceroId, origen: 'cobro', conciliado: fecha < fechas.sumarDias(hoy, -10), creadoEn: ts });
    // Morosos: los suspendidos deben 3 cuotas viejas; otros tres afiliados activos deben las últimas
    const suspendidos = new Set(db.afiliados.filter((a) => a.estado === 'suspendido').map((a) => a.id));
    const morososActivos = new Set(db.afiliados.filter((a) => a.estado === 'activo' && !a.empresa).slice(20, 23).map((a) => a.id));
    periodos.forEach((p) => {
      const temp = { afiliados: db.afiliados, planes: db.planes, ventas: [], config: cfg, profesionales: db.profesionales };
      // Antes de generar, considerar suspendidos como activos para los meses previos a la suspensión
      const susp = db.afiliados.filter((a) => a.estado === 'suspendido');
      if (mesesAtras(p) > 2) susp.forEach((a) => (a.estado = 'activo'));
      const cuotas = calc.cuotasPorGenerar(temp, p);
      if (mesesAtras(p) > 2) susp.forEach((a) => (a.estado = 'suspendido'));
      const alquileres = calc.alquileresPorGenerar(temp, p);
      cuotas.concat(alquileres).forEach((v, k) => {
        const ajuste = v.origen === 'cuotas' && !(db.afiliados.find((a) => a.id === v.terceroId) || {}).cuotaFija ? indice(p) : (v.origen === 'cuotas' ? Math.pow(1.02, -mesesAtras(p)) : Math.pow(1.025, -Math.floor(mesesAtras(p) / 3) * 3));
        const total = r2(v.total * ajuste), neto = r2(v.neto * ajuste);
        const venta = Object.assign(v, { id: id('vta'), numero: `${v.origen === 'cuotas' ? 'CU' : 'CO'}-${p.replace('-', '')}-${String(k + 1).padStart(4, '0')}`, total, neto, iva: r2(total - neto), creadoEn: ts });
        db.ventas.push(venta);
        if (suspendidos.has(v.terceroId) && mesesAtras(p) >= 3 && mesesAtras(p) <= 5) return; // deuda que motivó la suspensión
        if (morososActivos.has(v.terceroId) && mesesAtras(p) <= 1) return; // atrasos recientes
        const venc = v.vencimiento;
        const demora = v.medio === 'Débito automático' ? ent(-2, 0) : ent(-6, 12);
        const f = fechas.sumarDias(venc, demora);
        if (!pasado(f)) return;
        const cuenta = v.medio === 'Mercado Pago' ? mp : v.origen === 'consultorios' ? galicia : nacion;
        cobrar(venta, cuenta, f, total);
      });
      // Porcentaje sobre lo facturado (modalidad porcentaje): no hay en la demo
    });

    /* ---------- Gastos del período (devengado) ---------- */
    const gasto = (p, proveedor, categoriaId, total, o = {}) => {
      const iva = o.iva != null ? o.iva : proveedor.condicionIva === 'Responsable Inscripto' ? 21 : 0;
      const neto = iva ? r2(total / (1 + iva / 100)) : r2(total);
      const fecha = o.fecha || fechaEn(p, ent(1, 26));
      const g = Object.assign({
        id: id('gto'), proveedorId: proveedor ? proveedor.id : null, nombre: proveedor ? proveedor.nombre : '', tipoComprobante: iva ? 'Factura A' : (proveedor && proveedor.condicionIva === 'Monotributo' ? 'Factura C' : 'Recibo'),
        puntoVenta: String(ent(1, 12)).padStart(5, '0'), numero: String(ent(1000, 99999)).padStart(8, '0'), fecha, periodo: p, vencimiento: fechas.sumarDias(fecha, o.plazo != null ? o.plazo : 15),
        categoriaId, naturaleza: null, unidad: o.unidad || 'prepaga', neto, iva: r2(total - neto), percepciones: 0, total: r2(total), detalle: o.detalle || '', origen: o.origen || 'factura', creadoEn: ts
      }, o.extra || {});
      db.gastos.push(g);
      return g;
    };
    const pagar = (g, cuenta, fecha, importe = g.total) => db.movimientos.push({ id: id('mov'), tipo: 'egreso', fecha, cuentaId: cuenta.id, importe: r2(importe), categoriaId: g.categoriaId, unidad: g.unidad, concepto: `Pago · ${g.nombre}${g.numero ? ` · ${g.tipoComprobante} ${g.puntoVenta}-${g.numero}` : ''}`, medio: 'Transferencia', gastoId: g.id, terceroTipo: 'proveedor', terceroId: g.proveedorId, origen: 'pago', conciliado: fecha < fechas.sumarDias(hoy, -10), creadoEn: ts });
    const siniestralidad = {}; // objetivo de costo prestacional / cuotas netas por mes
    periodos.forEach((p, i) => { siniestralidad[p] = [0.62, 0.6, 0.65, 0.61, 0.59, 0.63, 0.66, 0.6, 0.62, 0.64, 0.73, 0.4][i] || 0.62; });

    periodos.forEach((p) => {
      const cuotasNetas = r2(db.ventas.filter((v) => v.periodo === p && v.origen === 'cuotas').reduce((a, v) => a + v.neto, 0));
      const ingresos = r2(db.ventas.filter((v) => v.periodo === p).reduce((a, v) => a + v.total, 0));
      const enCurso = p === actual;
      const k = enCurso ? Math.min(1, Math.max(0.15, Number(hoy.slice(8, 10)) / 30)) : 1;
      // Costo prestacional repartido entre prestadores
      const prest = cuotasNetas * siniestralidad[p] * k;
      const reparto = [[P.sanatorio, 0.42, 'Internaciones y cirugías'], [P.clinica, 0.24, 'Consultas, guardias y prácticas'], [P.laboratorio, 0.13, 'Análisis clínicos'], [P.imagenes, 0.12, 'Diagnóstico por imágenes']];
      reparto.forEach(([pr, w, det]) => gasto(p, pr, 'prestaciones', prest * w * 1.21 * entre(0.93, 1.07), { detalle: det, plazo: 30 }));
      if (p === fechas.sumarMeses(actual, -1)) gasto(p, P.sanatorio, 'prestaciones', cuotasNetas * 0.05 * 1.21, { detalle: 'Internación de alta complejidad (UTI, 18 días) · afiliado plan Plus', plazo: 30 });
      gasto(p, P.farmacia, 'medicamentos', prest * 0.05 * 1.21 * entre(0.9, 1.1), { detalle: 'Medicamentos ambulatorios y reintegros' });
      gasto(p, P.medico, 'honorarios-medicos', 1850000 * indice(p) * k, { detalle: 'Guardias y consultas de la red propia', unidad: 'prepaga', iva: 0 });
      gasto(p, medicoControlProveedor(), 'honorarios-medicos', medicoControl.basico * indice(p) * k, { detalle: 'Control médico de prestaciones (honorarios)', iva: 0 });
      gasto(p, P.insumos, 'insumos', entre(520000, 860000) * indice(p) * k, { unidad: 'consultorios' });
      gasto(p, P.agencia, 'marketing', entre(780000, 1350000) * indice(p) * k, { unidad: 'planes', detalle: 'Campañas de captación y redes' });
      gasto(p, P.rentas, 'impuestos', (ingresos / 1.1) * 0.035 * k, { iva: 0, unidad: 'general', detalle: 'Ingresos Brutos · anticipo mensual', tipoComprobante: 'Boleta / liquidación de impuestos', plazo: 18, extra: { tipoComprobante: 'Boleta / liquidación de impuestos' } });
      gasto(p, P.banco, 'bancarios', entre(380000, 620000) * indice(p) * k, { iva: 0, unidad: 'general', plazo: 0 });
      if (rnd() < 0.6) gasto(p, P.mantenimiento, 'mantenimiento', entre(150000, 620000) * indice(p), { unidad: 'consultorios', iva: 0 });
      gasto(p, P.libreria, 'libreria', entre(110000, 290000) * indice(p) * k, { unidad: 'general' });
      // Comisiones de venta: 8 % de la primera cuota de las altas del mes
      const altas = db.ventas.filter((v) => v.origen === 'cuotas' && v.periodo === p && v.categoriaId === 'cuotas' && (db.afiliados.find((a) => a.id === v.terceroId) || {}).alta >= `${p}-01`);
      const primeras = altas.reduce((a, v) => a + v.total, 0);
      if (primeras > 0 && !enCurso) gasto(p, P.productores, 'comisiones', primeras * 0.5, { unidad: 'planes', iva: 0, detalle: `Comisiones de productores asesores por ${altas.length} altas` });
      // Recurrentes (fijos) — el mes en curso queda con algunos sin generar
      R.forEach((r, i) => {
        if (enCurso && i % 3 === 2) return;
        const g = Object.assign(calc.recurrentesPorGenerar({ recurrentes: [r], gastos: [], config: cfg }, p)[0], { id: id('gto'), nombre: r.nombre, creadoEn: ts, estimado: false, detalle: '' });
        g.total = r2(g.total * Math.pow(1.03, -Math.floor(mesesAtras(p) / 2) * 2));
        g.neto = r.iva ? r2(g.total / (1 + r.iva / 100)) : g.total;
        g.iva = r2(g.total - g.neto);
        g.numero = String(ent(1000, 99999)).padStart(8, '0');
        g.puntoVenta = String(ent(1, 6)).padStart(5, '0');
        db.gastos.push(g);
      });
      // Haberes contabilizados de los meses cerrados
      if (mesesAtras(p) >= 1) calc.asientosHaberes(db, p).forEach((g) => db.gastos.push(Object.assign(g, { id: id('gto'), creadoEn: ts })));
    });
    function medicoControlProveedor() {
      return P.medicoControl || (P.medicoControl = prov(`${medicoControl.apellido}, ${medicoControl.nombre} (control médico)`, 'honorarios-medicos', { condicionIva: 'Monotributo' }));
    }

    // Pagos de los gastos
    const impagos = new Set();
    db.gastos.filter((g) => g.periodo === fechas.sumarMeses(actual, -2) && g.categoriaId === 'prestaciones').slice(2, 3).forEach((g) => impagos.add(g.id));
    db.gastos.filter((g) => g.periodo === fechas.sumarMeses(actual, -1) && g.categoriaId === 'servicios').slice(0, 1).forEach((g) => impagos.add(g.id));
    db.gastos.forEach((g) => {
      if (impagos.has(g.id)) return;
      const f = fechas.sumarDias(g.vencimiento, ent(-4, 2));
      if (!pasado(f)) return;
      const cuenta = g.categoriaId === 'libreria' || g.categoriaId === 'mantenimiento' ? caja : ['servicios', 'sistemas', 'seguros', 'limpieza', 'insumos'].includes(g.categoriaId) ? galicia : nacion;
      if (g.categoriaId === 'prestaciones' && g.periodo === fechas.sumarMeses(actual, -2) && rnd() < 0.35) return pagar(g, cuenta, f, r2(g.total * 0.5)); // pagos parciales
      pagar(g, cuenta, f);
    });

    /* ---------- Otros movimientos ---------- */
    periodos.forEach((p) => {
      const f = fechaEn(p, 3);
      if (pasado(f)) db.movimientos.push({ id: id('mov'), tipo: 'transferencia', fecha: f, cuentaId: nacion.id, cuentaDestinoId: caja.id, importe: r2(250000 * indice(p)), concepto: 'Reposición de caja chica', medio: 'Extracción', origen: 'manual', conciliado: true, creadoEn: ts });
      const f2 = fechaEn(p, 28);
      if (pasado(f2)) {
        db.movimientos.push({ id: id('mov'), tipo: 'ingreso', fecha: f2, cuentaId: pf.id, importe: r2(entre(260000, 380000) * indice(p)), categoriaId: 'financieros', unidad: 'general', concepto: 'Intereses de plazo fijo', medio: 'Acreditación', origen: 'manual', conciliado: true, creadoEn: ts });
        const retiro = r2(entre(0.6, 0.9) * db.movimientos.filter((m) => m.cuentaId === mp.id && m.tipo === 'ingreso' && fechas.periodo(m.fecha) === p).reduce((a, m) => a + m.importe, 0));
        if (retiro > 0) db.movimientos.push({ id: id('mov'), tipo: 'transferencia', fecha: f2, cuentaId: mp.id, cuentaDestinoId: nacion.id, importe: retiro, concepto: 'Retiro de Mercado Pago a cuenta bancaria', medio: 'Transferencia', origen: 'manual', conciliado: true, creadoEn: ts });
      }
      // Copagos cobrados en efectivo (sin comprobante emitido en el sistema)
      const f3 = fechaEn(p, 20);
      if (pasado(f3)) {
        const imp = r2(entre(180000, 320000) * indice(p));
        const v = { id: id('vta'), origen: 'manual', periodo: p, fecha: f3, vencimiento: f3, terceroTipo: 'otro', terceroId: null, nombre: 'Copagos de prácticas', concepto: `Copagos cobrados en mostrador · ${fechas.etiqueta(p)}`, categoriaId: 'copagos', unidad: 'consultorios', tipoComprobante: 'Ticket', numero: `CP-${p.replace('-', '')}`, neto: r2(imp / 1.21), iva: r2(imp - imp / 1.21), percepciones: 0, total: imp, medio: 'Efectivo', creadoEn: ts };
        db.ventas.push(v);
        cobrar(v, caja, f3, imp);
      }
    });

    /* ---------- CRM ---------- */
    const etapas = ['nuevo', 'nuevo', 'contactado', 'contactado', 'contactado', 'cotizado', 'cotizado', 'cotizado', 'negociacion', 'negociacion', 'ganado', 'ganado', 'ganado', 'ganado', 'perdido', 'perdido', 'perdido', 'cotizado', 'nuevo', 'negociacion', 'ganado', 'perdido', 'contactado', 'cotizado'];
    etapas.forEach((etapa, i) => {
      const fem = rnd() < 0.5;
      const empresa = i % 6 === 0 ? pick(['Metalúrgica Avellaneda (demo)', 'Consultora Delta (demo)', 'Panificadora Don Luis (demo)', 'Agencia Creativa Norte (demo)']) : '';
      const capitas = empresa ? ent(12, 60) : ent(1, 5);
      const pl = empresa ? corporativo : pick([esencial, integral, integral, plus]);
      const valor = r2(capitas * (empresa ? 195000 : calc.precioPlan(pl, ent(25, 55))));
      const creado = fechas.sumarDias(hoy, -ent(2, 120));
      const cerrada = etapa === 'ganado' || etapa === 'perdido' ? fechas.sumarDias(creado, ent(5, 40)) : null;
      const nombre = `${pick(fem ? NOMBRES_F : NOMBRES_M)} ${pick(APELLIDOS)}`;
      const acts = [{ id: id('act'), fecha: creado, tipo: pick(['Llamada', 'WhatsApp']), detalle: 'Primer contacto. Consulta por planes y cobertura.', usuario: 'demo' }];
      if (etapa !== 'nuevo') acts.push({ id: id('act'), fecha: fechas.sumarDias(creado, 2), tipo: 'Cotización', detalle: `Cotización ${pl.nombre} para ${capitas} ${capitas === 1 ? 'cápita' : 'cápitas'}.`, usuario: 'demo' });
      if (etapa === 'negociacion') acts.push({ id: id('act'), fecha: fechas.sumarDias(creado, 6), tipo: 'Reunión', detalle: 'Pide bonificación por grupo familiar / cantidad de cápitas.', usuario: 'demo' });
      db.oportunidades.push({
        id: id('opo'), nombre, empresa, telefono: `11 ${ent(3000, 6999)}-${ent(1000, 9999)}`, email: '', origen: pick(modelo.LISTAS.origenes), etapa,
        planId: pl.id, capitas, valorMensual: valor, probabilidad: null, vendedorId: pick([asesor1.id, asesor2.id]),
        proximaAccion: etapa === 'ganado' || etapa === 'perdido' ? '' : pick(['Llamar para seguimiento', 'Enviar cotización actualizada', 'Coordinar reunión', 'Pedir documentación']),
        proximaFecha: etapa === 'ganado' || etapa === 'perdido' ? '' : fechas.sumarDias(hoy, ent(-6, 10)),
        motivoPerdida: etapa === 'perdido' ? pick(modelo.LISTAS.motivosPerdida.slice(0, 5)) : '', actividades: acts, notas: '',
        creadoEn: `${creado}T12:00:00.000Z`, cerradaEn: cerrada && cerrada <= hoy ? `${cerrada}T15:00:00.000Z` : cerrada ? `${hoy}T09:00:00.000Z` : null
      });
    });

    /* ---------- Tareas ---------- */
    [
      ['Renovar contrato de consultorio de la Dra. Ocampo', 3, 'alta'],
      ['Presentar declaración jurada de IVA', 12, 'alta'],
      ['Revisar la factura de internación del Sanatorio del Parque', -2, 'alta'],
      ['Pedir a la enfermera la matrícula renovada', 10, 'media'],
      ['Actualizar la lista de precios de planes (aumento autorizado)', 6, 'media'],
      ['Llamar a afiliados suspendidos por falta de pago', -1, 'media'],
      ['Enviar padrón de cápitas a Logística Pampeana', 4, 'baja']
    ].forEach(([titulo, d, prioridad], i) => db.tareas.push({ id: id('tar'), titulo, fecha: fechas.sumarDias(hoy, d), prioridad, hecha: false, asignado: i % 2 ? 'Administración' : 'Dirección', relacion: null, notas: '', creadoEn: ts }));
    db.tareas.push({ id: id('tar'), titulo: 'Conciliar el resumen bancario del mes pasado', fecha: fechas.sumarDias(hoy, -9), prioridad: 'media', hecha: true, asignado: 'Contabilidad', relacion: null, notas: '', creadoEn: ts });

    if (prest) prestacionalDemo(db, { hoy, semilla, id, ts, P, actual });
    if (cred) credencialesDemo(db, { hoy, semilla, id, ts });
    if (firmas && cred) firmasDemo(db, { hoy, id });
    if (juridico) juridicoDemo(db, { hoy, id, ts });
    if (voz && cred) atencionDemo(db, { hoy, id, ts, semilla, at: atencion });
    if (ventas && normativa && cred) ventasDemo(db, { hoy, id, ts });
    if (padron && ventas) padronDemo(db, { hoy, id });
    if (credAlta && ventas && cred) credencialesAltaDemo(db, { hoy, id });
    completarIdentidad(db);
    if (prest && cred && credAlta) { redZonasDemo(db, { hoy, semilla, id, ts, actual }); comparadorDemo(db, { hoy, semilla, id, ts, actual }); }
    if (mesaAut && prest && cred && credAlta) mesaAutorizacionesDemo(db, { hoy, semilla, id });
    return db;
  }

  /* ---------- Mesa de entradas de Autorizaciones: canal, toma exclusiva, documentación y trazabilidad ----------
     Cada pedido queda completo: canal de ingreso (App, Mail o Web, con remitente y asunto o portal), empresa,
     prácticas del nomenclador con cantidad, médico solicitante con matrícula, diagnóstico y los adjuntos (la orden
     y lo que la acompaña: historia clínica, estudio previo, captura de la derivación). Los resueltos llevan quién
     los tomó y los resolvió (Sofía Méndez o Camila Rojas), con horas, bono y aviso; los abiertos se reparten entre
     sin tomar, tomados por Sofía y tomados por Camila (para ver el candado). Hay un tope de kinesiología con consumo
     previo y otro que se pasa del tope. Usa su propio generador de números para no alterar el resto de la demo. */
  function mesaAutorizacionesDemo(db, { hoy, semilla, id }) {
    const M = mesaAut;
    const rnd = rng(semilla + 41);
    const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
    const ent = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    // «Ahora» de los datos: la hora real si la demo es de hoy; si es de otro día, las 20:00 de Buenos Aires de ese día
    const finDia = Date.parse(`${hoy}T23:00:00.000Z`);
    const inicioDia = Date.parse(`${hoy}T03:00:00.000Z`);
    const ahora = hoy === fechas.hoy() ? Math.min(Date.now(), finDia) : finDia;
    const iso = (ms) => new Date(ms).toISOString();
    const mas = (x, min) => iso(Date.parse(x) + min * 60000);
    const AUD = M.AUDITORAS_DEMO;
    const sinTildes = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
    const miles = (x) => String(x || '').replace(/\D/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    // Práctica de los pedidos → [clave, práctica, [[código, cantidad]], especialidad, diagnóstico, adjuntos que la acompañan]
    const CASOS = {
      'Resonancia magnética de rodilla': ['rmn', 'Resonancia magnética de rodilla', [['340201', 1]], 'Traumatología', 'Gonalgia derecha con derrame (M25.46)', ['estudio', 'historia']],
      'Tomografía de abdomen y pelvis': ['tac', 'Tomografía de abdomen y pelvis', [['340204', 1]], 'Gastroenterología', 'Dolor abdominal a estudiar (R10.4)', ['historia']],
      'Ecografía abdominal': ['eco_abd', 'Ecografía abdominal', [['180101', 1]], 'Gastroenterología', 'Dolor abdominal recurrente (R10.4)', ['historia']],
      'Videocolonoscopía': ['vcc', 'Videocolonoscopía', [['200302', 1]], 'Gastroenterología', 'Control por antecedentes familiares (Z80.0)', ['historia', 'derivacion']],
      'Cirugía de cataratas': ['cataratas', 'Cirugía de cataratas', [['030204', 1]], 'Oftalmología', 'Catarata senil (H25.9)', ['estudio']],
      'Kinesiología (10 sesiones)': ['kine', 'Kinesiología (10 sesiones)', [['250110', 10]], 'Traumatología', 'Lumbalgia mecánica (M54.5)', ['estudio', 'derivacion']],
      'Prótesis de cadera': ['protesis', 'Prótesis de cadera', [['120501', 1]], 'Traumatología', 'Coxartrosis avanzada (M16.1)', ['estudio', 'historia']],
      'Holter de 24 horas': ['holter', 'Holter de 24 horas', [['170103', 1]], 'Cardiología', 'Arritmia a estudiar (I49.9)', ['estudio']],
      'Ergometría': ['ergometria', 'Ergometría', [['170102', 1]], 'Cardiología', 'Hipertensión arterial en control (I10)', ['historia', 'estudio']],
      'Polisomnografía': ['psg', 'Polisomnografía', [['330201', 1]], 'Neumonología', 'Apneas del sueño a estudiar (G47.3)', ['historia']],
      'Audífonos': ['audifonos', 'Audífonos', [['700110', 1]], 'Otorrinolaringología', 'Hipoacusia bilateral (H90.3)', ['estudio']],
      'Medicamento de alto costo (oncológico)': ['alto_costo', 'Medicamento de alto costo (oncológico)', [['990201', 1]], 'Oncología', 'Tratamiento oncológico en curso (Z51.1)', ['historia', 'estudio']]
    };
    M.CASOS_DEMO.forEach((c) => { if (!CASOS[c[1]]) CASOS[c[1]] = c; });
    // Lo que se observó → lo que falta, exactamente
    const FALTA = {
      'Falta la orden médica firmada y sellada.': ['Orden sin firma del médico', 'Orden sin sello o matrícula'],
      'Falta el informe de la radiografía previa.': ['Falta estudio previo'],
      'La orden tiene más de 30 días: pedí una nueva.': ['Orden vencida (más de 30 días)'],
      'Falta la cantidad de sesiones en la orden.': ['Falta la cantidad de sesiones'],
      'Falta el diagnóstico en la orden.': ['Falta diagnóstico']
    };
    const RECHAZO = { 'La práctica no está cubierta por el plan.': 'Práctica no cubierta por el PMO ni por el plan', 'Superó el tope anual de sesiones del plan.': 'Supera el tope anual de sesiones' };
    const NOTAS_MEDICO = ['Alta complejidad: necesita el visto bueno del Médico Auditor antes de autorizar.', 'El diagnóstico no justifica la práctica pedida: que lo evalúe el Médico Auditor.', 'Repite un estudio hecho hace menos de 6 meses: consultar criterio médico.', 'Medicación de alto costo: requiere el visto bueno médico y el protocolo.'];
    const afiliado = (x) => db.afiliados.find((a) => a.id === x.afiliadoId) || null;
    const prestadorDe = (x) => db.prestadores.find((p) => p.id === x.prestadorId) || null;
    /* Pedidos recientes de la Mesa: que cada tarjeta tenga varios para abrir y probar (las tres empresas y los tres
       canales; sin tomar, tomados por Sofía y por Camila, urgentes, en auditoría médica y observados). Van a personas
       con la credencial activa, sin un caso en Legales y sin otro pedido abierto. */
    const conAbierto = new Set(db.autorizaciones.filter((x) => M.ABIERTAS.includes(x.estado)).map((x) => x.afiliadoId));
    const pool = { care: [], celius: [], myc: [] };
    db.afiliados.filter((a) => a.estado === 'activo' && a.nombre !== 'Convenio' && !conAbierto.has(a.id) && juridico.estadoAfiliado(db, a.id, hoy).nivel === 'ninguno').forEach((a) => {
      const e = prest.empresaAfiliado(db, a);
      cred.miembros(a).forEach((m) => { if (credAlta.coberturaPersona(db, a, m.miembroId, hoy).habilitado) (pool[e] || pool.care).push({ a, m }); });
    });
    // Los titulares primero, y una sola persona por grupo hasta agotar los grupos
    Object.keys(pool).forEach((e) => { pool[e].sort((x, y) => (y.m.titular ? 1 : 0) - (x.m.titular ? 1 : 0)); });
    const usados = new Set();
    const persona = (empresa, familiar) => {
      for (const e of [empresa, 'care', 'celius', 'myc']) {
        const l = pool[e] || [];
        const libre = (x) => !usados.has(x.m.miembroId) && (familiar ? !x.m.titular : true);
        const r = l.find((x) => libre(x) && !usados.has(`g:${x.a.id}`)) || l.find(libre) || (familiar ? l.find((x) => !usados.has(x.m.miembroId)) : null);
        if (r) { usados.add(r.m.miembroId); usados.add(`g:${r.a.id}`); return r; }
      }
      return null;
    };
    const prestadoresDe = (empresa, clave) => {
      const l = db.prestadores.filter((p) => p.tipo !== 'Red de Farmacia' && (!p.unidades || p.unidades.includes(empresa)));
      const nombre = (p) => `${p.nombreFantasia || ''} ${p.razonSocial || ''}`;
      const re = clave === 'laboratorio' ? /laborator/i : /^(rx|mamografia|eco_abd|eco_tir|rmn)$/.test(clave) ? /im[aá]gen|diagn/i : null;
      const ok = re ? l.filter((p) => re.test(nombre(p))) : [];
      return (ok.length ? ok : l)[0] || null;
    };
    let nn = db.autorizaciones.reduce((mx, x) => Math.max(mx, Number(String(x.numero || '').replace(/\D/g, '')) || 0), 0);
    const NUEVOS = [
      { caso: 'laboratorio', estado: 'pendiente', canal: 'app', empresa: 'care', min: 48 },
      { caso: 'rx', estado: 'pendiente', canal: 'web', empresa: 'celius', min: 125, urgente: true },
      { caso: 'mamografia', estado: 'pendiente', canal: 'mail', empresa: 'myc', min: 190 },
      { caso: 'eco_tir', estado: 'pendiente', canal: 'app', empresa: 'care', min: 22 * 60, familiar: true },
      { caso: 'ergometria', estado: 'pendiente', canal: 'mail', empresa: 'celius', min: 26 * 60, urgente: true, toma: 1 },
      { caso: 'holter', estado: 'pendiente', canal: 'web', empresa: 'myc', min: 27 * 60, toma: 1 },
      { caso: 'especialista', estado: 'pendiente', canal: 'app', empresa: 'care', min: 29 * 60, toma: 0 },
      { caso: 'kine', estado: 'pendiente', canal: 'web', empresa: 'celius', min: 31 * 60 },
      { caso: 'rmn', estado: 'en_auditoria', canal: 'web', empresa: 'myc', min: 44 * 60, auditora: 0 },
      { caso: 'psico', estado: 'en_auditoria', canal: 'mail', empresa: 'care', min: 50 * 60, auditora: 1, familiar: true },
      { caso: 'fono', estado: 'observada', canal: 'app', empresa: 'myc', min: 70 * 60, auditora: 1, observacion: 'Falta la cantidad de sesiones en la orden.' },
      { caso: 'laboratorio', estado: 'observada', canal: 'mail', empresa: 'celius', min: 75 * 60, auditora: 0, observacion: 'Falta la orden médica firmada y sellada.' },
      { caso: 'eco_abd', estado: 'observada', canal: 'web', empresa: 'care', min: 96 * 60, auditora: 1, observacion: 'Falta el diagnóstico en la orden.' }
    ];
    NUEVOS.forEach((o) => {
      const sel = persona(o.empresa, o.familiar);
      if (!sel) return;
      const c = M.CASOS_DEMO.find((x) => x[0] === o.caso);
      const empresa = prest.empresaAfiliado(db, sel.a);
      const pr = prestadoresDe(empresa, o.caso);
      const en = iso(Math.max(inicioDia - 5 * 86400000, ahora - (o.min + ent(0, 9)) * 60000));
      db.autorizaciones.push({
        id: id('aut'), numero: `AUT-${String(++nn).padStart(6, '0')}`, afiliadoId: sel.a.id, miembroId: sel.m.miembroId, beneficiario: sel.m.titular ? `${sel.a.nombre} ${sel.a.apellido}` : sel.m.nombre,
        practica: c[1], codigo: c[2].map((x) => x[0]).join(', '), prestadorId: pr ? pr.id : null, origen: o.canal, urgente: !!o.urgente, estado: o.estado, solicitadaEn: en, resueltaEn: null,
        vence: null, observacion: o.observacion || '', observacionAfiliado: '', adjuntos: [], historial: [{ estado: 'pendiente', en, por: 'App del afiliado' }], creadoEn: en,
        _canal: o.canal, _toma: o.toma, _auditora: o.auditora
      });
    });

    // Ningún pedido entra «en el futuro»: los de hoy a una hora que todavía no llegó pasan a un rato antes de ahora
    db.autorizaciones.forEach((x) => {
      if (!(Date.parse(x.solicitadaEn) > ahora - 15 * 60000)) return;
      const antes = x.solicitadaEn;
      const nuevo = iso(Math.max(inicioDia + 60000, ahora - ent(25, 170) * 60000));
      (x.historial || []).forEach((h) => { if (h.en === antes) h.en = nuevo; });
      if (x.creadoEn === antes) x.creadoEn = nuevo;
      x.solicitadaEn = nuevo;
    });
    const lista = db.autorizaciones.slice().sort((a, b) => String(a.solicitadaEn).localeCompare(String(b.solicitadaEn)));
    let turno = 0;
    // Cada práctica ambulatoria, con un prestador de la empresa que la hace (laboratorio, imágenes, rehabilitación, consultorios)
    const RUBROS = [
      [/laborator|an[aá]lisis/i, /laborator|an[aá]lisis cl[ií]nicos|bioqu[ií]mica/i],
      [/resonancia|tomograf/i, /alta complejidad en im[aá]genes/i],
      [/radiograf|mamograf|ecograf|densitometr/i, /im[aá]gen|rayos|radiolog/i],
      [/kinesio|fonoaudio|rehabilit/i, /rehabilitaci[oó]n/i],
      [/ergometr|holter|electrocardio|ecocardio/i, /policl[ií]nico|centro m[eé]dico/i],
      [/psico|consulta|especialista/i, /consultorios|centro m[eé]dico|policl[ií]nico/i]
    ];
    const usoRubro = {};
    const acomodarPrestador = (x, empresa) => {
      const i = RUBROS.findIndex(([re]) => re.test(x.practica || ''));
      if (i < 0) return;
      const nombreP = (p) => `${p.nombreFantasia || ''} ${p.razonSocial || ''}`;
      const cubre = (p) => p && p.estado !== 'Baja' && (!p.unidades || p.unidades.includes(empresa));
      const actual = db.prestadores.find((p) => p.id === x.prestadorId);
      if (cubre(actual) && RUBROS[i][1].test(nombreP(actual))) return;
      const l = db.prestadores.filter((p) => cubre(p) && RUBROS[i][1].test(nombreP(p)));
      if (!l.length) return;
      usoRubro[i] = (usoRubro[i] || 0) + 1;
      x.prestadorId = l[(usoRubro[i] - 1) % l.length].id;
    };

    lista.forEach((x) => {
      const a = afiliado(x);
      const empresa = a ? prest.empresaAfiliado(db, a) : 'care';
      const plan = a ? cred.plan(db, a) : null;
      const m = a ? (cred.miembros(a).find((y) => y.miembroId === x.miembroId) || cred.miembros(a)[0]) : null;
      const caso = CASOS[x.practica] || [`otro_${x.id}`, x.practica, [[String(x.codigo || '').replace(/\D/g, '').slice(0, 6) || 'S/C', 1]], 'Clínica médica', x.diagnostico || 'A evaluar por el especialista', ['historia']];
      const derivada = x.area === 'Internaciones';
      if (!derivada && !(x.area !== 'Legales' && intern && intern.requiereInternacion(x))) acomodarPrestador(x, empresa);
      // Canal de ingreso: lo que mandó un prestador entra por la casilla; los pedidos del afiliado, por la App, la web o el mail
      const canal = x._canal || (x.origen === 'prestador' ? 'mail' : ['mostrador', 'telefono'].includes(x.origen) ? 'app' : (() => { const r = rnd(); return r < 0.55 ? 'app' : r < 0.8 ? 'web' : 'mail'; })());
      const email = (a && a.email) || (a ? `${sinTildes(a.nombre)}.${sinTildes(a.apellido)}@correo-demo.com.ar` : 'afiliado@correo-demo.com.ar');
      const observada = x.estado === 'observada' ? (FALTA[x.observacion] || ['Falta diagnóstico']) : null;
      const dia = fechas.dia(x.solicitadaEn);
      const ej = M.datosEjemplo({
        caso, canal, empresa, paciente: x.beneficiario, dni: miles(m ? m.dni : ''), cobertura: `${prest.nombreEmpresa(empresa)} · ${plan ? plan.nombre : ''}`, fecha: dia,
        fechaOrden: observada && observada.includes('Orden vencida (más de 30 días)') ? fechas.sumarDias(dia, -45) : fechas.sumarDias(dia, -ent(0, 6)), rnd, emailAfiliado: email,
        sinFirma: !!(observada && observada.includes('Orden sin firma del médico')), sinEstudio: !!(observada && observada.includes('Falta estudio previo'))
      });
      if (x.origen === 'prestador') {
        const p = prestadorDe(x);
        ej.ingreso.remitente = `autorizaciones@${sinTildes(p ? (p.nombreFantasia || p.razonSocial) : 'prestador').slice(0, 24) || 'prestador'}-demo.com.ar`;
        ej.ingreso.asunto = `Solicitud de autorización: ${x.practica} — ${x.beneficiario}`;
        ej.documentacion.forEach((d) => { if (d.tipo === 'orden') d.origen = 'medico'; });
      }
      Object.assign(x, { empresa, ingreso: ej.ingreso, documentacion: ej.documentacion, medicoSolicitante: x.medicoSolicitante || ej.medicoSolicitante });
      if (!x.practicas) x.practicas = ej.practicas;
      if (!x.diagnostico) x.diagnostico = ej.diagnostico;
      const orden = ej.documentacion.find((d) => d.tipo === 'orden');
      if (observada && observada.includes('Falta diagnóstico')) { x.diagnostico = 'La orden no trae diagnóstico (se pidió al médico)'; if (orden) orden.datos.diagnostico = ''; }
      if (observada && observada.includes('Falta la cantidad de sesiones') && orden) orden.datos.lineas = orden.datos.lineas.map((l) => l.replace(/ x \d+$/, ''));
      x.codigo = x.practicas.map((p) => p.codigo).join(', ');
      const ingreso = { estado: 'pendiente', en: x.solicitadaEn, por: canal === 'mail' ? `Casilla de autorizaciones (${ej.ingreso.remitente})` : canal === 'web' ? 'Portal web' : x.origen === 'mostrador' ? 'Mostrador (en nombre del afiliado)' : x.origen === 'telefono' ? 'Asistente telefónico' : 'App del afiliado' };
      const reqInt = x.area !== 'Legales' && intern && intern.requiereInternacion(x);
      if (derivada || (reqInt && x.estado === 'pendiente')) {
        // Los derivados siguen su circuito (Internaciones); los de internación sin tomar esperan que alguien los derive
        x.historial = [ingreso].concat((x.historial || []).slice(1));
        return;
      }
      const yo = x._auditora != null ? AUD[x._auditora] : AUD[(turno++ + ent(0, 1)) % 2];
      const tomaMax = Math.max(Date.parse(x.solicitadaEn) + 60000, ahora - 2 * 60000);
      if (x.estado === 'pendiente') { x.historial = [ingreso]; return; }
      let tomadaEn = mas(x.solicitadaEn, ent(6, 95));
      if (Date.parse(tomadaEn) > tomaMax) tomadaEn = iso(tomaMax);
      const toma = { estado: 'pendiente', en: tomadaEn, por: yo.nombre, porId: yo.id, accion: 'toma', nota: `En atención por ${yo.nombre}.` };
      if (x.estado === 'en_auditoria') {
        let derivadaEn = mas(tomadaEn, ent(8, 50));
        if (Date.parse(derivadaEn) > ahora - 60000) derivadaEn = iso(Math.max(Date.parse(tomadaEn) + 30000, ahora - 60000));
        const nota = reqInt ? 'Requiere cirugía: el Médico Auditor revisa la indicación antes de derivarla a Internaciones y cirugías.' : pick(NOTAS_MEDICO);
        Object.assign(x, { toma: { porId: yo.id, por: yo.nombre, en: tomadaEn }, auditoriaMedica: { derivadaEn, por: yo.nombre, porId: yo.id, nota } });
        x.historial = [ingreso, toma, { estado: 'en_auditoria', en: derivadaEn, por: yo.nombre, porId: yo.id, tomadaEn, decision: 'auditoria_medica', accion: 'deriva_medico', motivo: nota, nota: 'Necesita el visto bueno del Médico Auditor.' }];
        return;
      }
      if (reqInt && ['aprobada', 'rechazada'].includes(x.estado)) {
        let derivadaEn = mas(tomadaEn, ent(5, 40));
        let fin = x.resueltaEn || mas(derivadaEn, ent(600, 2800));
        if (Date.parse(fin) <= Date.parse(derivadaEn) + 30 * 60000) fin = mas(derivadaEn, ent(240, 1400));
        if (Date.parse(fin) > ahora - 60000) { fin = iso(ahora - 60000); if (Date.parse(derivadaEn) >= Date.parse(fin)) derivadaEn = iso(Math.max(Date.parse(tomadaEn) + 30000, Date.parse(fin) - 60000)); }
        const aprobada = x.estado === 'aprobada';
        Object.assign(x, { area: 'Internaciones', resueltaEn: fin, toma: null });
        x.historial = [ingreso, toma,
          { estado: 'pendiente', en: derivadaEn, por: yo.nombre, porId: yo.id, accion: 'deriva_int', nota: 'Requiere internación o cirugía: derivada a Internaciones y cirugías.' },
          { estado: x.estado, en: fin, por: 'Internaciones y cirugías', nota: aprobada ? 'Cirugía programada con el prestador: autorización aprobada.' : `Rechazada: ${x.observacion || 'no corresponde la cobertura.'}` }];
        return;
      }
      // Resueltos y observados: la resolución queda después de la toma (y nunca en el futuro)
      let resueltaEn = x.resueltaEn || x.observadaEn || mas(tomadaEn, ent(20, 240));
      if (Date.parse(resueltaEn) <= Date.parse(tomadaEn) + 5 * 60000) resueltaEn = mas(tomadaEn, ent(12, 180));
      if (Date.parse(resueltaEn) > ahora - 60000) resueltaEn = iso(Math.max(Date.parse(tomadaEn) + 60000, ahora - 60000));
      const envio = M.envioPorCanal(x, resueltaEn);
      const paso = { en: resueltaEn, por: yo.nombre, porId: yo.id, tomadaEn };
      if (x.estado === 'observada') {
        x.observacion = `Pedido observado: ${observada.join(' · ')}.`;
        Object.assign(x, { pedidos: observada, observadaEn: resueltaEn, resueltaEn: null, vence: null, aviso: envio, toma: { porId: yo.id, por: yo.nombre, en: tomadaEn } });
        x.historial = [ingreso, toma, Object.assign({ estado: 'observada', decision: 'observar', accion: 'observa', motivo: observada.join(' · '), nota: `${envio.destino}.` }, paso)];
        return;
      }
      if (x.estado === 'aprobada') {
        const hoyRes = fechas.dia(resueltaEn);
        const vence = fechas.sumarDias(hoyRes, M.VIGENCIA_BONO_DIAS);
        const codigo = M.bonoNuevo(db, empresa, hoyRes, rnd);
        Object.assign(x, {
          resueltaEn, resolvio: 'humano', vence, observacion: '', pedidos: [], bono: { codigo, vence, emitidoEn: resueltaEn, vigenciaDias: M.VIGENCIA_BONO_DIAS }, aviso: envio,
          resolucion: { decision: 'autorizar', nombre: 'Autorizada', por: yo.nombre, porId: yo.id, tomadaEn, resueltaEn, motivo: '', bono: codigo, vence, envio, vistoBueno: '' }
        });
        x.historial = [ingreso, toma, Object.assign({ estado: 'aprobada', decision: 'autorizar', accion: 'resuelve', nota: `Bono ${codigo} vigente hasta el ${vence.split('-').reverse().join('/')}. ${envio.destino}.` }, paso)];
        return;
      }
      if (x.estado === 'rechazada') {
        const motivo = RECHAZO[x.observacion] || 'Práctica no cubierta por el PMO ni por el plan';
        Object.assign(x, {
          resueltaEn, resolvio: 'humano', motivoRechazo: motivo, observacion: `${motivo}.`, pedidos: [], aviso: envio,
          resolucion: { decision: 'rechazar', nombre: 'Rechazada', por: yo.nombre, porId: yo.id, tomadaEn, resueltaEn, motivo, detalle: '', envio, bono: null, vence: null }
        });
        x.historial = [ingreso, toma, Object.assign({ estado: 'rechazada', decision: 'rechazar', accion: 'resuelve', motivo, nota: `${envio.destino}.` }, paso)];
      }
    });

    /* Abiertos: sin tomar, tomados por Sofía y tomados por Camila (la compañera ve el candado) */
    const ambulatorios = () => db.autorizaciones.filter((x) => x.area !== 'Internaciones' && x.area !== 'Legales' && !(intern && intern.requiereInternacion(x)));
    const pendientes = ambulatorios().filter((x) => x.estado === 'pendiente' && Date.parse(x.solicitadaEn) < ahora - 20 * 60000).sort((a, b) => String(a.solicitadaEn).localeCompare(String(b.solicitadaEn)));
    const tomar = (x, yo, min) => {
      let en = mas(x.solicitadaEn, min);
      if (Date.parse(en) > ahora - 3 * 60000) en = iso(Math.max(Date.parse(x.solicitadaEn) + 60000, ahora - 3 * 60000));
      x.toma = { porId: yo.id, por: yo.nombre, en };
      x.historial = (x.historial || []).concat([{ estado: 'pendiente', en, por: yo.nombre, porId: yo.id, accion: 'toma', nota: `En atención por ${yo.nombre}.` }]);
    };
    const marcados = pendientes.filter((x) => x._toma != null);
    if (marcados.length) marcados.forEach((x) => tomar(x, AUD[x._toma], ent(10, 40)));
    else { pendientes.slice(0, 2).forEach((x) => tomar(x, AUD[1], ent(10, 40))); pendientes.slice(2, 3).forEach((x) => tomar(x, AUD[0], ent(10, 40))); }

    /* Urgentes abiertas: al menos dos */
    const abiertos = ambulatorios().filter((x) => M.ABIERTAS.includes(x.estado));
    const urgentes = abiertos.filter((x) => x.urgente).length;
    abiertos.filter((x) => !x.urgente && !x.toma && x.estado === 'pendiente').slice(0, Math.max(0, 2 - urgentes)).forEach((x) => { x.urgente = true; });

    /* Canal: que cada bandeja abierta muestre App, Mail y Web */
    ['pendiente', 'observada', 'en_auditoria'].forEach((estado) => {
      const l = abiertos.filter((x) => x.estado === estado && x.origen !== 'prestador');
      ['mail', 'web'].forEach((c, k) => {
        if (l.some((x) => M.canalDe(x) === c) || !l[k + 1]) return;
        const x = l[k + 1];
        const a = afiliado(x);
        const email = (a && a.email) || 'afiliado@correo-demo.com.ar';
        const empresa = x.empresa;
        x.ingreso = c === 'mail'
          ? { canal: 'mail', casilla: M.CASILLAS_DEMO[empresa] || M.CASILLAS_DEMO.care, remitente: email, asunto: `Pedido de autorización: ${x.practica} — ${x.beneficiario}`, adjuntos: (x.documentacion || []).length }
          : { canal: 'web', portal: M.PORTALES_DEMO[empresa] || M.PORTALES_DEMO.care, email, formulario: 'Formulario «Pedir una autorización»' };
        if (x.historial && x.historial[0]) x.historial[0].por = c === 'mail' ? `Casilla de autorizaciones (${email})` : 'Portal web';
        if (x.aviso) x.aviso = M.envioPorCanal(x, x.aviso.en);
      });
    });

    /* Topes de kinesiología: un consumo previo dentro del tope y otro que se pasa */
    const anio = String(hoy).slice(0, 4);
    const enElAnio = (dias) => { const d = fechas.sumarDias(hoy, -dias); return d.slice(0, 4) === anio ? d : `${anio}-01-01`; };
    const antesDeAhora = (dia, hhmm, margen) => iso(Math.min(Date.parse(`${dia}T${hhmm}:00.000Z`), ahora - margen * 60000));
    let n = db.autorizaciones.reduce((mx, x) => Math.max(mx, Number(String(x.numero || '').replace(/\D/g, '')) || 0), 0);
    const kinePrevia = (x, sesiones, dias, yo) => {
      const resueltaDia = enElAnio(dias);
      const solicitadaEn = antesDeAhora(resueltaDia, '12:20', 90);
      const tomadaEn = antesDeAhora(resueltaDia, '13:05', 60);
      const resueltaEn = antesDeAhora(resueltaDia, '13:40', 30);
      const vence = fechas.sumarDias(resueltaDia, M.VIGENCIA_BONO_DIAS);
      const empresa = x.empresa || 'care';
      const codigo = M.bonoNuevo(db, empresa, resueltaDia, rnd);
      const prev = {
        id: id('aut'), numero: `AUT-${String(++n).padStart(6, '0')}`, afiliadoId: x.afiliadoId, miembroId: x.miembroId, beneficiario: x.beneficiario,
        practica: `Kinesiología (${sesiones} sesiones)`, codigo: '250110', practicas: [{ codigo: '250110', nombre: 'Kinesiología · sesión de rehabilitación', cantidad: sesiones }],
        prestadorId: x.prestadorId || null, origen: 'app', urgente: false, estado: 'aprobada', solicitadaEn, resueltaEn, vence, observacion: '', observacionAfiliado: '', adjuntos: [], empresa,
        medicoSolicitante: x.medicoSolicitante, diagnostico: 'Lumbalgia mecánica (M54.5)', creadoEn: solicitadaEn
      };
      const ej = M.datosEjemplo({ caso: CASOS['Kinesiología (10 sesiones)'], canal: 'app', empresa, paciente: x.beneficiario, dni: '', cobertura: prest.nombreEmpresa(empresa), fecha: resueltaDia, rnd });
      prev.ingreso = ej.ingreso;
      prev.documentacion = ej.documentacion;
      const envio = M.envioPorCanal(prev, resueltaEn);
      Object.assign(prev, {
        resolvio: 'humano', bono: { codigo, vence, emitidoEn: resueltaEn, vigenciaDias: M.VIGENCIA_BONO_DIAS }, aviso: envio,
        resolucion: { decision: 'autorizar', nombre: 'Autorizada', por: yo.nombre, porId: yo.id, tomadaEn, resueltaEn, motivo: '', bono: codigo, vence, envio, vistoBueno: '' },
        historial: [{ estado: 'pendiente', en: solicitadaEn, por: 'App del afiliado' }, { estado: 'pendiente', en: tomadaEn, por: yo.nombre, porId: yo.id, accion: 'toma', nota: `En atención por ${yo.nombre}.` },
          { estado: 'aprobada', en: resueltaEn, por: yo.nombre, porId: yo.id, tomadaEn, decision: 'autorizar', accion: 'resuelve', nota: `Bono ${codigo} vigente hasta el ${vence.split('-').reverse().join('/')}. ${envio.destino}.` }]
      });
      db.autorizaciones.push(prev);
    };
    const kineAbiertas = ambulatorios().filter((x) => M.ABIERTAS.includes(x.estado) && /kinesi/i.test(x.practica));
    const completar = (x, usadas, dias, yo) => { const c = M.consumo(db, x, hoy); const falta = usadas - (c ? c.usadas : 0); if (falta > 0) kinePrevia(x, falta, dias, yo); };
    const joaquin = kineAbiertas.find((x) => /Joaquín Ponce/.test(x.beneficiario)) || kineAbiertas[0];
    if (joaquin) completar(joaquin, 10, 40, AUD[0]);
    const otra = kineAbiertas.find((x) => x !== joaquin && x.miembroId !== (joaquin && joaquin.miembroId) && (M.consumo(db, x, hoy) || { usadas: 0 }).usadas <= 20);
    if (otra) completar(otra, 20, 75, AUD[1]);
    db.autorizaciones.forEach((x) => { delete x._canal; delete x._toma; delete x._auditora; });
  }

  /* ---------- Comparador entre empresas: lo que cada empresa negoció aparte con prestadores compartidos ----------
     Listas propias de una empresa (con «unidad») sobre la lista general del prestador: el mismo prestador cobra
     distinto a Care Salud, Celius y MyC en consultas, radiografías, laboratorios, ecografías, kinesiología,
     resonancias, mamografías y días de internación. Hay casos en negociación y dos ya equiparados (la empresa más
     cara bajó al mejor valor del grupo). Los días de internación del sanatorio suman su consumo mensual por código. */
  function comparadorDemo(db, { hoy, semilla, id, ts, actual }) {
    if (!Array.isArray(db.renegociaciones)) db.renegociaciones = [];
    const rnd = rng(semilla + 131);
    const EMP = ['care', 'celius', 'myc'];
    const NOMBRE = { care: 'Care Salud', celius: 'Celius', myc: 'MyC' };
    const POR = 'Prestadores y convenios (demo)';
    const r10 = (v) => Math.round(v / 10) * 10;
    const vigente = (c) => ['vigente', 'por vencer', 'renovado'].includes(prest.estadoContrato(c, hoy));
    const conConvenio = (p) => {
      const con = new Set();
      db.contratosPrest.filter((c) => c.prestadorId === p.id && vigente(c)).forEach((c) => (c.unidad ? [prest.idEmpresa(c.unidad)] : prest.unidadesDe(p)).forEach((e) => con.add(e)));
      return EMP.filter((e) => con.has(e));
    };
    const usados = new Set();
    /** El primer prestador compartido que cumple: zona, nombre, códigos con valor y empresas con convenio. */
    const elegir = ({ codigo, zona, nombre, codigos = [], empresas = EMP }) => db.prestadores.find((p) => !p.directorio && p.estado !== 'Baja' && !usados.has(p.id)
      && (!codigo || p.codigo === codigo) && (!zona || prest.zonaDe(p) === zona) && (!nombre || nombre.test(p.nombreFantasia || p.razonSocial || ''))
      && codigos.every((c) => prest.valorVigente(db, p.id, c, hoy)) && empresas.every((e) => conConvenio(p).includes(e)));
    const dmy = (iso) => iso.split('-').reverse().join('/');
    const pesos = (n) => `$ ${Math.round(n).toLocaleString('es-AR')}`;
    const CASOS = [
      // El sanatorio: días de internación y consulta; MyC ya equiparó la unidad coronaria y Care Salud negocia el día de internación clínica
      { elegir: { codigo: 'PR-0001', codigos: ['M001', 'M002', 'M003', '42.01.01'] }, sube: { care: { M001: 11.8, M002: 9.2 }, myc: { M001: 6.4, '42.01.01': 14.3 } }, equiparado: { myc: { M003: 7.1 } }, negociacion: ['M001'] },
      // Un laboratorio con las tres empresas: Celius paga el mejor valor del hemograma
      { elegir: { nombre: /^(Laboratorio|Análisis|Bioquímica)/, codigos: ['66.01.01'] }, sube: { care: { '66.01.01': 31.8 }, myc: { '66.01.01': 22.4 } } },
      { elegir: { zona: 'Zona Sur', nombre: /Imágenes|Diagnóstico|Radiol/, codigos: ['32.01.01', '34.02.01', '36.01.01'] }, sube: { care: { '32.01.01': 14.2 }, myc: { '34.02.01': 21.1 }, celius: { '36.01.01': 9.4 } } },
      { elegir: { zona: 'Zona Sur', nombre: /Sanatorio/, codigos: ['42.01.01', '66.01.01'] }, sube: { care: { '42.01.01': 10.5 }, myc: { '66.01.01': 16.2 } } },
      { elegir: { zona: 'Zona Oeste', nombre: /Clínica|Policlínico|Centro Médico/, codigos: ['42.01.01', '25.01.01'] }, sube: { celius: { '42.01.01': 12.1 }, care: { '25.01.01': 18.4 } } },
      { elegir: { zona: 'Zona Oeste', nombre: /Laboratorio|Análisis|Bioquímica/, codigos: ['66.01.01'] }, sube: { care: { '66.01.01': 9.3 } }, negociacion: ['66.01.01'] },
      { elegir: { zona: 'Zona Oeste', nombre: /Imágenes|Diagnóstico|Radiol/, codigos: ['32.01.01'] }, equiparado: { celius: { '32.01.01': 10.3 } } },
      { elegir: { zona: 'Zona Norte', nombre: /Imágenes|Diagnóstico|Resonancia/, codigos: ['34.04.01', '36.01.01'] }, sube: { care: { '34.04.01': 11.2 }, myc: { '36.01.01': 19.3 } } },
      { elegir: { zona: 'Zona Norte', nombre: /Laboratorio|Análisis|Bioquímica/, codigos: ['66.01.01'] }, sube: { celius: { '66.01.01': 13.4 } } },
      { elegir: { zona: 'CABA', nombre: /Centro Médico|Instituto Médico|Consultorios/, codigos: ['42.01.01', '17.01.01'] }, sube: { myc: { '42.01.01': 16.5 }, care: { '17.01.01': 12.2 } } },
      { elegir: { codigo: 'PR-0005', codigos: ['34.02.01', '34.04.01'] }, sube: { care: { '34.02.01': 8.1 }, myc: { '34.04.01': 15.2 } }, negociacion: ['34.04.01'] },
      { elegir: { codigo: 'PR-0004', codigos: ['66.01.01'], empresas: ['care', 'myc'] }, sube: { myc: { '66.01.01': 18.6 } } },
      { elegir: { zona: 'Interior', nombre: /Sanatorio|Clínica|Policlínico/, codigos: ['42.01.01'], empresas: ['care', 'myc'] }, sube: { care: { '42.01.01': 8.4 } } }
    ];
    CASOS.forEach((caso) => {
      // Con las tres empresas (salvo que el caso diga otras): siempre queda una que paga la lista general, el mejor valor
      const p = elegir(Object.assign({}, caso.elegir, { empresas: caso.elegir.empresas || EMP }));
      if (!p) return;
      usados.add(p.id);
      const empresas = conConvenio(p);
      EMP.filter((e) => empresas.includes(e) && ((caso.sube && caso.sube[e]) || (caso.equiparado && caso.equiparado[e]))).forEach((e) => {
        const sube = (caso.sube && caso.sube[e]) || {};
        const equip = (caso.equiparado && caso.equiparado[e]) || {};
        const codigos = Object.keys(sube).concat(Object.keys(equip));
        const generales = codigos.map((c) => prest.valorVigente(db, p.id, c, hoy)).filter(Boolean);
        if (generales.length !== codigos.length) return;
        // La lista propia rige desde la última actualización de la lista general (se negoció junto con ella)
        const desde = generales.map((g) => g.lista.vigenciaDesde).sort().pop();
        const item = (c, valor) => { const g = prest.valorVigente(db, p.id, c, hoy); return Object.assign({}, g.item, { valor }); };
        const base = { prestadorId: p.id, unidad: e, grupo: `Valores propios · ${NOMBRE[e]}`, estado: 'aprobada', documentoId: null, origen: 'manual', conIA: false, confianza: 'alta', aprobadaPor: 'prestaciones', creadoEn: ts, comparativo: null };
        if (Object.keys(equip).length) {
          // Antes de equiparar: pagaba más; desde la última actualización paga lo mismo que el mejor valor del grupo
          const antes = fechas.sumarDias(desde, -1);
          const desdeV1 = `${fechas.sumarMeses(desde.slice(0, 7), -6)}-01`;
          const itemsV1 = codigos.map((c) => { const g = prest.valorVigente(db, p.id, c, antes) || prest.valorVigente(db, p.id, c, hoy); const pct = sube[c] != null ? sube[c] : equip[c]; return Object.assign({}, g.item, { valor: r10(g.valor * (1 + pct / 100)) }); });
          db.listasValores.push(Object.assign({ id: id('lst'), version: 1, vigenciaDesde: desdeV1, vigenciaHasta: antes, items: itemsV1, aprobadaEn: `${desdeV1}T12:00:00.000Z`, observaciones: `Valores que ${NOMBRE[e]} negoció aparte de la lista general del prestador.` }, base));
          db.listasValores.push(Object.assign({ id: id('lst'), version: 2, vigenciaDesde: desde, vigenciaHasta: null, items: codigos.map((c) => { const g = prest.valorVigente(db, p.id, c, hoy); return item(c, sube[c] != null ? r10(g.valor * (1 + sube[c] / 100)) : g.valor); }), aprobadaEn: `${desde}T12:00:00.000Z`, observaciones: `Equiparación: ${Object.keys(equip).map((c) => prest.valorVigente(db, p.id, c, hoy).item.descripcion).join(', ')} al mejor valor del grupo.` }, base));
          Object.keys(equip).forEach((c) => {
            const g = prest.valorVigente(db, p.id, c, hoy);
            const previo = itemsV1.find((x) => x.codigo === c);
            const pedido = fechas.sumarDias(desde, -34);
            db.renegociaciones.push({ id: id('rng'), prestadorId: p.id, codigo: c, descripcion: g.item.descripcion, estado: 'equiparado', actualizadoPor: POR, actualizadoEn: `${desde}T13:00:00.000Z`, creadoEn: `${pedido}T15:10:00.000Z`,
              historial: [
                { estado: 'negociacion', por: POR, en: `${pedido}T15:10:00.000Z`, nota: `Se le pidió al prestador que ${NOMBRE[e]} pague lo mismo que el resto del grupo (pagaba ${pesos(previo.valor)}, +${String(equip[c]).replace('.', ',')} %).` },
                { estado: 'equiparado', por: POR, en: `${desde}T13:00:00.000Z`, nota: `Acordado: desde el ${dmy(desde)} ${NOMBRE[e]} paga ${pesos(g.valor)}, el mejor valor del grupo.` }
              ] });
          });
        } else {
          db.listasValores.push(Object.assign({ id: id('lst'), version: 1, vigenciaDesde: desde, vigenciaHasta: null, items: codigos.map((c) => { const g = prest.valorVigente(db, p.id, c, hoy); return item(c, r10(g.valor * (1 + sube[c] / 100))); }), aprobadaEn: `${desde}T12:00:00.000Z`, observaciones: `Valores que ${NOMBRE[e]} negoció aparte de la lista general del prestador.` }, base));
        }
      });
      (caso.negociacion || []).forEach((c, k) => {
        const g = prest.valorVigente(db, p.id, c, hoy);
        if (!g) return;
        const en = `${fechas.sumarDias(hoy, -(6 + k * 5))}T14:${String(20 + k).padStart(2, '0')}:00.000Z`;
        db.renegociaciones.push({ id: id('rng'), prestadorId: p.id, codigo: c, descripcion: g.item.descripcion, estado: 'negociacion', actualizadoPor: POR, actualizadoEn: en, creadoEn: en,
          historial: [{ estado: 'negociacion', por: POR, en, nota: 'Se le mandó al prestador la propuesta de equiparación; espera respuesta.' }] });
      });
    });

    // Días de internación del sanatorio por mes (para el volumen del comparador; el Buscador por zona no los lee)
    const sanatorio = db.prestadores.find((p) => p.codigo === 'PR-0001');
    if (!sanatorio) return;
    const PESO = { care: 0.62, celius: 0.22, myc: 0.16 };
    const unidades = conConvenio(sanatorio);
    const reparto = (cant) => {
      const tot = unidades.reduce((s, e) => s + PESO[e], 0);
      const crudo = unidades.map((e) => ({ e, x: (cant * PESO[e]) / tot }));
      const out = {};
      let asignado = 0;
      crudo.forEach((c) => { out[c.e] = Math.floor(c.x); asignado += out[c.e]; });
      crudo.sort((a, b) => (b.x - Math.floor(b.x)) - (a.x - Math.floor(a.x))).forEach((c) => { if (asignado < cant) { out[c.e] += 1; asignado += 1; } });
      return out;
    };
    const diaHoy = Number(hoy.slice(8, 10));
    const diasMes = Number(fechas.ultimoDia(actual).slice(8, 10));
    const DIAS = { M001: 148, M002: 41, M003: 17 };
    fechas.rango(fechas.sumarMeses(actual, -12), actual).forEach((periodo) => {
      Object.keys(DIAS).forEach((c) => {
        const mes = Number(periodo.slice(5, 7));
        let cant = DIAS[c] * (mes >= 6 && mes <= 8 ? 1.12 : mes === 1 ? 0.86 : 1) * (0.92 + rnd() * 0.16);
        if (periodo === actual) cant *= diaHoy / diasMes;
        cant = Math.round(cant);
        const v = prest.valorVigente(db, sanatorio.id, c, `${periodo}-15`);
        if (cant < 1 || !v) return;
        db.consumosPrest.push({ id: id('cns'), periodo, prestadorId: sanatorio.id, practica: 'internacion', codigo: c, cantidad: cant, importe: Math.round(cant * v.valor), porUnidad: reparto(cant), origen: 'historico' });
      });
    });
  }

  /* ---------- Legales: expedientes y buzón de notificaciones ----------
     Un amparo con medida cautelar (afiliado bloqueado), un amparo en trámite,
     un juicio laboral, una causa penal, una demanda por mala praxis, un reclamo
     ante la Superintendencia y uno cerrado; y el buzón con lo detectado solo. */
  function juridicoDemo(db, { hoy, id, ts }) {
    const J = juridico;
    const emp = (db.config.empresa || {}).nombre || 'la empresa';
    const activos = db.afiliados.filter((a) => a.estado === 'activo' && !a.empresa && a.nombre !== 'Convenio' && a.dni);
    if (activos.length < 52) return;
    const conHijos = activos.filter((a) => (a.integrantes || []).some((x) => x.vinculo === 'Hijo/a'));
    const [A1, A2] = [conHijos[2] || activos[19], conHijos[5] || activos[51]];
    const resto = activos.filter((a) => a !== A1 && a !== A2);
    const [A3, A4, A5, A6, A7] = [resto[27], resto[11], resto[35], resto[43], resto[3]];
    const prestador = (txt) => db.prestadores.find((p) => (p.nombreFantasia || p.razonSocial || '').includes(txt)) || {};
    const sanatorio = prestador('Sanatorio del Parque');
    const clinica = prestador('Clínica San Martín');
    const exEmpleado = db.personal.find((p) => p.egreso) || db.personal[db.personal.length - 1];
    const d = (n) => fechas.sumarDias(hoy, n);
    const nom = (a) => `${a.apellido}, ${a.nombre}`;
    const hijo = (a) => (a.integrantes || []).find((x) => x.vinculo === 'Hijo/a') || {};
    const usuario = 'Dra. Legales (demo)';
    const exp = (o) => { const e = Object.assign({ id: id('exp'), numero: '', fuero: '', juzgado: '', estado: 'En trámite', objeto: '', medida: { tipo: 'alerta', desde: '', hasta: '', detalle: '' }, responsable: usuario, montoReclamado: 0, prevision: 'Posible', plazos: [], actuaciones: [], notificacionIds: [], creadoEn: ts }, o); e.plazos = e.plazos.map((p) => Object.assign({ id: id('plz'), cumplido: false }, p)); db.expedientes.push(e); return e; };

    const amparo = exp({
      tipo: 'amparo', estado: 'Con medida cautelar', fechaInicio: d(-24), numero: 'CCF 8.412/2026', fuero: 'Civil y Comercial Federal', juzgado: 'Juzgado Civil y Comercial Federal N.º 7 · Secretaría 13',
      caratula: `${nom(A1)} en representación de su hijo menor c/ ${emp} s/ amparo de salud`,
      partes: { afiliadoId: A1.id, miembroId: hijo(A1).id || A1.id, prestadorId: null, personalId: null, contraparte: nom(A1), abogadoContraparte: 'Martina Sosa' },
      objeto: 'Cobertura integral de las prestaciones por discapacidad (Ley 24.901): terapia ocupacional, fonoaudiología y acompañante terapéutico.',
      medida: { tipo: 'bloqueo', desde: d(-17), hasta: '', detalle: 'Cobertura del 100 % de las terapias por discapacidad del hijo menor y mantener la afiliación y el plan sin cambios.' },
      montoReclamado: 9600000, prevision: 'Probable',
      plazos: [{ fecha: d(3), descripcion: 'Acreditar el cumplimiento de la medida cautelar' }, { fecha: d(9), descripcion: 'Presentar el informe del art. 8 de la Ley 16.986' }, { fecha: d(-12), descripcion: 'Autorizar las terapias del mes', cumplido: true }],
      actuaciones: [
        { fecha: d(-24), tipo: 'Inicio', detalle: 'Cédula electrónica: traslado de la acción de amparo.', por: usuario },
        { fecha: d(-17), tipo: 'Cédula', detalle: 'Se notifica la medida cautelar: cobertura del 100 % y sin cambios en la afiliación.', por: usuario },
        { fecha: d(-12), tipo: 'Escrito', detalle: 'Se acredita la autorización de las terapias del mes.', por: usuario }
      ]
    });
    exp({
      tipo: 'amparo', estado: 'Iniciado', fechaInicio: d(-5), numero: 'CCF 9.077/2026', fuero: 'Civil y Comercial Federal', juzgado: 'Juzgado Civil y Comercial Federal N.º 3 · Secretaría 5',
      caratula: `${nom(A2)} c/ ${emp} s/ amparo de salud`,
      partes: { afiliadoId: A2.id, miembroId: A2.id, prestadorId: null, personalId: null, contraparte: nom(A2), abogadoContraparte: 'Federico Lamas' },
      objeto: 'Cobertura de un medicamento oncológico de alto costo fuera del vademécum del plan.',
      medida: { tipo: 'alerta', desde: d(-5), hasta: '', detalle: 'Pidió medida cautelar: todavía no resuelta.' },
      prevision: 'Posible',
      plazos: [{ fecha: d(4), descripcion: 'Presentar el informe del art. 8 de la Ley 16.986 con la opinión de auditoría médica' }],
      actuaciones: [{ fecha: d(-5), tipo: 'Inicio', detalle: 'Cédula: traslado del amparo y pedido de informe.', por: usuario }, { fecha: d(-3), tipo: 'Escrito', detalle: 'Se pide a Auditoría médica la evaluación del tratamiento.', por: usuario }]
    });
    const laboral = exp({
      tipo: 'laboral', estado: 'En trámite', fechaInicio: d(-120), numero: 'CNT 31.554/2026', fuero: 'Laboral', juzgado: 'Juzgado Nacional de Primera Instancia del Trabajo N.º 45',
      caratula: `${exEmpleado.apellido}, ${exEmpleado.nombre} c/ ${emp} s/ despido`,
      partes: { afiliadoId: null, miembroId: null, prestadorId: null, personalId: exEmpleado.id, contraparte: `${exEmpleado.apellido}, ${exEmpleado.nombre}`, abogadoContraparte: 'Estudio Rinaldi & Asociados' },
      objeto: 'Indemnización por despido, diferencias salariales por comisiones y multas de la Ley 24.013.',
      montoReclamado: 18500000, prevision: 'Posible',
      plazos: [{ fecha: d(12), descripcion: 'Audiencia testimonial (dos testigos de Comercial)' }, { fecha: d(26), descripcion: 'Alegatos' }],
      actuaciones: [{ fecha: d(-120), tipo: 'Inicio', detalle: 'Traslado de la demanda.', por: usuario }, { fecha: d(-105), tipo: 'Escrito', detalle: 'Contestación de la demanda con la documentación del legajo.', por: usuario }, { fecha: d(-40), tipo: 'Audiencia', detalle: 'Audiencia de conciliación sin acuerdo.', por: usuario }]
    });
    const penal = exp({
      tipo: 'penal', estado: 'En trámite', fechaInicio: d(-60), numero: 'CCC 22.019/2026', fuero: 'Criminal y Correccional', juzgado: 'Juzgado Nacional en lo Criminal y Correccional N.º 12',
      caratula: 'N.N. s/ estafa (uso indebido de una credencial de afiliado)',
      partes: { afiliadoId: A3.id, miembroId: A3.id, prestadorId: null, personalId: null, contraparte: 'N.N.' },
      objeto: 'Denuncia por el uso de la credencial del afiliado en prácticas que no realizó. La empresa es querellante y el afiliado, damnificado.',
      prevision: 'Remota',
      plazos: [{ fecha: d(6), descripcion: 'Responder el oficio: historia de validaciones de la credencial' }],
      actuaciones: [{ fecha: d(-60), tipo: 'Inicio', detalle: 'Denuncia penal en la fiscalía.', por: usuario }, { fecha: d(-30), tipo: 'Escrito', detalle: 'Se aportan las validaciones de la credencial (QR y token) de los meses observados.', por: usuario }]
    });
    exp({
      tipo: 'civil', estado: 'En trámite', fechaInicio: d(-210), numero: 'CIV 51.880/2025', fuero: 'Civil', juzgado: 'Juzgado Nacional en lo Civil N.º 21',
      caratula: `${nom(A4)} c/ ${sanatorio.nombreFantasia || 'Sanatorio'} y otro s/ daños y perjuicios`,
      partes: { afiliadoId: A4.id, miembroId: A4.id, prestadorId: sanatorio.id || null, personalId: null, contraparte: nom(A4), abogadoContraparte: 'Paula Echeverría' },
      objeto: 'Daños por una presunta mala praxis en una cirugía programada. La empresa está citada como tercero por ser el financiador.',
      montoReclamado: 45000000, prevision: 'Posible',
      plazos: [{ fecha: d(18), descripcion: 'Pericia médica: proponer consultor técnico' }],
      actuaciones: [{ fecha: d(-210), tipo: 'Inicio', detalle: 'Citación como tercero.', por: usuario }, { fecha: d(-190), tipo: 'Escrito', detalle: 'Contestación: se acompaña el convenio con el prestador y la cláusula de indemnidad.', por: usuario }]
    });
    const sss = exp({
      tipo: 'sss', estado: 'En trámite', fechaInicio: d(-14), numero: 'SSS-RE 104.227', fuero: 'Administrativo', juzgado: 'Superintendencia de Servicios de Salud · Gerencia de Atención al Usuario',
      caratula: `${nom(A5)} · reclamo por demora en una prótesis de cadera`,
      partes: { afiliadoId: A5.id, miembroId: A5.id, prestadorId: null, personalId: null, contraparte: nom(A5) },
      objeto: 'Demora en la autorización de una prótesis de cadera.', prevision: 'Probable',
      plazos: [{ fecha: d(2), descripcion: 'Responder el traslado de la Superintendencia' }],
      actuaciones: [{ fecha: d(-14), tipo: 'Inicio', detalle: 'Traslado del reclamo.', por: usuario }]
    });
    exp({
      tipo: 'consumidor', estado: 'Cerrado', fechaInicio: d(-150), numero: 'COPREC 3.330', fuero: 'Administrativo', juzgado: 'Servicio de Conciliación Previa en las Relaciones de Consumo',
      caratula: `${nom(A7)} · aumento de cuota`, partes: { afiliadoId: A7.id, miembroId: A7.id, prestadorId: null, personalId: null, contraparte: nom(A7) },
      objeto: 'Reclamo por el aumento de la cuota.', prevision: 'Remota',
      actuaciones: [{ fecha: d(-150), tipo: 'Inicio', detalle: 'Citación a audiencia.', por: usuario }, { fecha: d(-120), tipo: 'Acuerdo', detalle: 'Acuerdo: bonificación del 10 % por 3 meses. Se cierra.', por: usuario }]
    });

    // Buzón: cada notificación pasa por la misma detección que el webhook
    const nuevoId = (p) => id(p);
    const notif = (entrada, dias, hora, extra = {}) => {
      const en = `${d(-dias)}T${hora}:00.000Z`;
      const n = J.nuevaNotificacion(db, Object.assign({ recibidaEn: en }, entrada), { nuevoId, ahora: en });
      Object.assign(n, extra);
      if (extra.expedienteId) { const e = db.expedientes.find((x) => x.id === extra.expedienteId); if (e) e.notificacionIds.push(n.id); }
      db.notificacionesLegales.push(n);
      return n;
    };
    notif({ origen: 'cedula', numero: 'CED 26-000418', remitente: 'notificaciones@pjn.gov.ar', asunto: `Cédula electrónica · ${amparo.numero} · medida cautelar`, texto: `Se hace saber que en los autos «${amparo.caratula}» se dictó medida cautelar: se ordena a ${emp} cubrir el 100 % de las terapias por discapacidad y abstenerse de modificar la afiliación. Afiliado N.º ${A1.numero}.` }, 17, '13:05', { estado: 'vinculada', expedienteId: amparo.id, asignadoA: usuario });
    notif({ origen: 'carta_documento', numero: 'CD 912845736', remitente: `${A6.nombre} ${A6.apellido}`, asunto: 'Carta documento · intimación de cobertura', texto: `${A6.nombre} ${A6.apellido}, DNI ${A6.dni}, afiliado/a de ${emp}. Intimo a ustedes para que dentro del plazo de 48 horas autoricen la internación domiciliaria indicada por mi médico tratante, bajo apercibimiento de iniciar acción de amparo y denunciar ante la Superintendencia de Servicios de Salud. Queda Ud. debidamente notificado.` }, 0, '11:42');
    notif({ origen: 'email', remitente: 'estudio@rinaldi-abogados.com.ar', asunto: `Intimación · ${exEmpleado.nombre} ${exEmpleado.apellido} · certificados del art. 80 LCT`, texto: `En representación de ${exEmpleado.nombre} ${exEmpleado.apellido} intimamos a ${emp} a entregar dentro del plazo de 2 días hábiles los certificados de trabajo del art. 80 de la Ley de Contrato de Trabajo, bajo apercibimiento de reclamar la indemnización correspondiente.` }, 1, '16:20', { estado: 'en_curso', asignadoA: usuario });
    notif({ origen: 'oficio', numero: 'OF 1.207/26', remitente: 'Juzgado Nacional en lo Criminal y Correccional N.º 12', asunto: `Oficio · causa ${penal.numero}`, texto: `En la causa penal ${penal.numero}, líbrese oficio a ${emp} para que dentro del plazo de 10 días informe las validaciones de la credencial del afiliado ${A3.numero} entre enero y la fecha, con prestador, día y hora.` }, 2, '12:10', { estado: 'vinculada', expedienteId: penal.id, asignadoA: usuario });
    notif({ origen: 'email', remitente: 'reclamos@sssalud.gob.ar', asunto: `Superintendencia de Servicios de Salud · traslado del reclamo ${sss.numero}`, texto: `Se corre traslado del reclamo presentado por el beneficiario DNI ${A5.dni} para que dentro del plazo de 5 días informe el estado de la autorización solicitada.` }, 3, '10:30', { estado: 'vinculada', expedienteId: sss.id });
    if (clinica.cuit) notif({ origen: 'carta_documento', numero: 'CD 887120045', remitente: clinica.razonSocial || clinica.nombreFantasia, asunto: 'Carta documento · facturas impagas', texto: `${clinica.razonSocial || clinica.nombreFantasia}, CUIT ${clinica.cuit.replace(/^(\d{2})(\d{8})(\d)$/, '$1-$2-$3')}. Intimamos a ${emp} al pago de las facturas de internación adeudadas dentro del plazo de 10 días, bajo apercibimiento de suspender las prestaciones a sus afiliados.` }, 1, '09:15');
    notif({ origen: 'email', remitente: 'novedades@boletin-juridico.com.ar', asunto: 'Novedades de jurisprudencia de la semana', texto: 'Resumen semanal de fallos de salud.' }, 6, '08:00', { estado: 'archivada' });
    void laboral;
  }

  /* ---------- Atención al afiliado: datos de contacto, autorizaciones y llamadas del asistente ---------- */
  function atencionDemo(db, { hoy, id, ts, semilla, at }) {
    const rnd = rng(semilla + 7);
    const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
    const ent = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const d = (n) => fechas.sumarDias(hoy, n);
    const hora = (dia, h, m) => `${dia}T${String(h + 3).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`; // hora de Buenos Aires (UTC−3)
    const sinTildes = (x) => String(x).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');
    Object.assign(db.config.empresa, { domicilio: db.config.empresa.domicilio || 'Av. Corrientes 1850', localidad: db.config.empresa.localidad || 'Balvanera', provincia: db.config.empresa.provincia || 'CABA' });
    db.config.telemedicina = Object.assign({ medicosConectados: 3, veterinariosConectados: 1 }, db.config.telemedicina || {});

    // Domicilio y email de los afiliados individuales que no los tenían (la verificación del asistente los lee)
    const CALLES = ['Av. Cabildo', 'Av. Santa Fe', 'Av. Rivadavia', 'Thames', 'Gurruchaga', 'Av. Corrientes', 'Juramento', 'Av. Directorio', 'Bonpland', 'Av. Maipú', 'Av. San Martín', 'Lavalleja', 'Av. Belgrano', 'Av. Mitre'];
    const DOMINIOS = ['gmail.com', 'hotmail.com', 'yahoo.com.ar', 'outlook.com'];
    const individuales = db.afiliados.filter((a) => !a.empresa && a.nombre !== 'Convenio');
    individuales.forEach((a, i) => {
      if (!a.domicilio) a.domicilio = `${pick(CALLES)} ${ent(2, 58) * 100 + ent(0, 99)}`;
      if (!a.email && i % 9 !== 4) a.email = `${sinTildes(a.nombre)}.${sinTildes(a.apellido)}${i % 3 === 0 ? ent(70, 99) : ''}@${pick(DOMINIOS)}`;
    });

    // Autorizaciones de los últimos 75 días
    const PRACTICAS = [
      ['Resonancia magnética de rodilla', '340301'], ['Tomografía de abdomen y pelvis', '340204'], ['Ecografía abdominal', '180104'], ['Videocolonoscopía', '200302'],
      ['Cirugía de cataratas', '030204'], ['Kinesiología (10 sesiones)', '250101'], ['Prótesis de cadera', '120501'], ['Holter de 24 horas', '170103'],
      ['Ergometría', '170105'], ['Polisomnografía', '330201'], ['Audífonos', '700110'], ['Medicamento de alto costo (oncológico)', 'MED-AC']
    ];
    const OBS = ['Falta la orden médica firmada y sellada.', 'Falta el informe de la radiografía previa.', 'La orden tiene más de 30 días: pedí una nueva.'];
    const RECH = ['La práctica no está cubierta por el plan.', 'Superó el tope anual de sesiones del plan.'];
    const ORIG = ['app', 'app', 'app', 'mostrador', 'prestador', 'telefono'];
    const prestadores = db.prestadores.filter((p) => p.tipo !== 'Red de Farmacia');
    const conAut = individuales.filter((a) => a.estado === 'activo').slice(0, 70);
    let n = 0;
    conAut.forEach((a, i) => {
      const cuantas = i < 12 ? ent(1, 3) : (rnd() < 0.45 ? 1 : 0);
      for (let k = 0; k < cuantas; k++) {
        const dias = ent(0, 75);
        const [practica, codigo] = pick(PRACTICAS);
        const integrantes = a.integrantes || [];
        const quien = integrantes.length && rnd() < 0.3 ? integrantes[ent(0, integrantes.length - 1)] : null;
        const estado = dias <= 3 ? pick(['pendiente', 'en_auditoria', 'en_auditoria', 'observada']) : dias <= 10 ? pick(['en_auditoria', 'aprobada', 'aprobada', 'observada', 'rechazada']) : pick(['aprobada', 'aprobada', 'aprobada', 'aprobada', 'rechazada']);
        const solicitadaEn = hora(d(-dias), ent(8, 19), ent(0, 59));
        const resuelta = ['aprobada', 'rechazada'].includes(estado) ? d(-Math.max(0, dias - ent(1, 3))) : estado === 'observada' ? d(-Math.max(0, dias - 1)) : null;
        db.autorizaciones.push({
          id: id('aut'), numero: `AUT-${String(++n).padStart(6, '0')}`, afiliadoId: a.id, miembroId: quien ? quien.id : a.id, beneficiario: quien ? quien.nombre : `${a.nombre} ${a.apellido}`,
          practica, codigo, prestadorId: pick(prestadores).id, origen: pick(ORIG), urgente: rnd() < 0.08, estado, solicitadaEn, resueltaEn: resuelta ? `${resuelta}T15:00:00.000Z` : null,
          vence: estado === 'aprobada' ? fechas.sumarDias(resuelta, 60) : null, observacion: estado === 'observada' ? pick(OBS) : estado === 'rechazada' ? pick(RECH) : '', observacionAfiliado: '', adjuntos: [],
          historial: [{ estado: 'pendiente', en: solicitadaEn, por: 'App del afiliado' }].concat(resuelta ? [{ estado, en: `${resuelta}T15:00:00.000Z`, por: 'Auditoría médica' }] : []), creadoEn: ts
        });
      }
    });

    // Llamadas del asistente telefónico (últimos 20 días)
    const llamables = individuales.filter((a) => a.estado === 'activo' && a.telefono);
    const MOTIVOS = [
      ['consultar_autorizaciones', null], ['estado_credencial', null], ['buscar_cartilla', { especialidad: 'cardiólogo', zona: 'Palermo' }], ['consultar_autorizaciones', null],
      ['buscar_cartilla', { especialidad: 'ecografía', zona: 'Belgrano' }], ['derivar_humano', null], ['actualizar', null], ['derivar_legales', null], ['sin_verificar', null]
    ];
    let lid = 0;
    for (let i = 0; i < 34; i++) {
      const dia = d(-ent(0, 19));
      const inicio = hora(dia, ent(8, 20), ent(0, 59));
      const a = pick(llamables);
      const [motivo, args] = MOTIVOS[i % MOTIVOS.length];
      const nuevoId = (p) => (p === 'lla' ? `lla_d${(++lid).toString(36)}` : id(p));
      const ll = voz.nuevaLlamada(db, { proveedor: i % 4 === 3 ? 'retell' : 'vapi', callId: `demo-${i}`, desde: a.telefono, agente: voz.agenteDeTurno(i), nuevoId, ahora: inicio, hoy: dia });
      const op = { hoy: dia, ahora: inicio, nuevoId };
      const lineas = [`${voz.AGENTES[ll.agente].nombre}: ${voz.variables(db, ll, { empresa: db.config.empresa.nombre, hoy: dia }).primer_mensaje}`];
      if (motivo === 'sin_verificar') {
        voz.ejecutar(db, ll, 'confirmar_datos_contacto', { domicilio_correcto: false, email_correcto: false }, op);
        voz.ejecutar(db, ll, 'identificar_por_dni', { dni: '11222333' }, op);
        voz.ejecutar(db, ll, 'derivar_llamada', { destino: 'humano', motivo: 'No se pudo verificar la identidad', resumen: 'No recordaba el DNI del titular.' }, op);
        lineas.push('Afiliado: No, eso no es así. Llamo por mi papá.');
      } else if (motivo === 'actualizar') {
        voz.ejecutar(db, ll, 'confirmar_datos_contacto', { domicilio_correcto: false, email_correcto: true }, op);
        voz.ejecutar(db, ll, 'identificar_por_dni', { dni: a.dni }, op);
        const r = voz.ejecutar(db, ll, 'actualizar_datos_contacto', { domicilio: `${pick(CALLES)} ${ent(10, 59) * 100}`, localidad: pick(['Palermo', 'Belgrano', 'Caballito', 'Villa Urquiza', 'Almagro']) }, op);
        lineas.push('Afiliado: Me mudé el mes pasado.', `${voz.AGENTES[ll.agente].nombre}: ${r.texto.split('.')[0]}.`);
      } else {
        voz.ejecutar(db, ll, 'confirmar_datos_contacto', { domicilio_correcto: true, email_correcto: true }, op);
        lineas.push('Afiliado: Sí, todo igual.');
        if (motivo === 'derivar_humano') voz.ejecutar(db, ll, 'derivar_llamada', { destino: 'humano', motivo: 'Quiere cambiar la forma de pago', resumen: 'Pide pasar del débito automático a la tarjeta de crédito.' }, op);
        else if (motivo === 'derivar_legales') voz.ejecutar(db, ll, 'derivar_llamada', { destino: 'legales', motivo: 'Reclamo por demora en una autorización: amenaza con un amparo', resumen: 'Dice que su abogada va a presentar un amparo si no le autorizan la cirugía esta semana.' }, op);
        else { const r = voz.ejecutar(db, ll, motivo, args || {}, op); lineas.push(`${voz.AGENTES[ll.agente].nombre}: ${r.texto}`); }
      }
      const dur = ent(70, 420);
      voz.cerrar(ll, { motivo: ll.derivacion ? 'assistant-forwarded-call' : 'customer-ended-call', resumen: ll.derivacion ? `Derivada: ${ll.derivacion.motivo}.` : `Consulta resuelta (${motivo.replace(/_/g, ' ')}).`, transcript: lineas.join('\n'), duracionSeg: dur, ahora: new Date(Date.parse(inicio) + dur * 1000).toISOString() });
      db.llamadas.push(ll);
    }
    db.llamadas.sort((x, y) => String(x.inicio).localeCompare(String(y.inicio)));
    if (at) teleDemo(db, { hoy, id, ts, rnd, pick, ent, individuales });
  }

  /* ---------- Telemedicina: mascotas, fila en vivo, turnos, historia y registros con consentimiento ---------- */
  function teleDemo(db, { hoy, id, ts, rnd, pick, ent, individuales }) {
    const ahora = Date.now();
    const iso = (msAtras) => new Date(ahora - msAtras).toISOString();
    const activos = individuales.filter((a) => a.estado === 'activo');
    // La App muestra primero un grupo de 4 o más: ese grupo tiene mascotas, registros y consentimiento
    const vitrina = activos.find((a) => (a.integrantes || []).length >= 3) || activos[0];
    const PERROS = [['Toby', 'Mestizo'], ['Simón', 'Labrador'], ['Rocco', 'Bulldog francés'], ['Lola', 'Caniche'], ['Pancho', 'Golden retriever'], ['Mora', 'Beagle']];
    const GATOS = [['Luna', 'Común europeo'], ['Milo', 'Siamés'], ['Nina', 'Común europeo'], ['Coco', 'Persa']];
    const mascota = (a, especie, [nombre, raza]) => { const m = { id: id('mas'), afiliadoId: a.id, nombre, especie, raza, sexo: pick(['M', 'H']), nacimiento: fechas.sumarDias(hoy, -ent(200, 4200)), peso: especie === 'perro' ? ent(4, 34) : ent(3, 6), castrado: rnd() < 0.7, vacunas: [{ nombre: especie === 'perro' ? 'Séxtuple' : 'Triple felina', fecha: fechas.sumarDias(hoy, -ent(20, 300)) }, { nombre: 'Antirrábica', fecha: fechas.sumarDias(hoy, -ent(20, 300)) }], activa: true, creadoEn: ts }; db.mascotas.push(m); return m; };
    mascota(vitrina, 'perro', PERROS[0]);
    mascota(vitrina, 'gato', GATOS[0]);
    activos.filter((a) => a !== vitrina).slice(5, 60).filter(() => rnd() < 0.3).forEach((a) => mascota(a, rnd() < 0.65 ? 'perro' : 'gato', rnd() < 0.65 ? pick(PERROS) : pick(GATOS)));

    // Consentimiento para la lectura con IA y para compartir con telemedicina
    const conConsentimiento = [vitrina].concat(activos.filter((a) => a !== vitrina).slice(0, 25).filter(() => rnd() < 0.5));
    conConsentimiento.forEach((a) => { a.consentimientoSalud = { ia: true, telemedicina: true, en: iso(ent(5, 60) * 86400000), version: 'salud-v1', origen: 'app', historial: [] }; });

    // Registros de salud (estudios leídos con IA, alergias, medicación)
    const reg = (a, pac, o) => db.registrosSalud.push(Object.assign({ id: id('rsa'), afiliadoId: a.id, pacienteId: pac.id, paciente: pac.nombre, documentoId: null, extraido: null, procesadoConIA: false, cargadoEn: ts, origen: 'app', notas: '' }, o));
    const titularDe = (a) => ({ id: a.id, nombre: `${a.nombre} ${a.apellido}` });
    conConsentimiento.slice(0, 10).forEach((a, i) => {
      const t = titularDe(a);
      reg(a, t, { tipo: 'estudio', titulo: 'Análisis de sangre de rutina', fecha: fechas.sumarDias(hoy, -ent(10, 120)), procesadoConIA: true, extraido: { tipo_estudio: 'Análisis de sangre', fecha: '', resumen: 'La mayoría de los valores están dentro de lo esperable. El colesterol LDL está un poco alto: conviene comentarlo con tu médico.', valores: [{ nombre: 'Hemoglobina', valor: '13,8', unidad: 'g/dL', referencia: '12-16', fuera_de_rango: false }, { nombre: 'Glucemia', valor: '92', unidad: 'mg/dL', referencia: '70-110', fuera_de_rango: false }, { nombre: 'Colesterol LDL', valor: '148', unidad: 'mg/dL', referencia: '< 130', fuera_de_rango: true }, { nombre: 'TSH', valor: '2,1', unidad: 'µUI/mL', referencia: '0,4-4,0', fuera_de_rango: false }], medicamentos: [], para_consultar: ['Colesterol LDL por encima del valor de referencia'] } });
      if (i % 3 === 0) reg(a, t, { tipo: 'alergia', titulo: 'Alergia a la penicilina', fecha: fechas.sumarDias(hoy, -ent(400, 2000)) });
      if (i % 2 === 0) reg(a, t, { tipo: 'medicacion', titulo: 'Enalapril 10 mg (1 por día)', fecha: fechas.sumarDias(hoy, -ent(60, 900)) });
    });
    const hijo = (vitrina.integrantes || []).find((x) => /hij/i.test(x.vinculo || ''));
    if (hijo) reg(vitrina, { id: hijo.id, nombre: hijo.nombre }, { tipo: 'vacuna', titulo: 'Calendario de vacunación al día', fecha: fechas.sumarDias(hoy, -40) });

    // Consultas: historia (30 días), fila en vivo, una en curso y turnos
    const PROF = { humano: [{ id: 'demo-prof-rinaldi', nombre: 'Dra. Paula Rinaldi', matricula: 'MN 120.330' }, { id: 'demo-prof-aguirre', nombre: 'Dr. Tomás Aguirre', matricula: 'MN 118.902' }, { id: 'demo-telemedico', nombre: 'Dr. Guardia virtual (demo)', matricula: 'MN 131.004' }], mascota: [{ id: 'demo-prof-benitez', nombre: 'Vet. Carla Benítez', matricula: 'MP 4.512' }] };
    const CASOS = {
      humano: [['Fiebre', ['Dolor de cuerpo'], 5, 38.3, 'Cuadro viral. Paracetamol 500 mg cada 8 h, hidratación y control si sigue más de 72 h.'], ['Tos o dolor de garganta', ['Tos seca'], 3, null, 'Faringitis viral. Gárgaras, miel y control en 5 días.'], ['Diarrea o vómitos', ['Diarrea'], 4, null, 'Gastroenteritis leve. Sales de rehidratación y dieta astringente.'], ['Receta o control de un tratamiento', [], 1, null, 'Se renueva la receta de enalapril 10 mg.'], ['Piel (alergia, erupción)', ['Picazón'], 3, null, 'Dermatitis de contacto. Loratadina 10 mg por 5 días.'], ['Dolor de cabeza', [], 6, null, 'Cefalea tensional. Ibuprofeno 400 mg y pautas de alarma.']],
      mascota: [['Vómitos o diarrea', ['Vomitó dos veces'], 4, null, 'Ayuno de 12 h, dieta blanda y control si no mejora.'], ['Picazón o piel', ['Se rasca mucho'], 3, null, 'Posible dermatitis alérgica: pipeta antipulgas y control presencial.'], ['No quiere comer', [], 5, null, 'Control presencial en 24 h si no come.']]
    };
    let n = 0;
    const consulta = (a, servicio, pac, o) => {
      const [motivo, sintomas, intensidad, temperatura, indic] = pick(CASOS[servicio]);
      const c = Object.assign({
        id: id('tel'), numero: `TM-${String(++n).padStart(6, '0')}`, servicio, modalidad: 'espontanea', origen: 'app', afiliadoId: a.id, pacienteId: pac.id,
        paciente: { nombre: pac.nombre, parentesco: pac.parentesco || 'Titular', edad: pac.edad || '', sexo: pac.sexo || '', especie: pac.especie || 'humano', raza: pac.raza || '', peso: pac.peso || null },
        triage: { motivo, sintomas, intensidad, temperatura, desdeHoras: ent(4, 60), texto: '', alarmas: [], prioridad: intensidad >= 6 ? 'media' : 'baja', resumen: [motivo, sintomas.join(', '), `intensidad ${intensidad}/10`].filter(Boolean).join(' · '), recomendacion: '' },
        prioridad: intensidad >= 6 ? 'media' : 'baja', estado: 'finalizada', ingresoFila: null, turno: null, compartirRegistros: !!(a.consentimientoSalud && a.consentimientoSalud.telemedicina),
        profesional: null, inicioAtencion: null, finAtencion: null, sala: null, nota: null, calificacion: null, historial: [], creadoEn: ts
      }, o);
      if (c.estado === 'finalizada') c.nota = c.nota || { diagnostico: '', indicaciones: indic, receta: '', derivacion: '' };
      db.consultasTele.push(c);
      return c;
    };
    const pacHumano = (a) => ({ id: a.id, nombre: `${a.nombre} ${a.apellido}`, parentesco: 'Titular', edad: a.nacimiento ? `${fechas.edad(a.nacimiento)} años` : '', sexo: a.sexo });
    const pacMascota = (m) => ({ id: m.id, nombre: m.nombre, parentesco: 'Mascota', especie: m.especie, raza: m.raza, peso: m.peso, edad: `${Math.max(1, Math.round(fechas.dias(m.nacimiento, hoy) / 365))} años` });
    // Historia
    for (let k = 0; k < 42; k++) {
      const mas = k % 6 === 5 && db.mascotas.length ? pick(db.mascotas) : null;
      const a = mas ? db.afiliados.find((x) => x.id === mas.afiliadoId) : pick(activos);
      const servicio = mas ? 'mascota' : 'humano';
      const espera = ent(3, 25) * 60000;
      const fin = iso(ent(2, 30 * 24) * 3600000);
      const inicio = new Date(Date.parse(fin) - ent(8, 18) * 60000).toISOString();
      const ingreso = new Date(Date.parse(inicio) - espera).toISOString();
      consulta(a, servicio, mas ? pacMascota(mas) : pacHumano(a), { ingresoFila: ingreso, inicioAtencion: inicio, finAtencion: fin, profesional: pick(PROF[servicio]), sala: 'sgs-demo', calificacion: ent(4, 5), creadoEn: ingreso, historial: [{ estado: 'en_espera', en: ingreso }, { estado: 'en_curso', en: inicio }, { estado: 'finalizada', en: fin }] });
    }
    consulta(vitrina, 'humano', pacHumano(vitrina), { ingresoFila: iso(9 * 86400000 + 900000), inicioAtencion: iso(9 * 86400000), finAtencion: iso(9 * 86400000 - 720000), profesional: PROF.humano[0], nota: { diagnostico: 'Angina viral', indicaciones: 'Ibuprofeno 400 mg cada 8 h por 3 días, líquidos y reposo. Si aparece fiebre alta, nueva consulta.', receta: 'Ibuprofeno 400 mg x 10 comprimidos', derivacion: '' }, calificacion: 5 });
    // Derivadas a guardia por signos de alarma
    activos.slice(80, 83).forEach((a, k) => consulta(a, 'humano', pacHumano(a), { estado: 'derivada_guardia', prioridad: 'alarma', triage: { motivo: 'Otro', sintomas: [], intensidad: 9, temperatura: null, desdeHoras: 1, texto: k === 0 ? 'Dolor de pecho que se va al brazo' : 'Me falta el aire', alarmas: [k === 0 ? 'pecho' : 'respirar'], prioridad: 'alarma', resumen: 'Signos de alarma', recomendacion: 'Guardia o 107' }, nota: null, creadoEn: iso(ent(1, 6) * 86400000) }));
    // Fila en vivo (la demostración la reacomoda al abrir la pantalla: ver telemedicina)
    const fila = activos.filter((a) => a !== vitrina).slice(30, 34);
    [['alta', 4, 'Fiebre', 39.6, 8], ['media', 9, 'Dolor abdominal', null, 6], ['baja', 15, 'Receta o control de un tratamiento', null, 1], ['media', 22, 'Tos o dolor de garganta', 38.1, 5]].forEach(([prioridad, min, motivo, temperatura, intensidad], k) => {
      const a = fila[k];
      consulta(a, 'humano', pacHumano(a), { estado: 'en_espera', prioridad, ingresoFila: iso(min * 60000), nota: null, creadoEn: iso(min * 60000), triage: { motivo, sintomas: [], intensidad, temperatura, desdeHoras: ent(6, 48), texto: '', alarmas: [], prioridad, resumen: [motivo, temperatura ? `${String(temperatura).replace('.', ',')} °C` : '', `intensidad ${intensidad}/10`].filter(Boolean).join(' · '), recomendacion: '' }, historial: [{ estado: 'en_espera', en: iso(min * 60000) }] });
    });
    const masFila = db.mascotas.find((m) => m.afiliadoId !== vitrina.id);
    if (masFila) consulta(db.afiliados.find((x) => x.id === masFila.afiliadoId), 'mascota', pacMascota(masFila), { estado: 'en_espera', prioridad: 'media', ingresoFila: iso(6 * 60000), nota: null, creadoEn: iso(6 * 60000), historial: [{ estado: 'en_espera', en: iso(6 * 60000) }] });
    const enCurso = activos[40];
    consulta(enCurso, 'humano', pacHumano(enCurso), { estado: 'en_curso', prioridad: 'media', ingresoFila: iso(18 * 60000), inicioAtencion: iso(5 * 60000), profesional: PROF.humano[0], sala: 'sgs-demo-en-curso', nota: null, creadoEn: iso(18 * 60000) });
    // Turnos programados (mañana)
    activos.slice(44, 47).forEach((a, k) => { const turno = new Date(`${fechas.sumarDias(hoy, 1)}T${String(10 + k * 2).padStart(2, '0')}:00:00-03:00`).toISOString(); consulta(a, 'humano', pacHumano(a), { modalidad: 'programada', estado: 'programada', turno, nota: null, creadoEn: iso(86400000) }); });
  }

  /* ---------- Ventas y Auditoría de Fichas ----------
     Planes por modalidad, Fichas en todas las fases (con su pre-dictamen y sus firmas
     encadenadas, «de demostración»), aprobadas con alta y comisión, una No aprobada
     con su lista negra y la base normativa inicial. */
  function ventasDemo(db, { hoy, id, ts }) {
    const V = ventas;
    const ahora = Date.now();
    const iso = (horas) => new Date(ahora - horas * 3600000).toISOString();
    const cuit = (pref, dni) => { const b = `${pref}${String(dni).padStart(8, '0')}`; let v = 11 - ([5, 4, 3, 2, 7, 6, 5, 4, 3, 2].reduce((a, p, i) => a + p * Number(b[i]), 0) % 11); if (v === 11) v = 0; if (v === 10) v = 9; return `${b}${v}`; };
    const nac = (edad, d = 120) => fechas.sumarDias(hoy, -Math.round(edad * 365.25 + d));
    const hx = (s) => cred.hex(cred.sha256(s));
    ['fichas', 'listaNegra', 'firmasFicha', 'normativa', 'eventos', 'motivosFicha'].forEach((c) => { db[c] = db[c] || []; });
    // Catálogo de motivos precargado (lo edita solo el Administrador Principal)
    ventas.MOTIVOS_BASE.forEach((m, i) => db.motivosFicha.push(Object.assign({ activo: true, orden: i, creadoEn: ts, creadoPor: 'sistema' }, m)));
    // Planes por unidad de negocio y modalidad (precios por franja de edad)
    const franjas = (base) => [[0, 17, 0.55], [18, 29, 0.8], [30, 39, 1], [40, 49, 1.25], [50, 59, 1.7], [60, 64, 2.3], [65, '', 3]].map(([desde, hasta, k]) => ({ desde, hasta, precio: Math.round((base * k) / 100) * 100 }));
    const plan = (unidad, codigo, nombre, modalidad, base, cobertura) => { const p = { id: id('pln'), codigo, nombre, unidad, segmento: 'Individual y familiar', precios: franjas(base), iva: 10.5, copagos: ['unico', 'pmo'].includes(modalidad) ? 'Copagos según PMO' : 'Sin copagos en consultas', cobertura, activo: true, modalidad, registro: V.MODALIDADES[modalidad].registro, creadoEn: ts }; db.planes.push(p); return p; };
    const PLANES = {
      'care:unico': plan('care', 'U100', 'Care Salud · Plan Único PMO', 'unico', 52000, 'Programa Médico Obligatorio con los aportes de ley derivados (RENAS).'),
      'care:hibrido': plan('care', 'G200', 'Care Salud · Génesis Híbrido', 'hibrido', 118000, 'Cartilla Génesis: PMO más prestaciones superadoras. Aportes (RENAS) + diferencia de bolsillo por edad.'),
      'care:directo': plan('care', 'G300', 'Care Salud · Génesis Directo', 'directo', 126000, 'Cartilla Génesis completa, prepago puro (RENEM), 100 % de bolsillo.'),
      'celius:pmo': plan('celius', 'CEL-PMO', 'Celius · PMO', 'pmo', 50000, 'Programa Médico Obligatorio con los aportes de ley (RENAS).'),
      'myc:pmo': plan('myc', 'MyC-PMO', 'MyC · PMO', 'pmo', 49000, 'Programa Médico Obligatorio con los aportes de ley (RENAS).')
    };
    const BROKERS = { demo: { id: 'demo-broker', nombre: 'Paula Quintana', usuario: 'broker', rol: 'broker' }, lucas: { id: 'brk-lucas', nombre: 'Lucas Benítez', usuario: 'lbenitez', rol: 'broker' }, vale: { id: 'brk-valeria', nombre: 'Valeria Ortiz', usuario: 'vortiz', rol: 'broker' } };
    const AUD = { manana: { id: 'demo-auditor', nombre: 'Lic. Carla Bustos', rol: 'auditor' }, tarde: { id: 'demo-aud-tarde', nombre: 'Lic. Romina Sosa', rol: 'auditor' } };
    const MEDICO = { id: 'demo-medico', nombre: 'Dra. Directora médica (demo)', rol: 'medico' };
    const ADMIN = { id: 'demo-admin', nombre: 'Diego Andrés Romano', rol: 'admin' };
    // Administración (Estado 4: Clave Fiscal, QR de ARCA y cierre): una administrativa con nombre y apellido
    const ADM = { id: 'demo-adm', nombre: 'Natalia Ferreyra', rol: 'auditor' };
    const firmantes = {
      auditora: { tipo: 'auditora', nombre: 'Lic. Carla Bustos', usuario: 'auditoria', userId: 'demo-auditor', matricula: '' },
      medico: { tipo: 'medico', nombre: MEDICO.nombre, usuario: 'medico', userId: MEDICO.id, matricula: 'MN 104.552', cargo: 'Médico Auditor' },
      override: { tipo: 'override', nombre: ADMIN.nombre, usuario: 'direccion', userId: ADMIN.id, matricula: '', cargo: 'Administrador Principal' }
    };
    const CLAVES = { afiliado: hx('sello:demostracion:fichas'), auditora: hx('demo:clave:auditora'), medico: hx('demo:clave:medico'), override: hx('demo:clave:override') };
    let n = 0;
    const ext = (tipo) => (tipo === 'consentimiento' ? 'mp4' : tipo === 'grabacion_auditoria' ? 'mp3' : /^dni/.test(tipo) || tipo === 'qr_arca' ? 'jpg' : 'pdf');
    const MIME = { mp4: 'video/mp4', mp3: 'audio/mpeg', jpg: 'image/jpeg', pdf: 'application/pdf' };
    const doc = (f, tipo, o = {}) => { const e = ext(tipo); const d = Object.assign({ id: id('fdo'), tipo, nombre: `${ventas.TIPOS_DOC[tipo].nombre}.${e}`, mime: MIME[e], tamano: tipo === 'consentimiento' ? 48 * 1048576 : e === 'jpg' ? 410 * 1024 : 640 * 1024, sha256: hx(`${f.numero}:${tipo}:${n}:${(f.documentos || []).length}`), subidoPor: f.broker.nombre, subidoPorId: ventas.TIPOS_DOC[tipo].interno ? null : f.broker.id, subidoEn: f.creadoEn, demo: true, interno: !!ventas.TIPOS_DOC[tipo].interno, permanente: ventas.esPermanente({ tipo }) }, o); f.documentos.push(d); return d; };
    const lectura = (f, tipo, o) => { const d = f.documentos.find((x) => x.tipo === tipo && ventas.vigente(x)); if (d) Object.assign(d, { lectura: o, estadoLectura: 'leido', leidoEn: f.creadoEn }); };
    const ddmmaaaa = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '');
    /** DDJJ Sí/No de todo el grupo: todo «No» salvo lo indicado en `si` ({ clave: { pregunta: detalle } }). */
    const respuestas = (si = {}) => { const r = {}; ventas.PREGUNTAS_DDJJ.forEach((q) => { r[q.id] = si[q.id] ? { si: true, detalle: si[q.id] } : { si: false, detalle: '' }; }); return { respuestas: r }; };
    /** Obra social de origen tal como la guarda el formulario: del catálogo RNAS («particular»: sin obra social). */
    const obraSocial = (codigo) => {
      if (codigo === 'particular') return { rnas_tipo: 'particular', rnas_codigo: '', rnas_sigla: '', rnas_nombre: '', obraSocialActual: '' };
      const e = rnas.porCodigo(codigo);
      if (!e) throw new Error(`La obra social ${codigo} no está en el catálogo RNAS`);
      return { rnas_tipo: 'rnas', rnas_codigo: e.codigo, rnas_sigla: e.sigla || '', rnas_nombre: e.nombre, obraSocialActual: '' };
    };
    // Variadas: Comercio, OSDE, UOM, Gastronómicos, Mecánicos, Rurales, Construcción, Petroleros, OSDEPYM, Bancarios, Sanidad, UPCN
    const OS_APORTES = ['126205', '400800', '112103', '108803', '111902', '119302', '105408', '115300', '401704', '126304', '106500', '125707'];
    const OS_DIRECTO = ['particular', '400800', 'particular', '401704'];
    const PAGOS = ['debito_credito', 'mercado_pago', 'debito_cbu', 'cupon', 'debito_debito', 'transferencia'];
    function nueva(o) {
      n += 1;
      const m = o.modalidad;
      const unidad = o.unidad || 'care';
      const T = Object.assign({ sexo: 'F', nacionalidad: 'Argentina', celular: `11 ${5000 + n * 37}-${String(1000 + n * 113).slice(-4)}`, domicilio: `Av. Corrientes ${1200 + n * 45}`, localidad: 'CABA', provincia: 'Ciudad Autónoma de Buenos Aires', codigoPostal: `C${1040 + n}AAB`, pais: V.PAIS_DEFECTO }, o.titular);
      const f = {
        id: id('fic'), numero: `FI-${String(n).padStart(6, '0')}`, estado: 'borrador', unidad, modalidad: m, planId: PLANES[`${unidad}:${m}`].id, broker: { id: o.broker.id, nombre: o.broker.nombre, usuario: o.broker.usuario },
        titular: Object.assign(T, { cuit: cuit(T.sexo === 'M' ? '20' : '27', T.dni), edad: fechas.edad(T.nacimiento, hoy), email: `${T.nombre.toLowerCase()}.${T.apellido.toLowerCase().replace(/[^a-z]/g, '')}@example.com` }),
        familiares: (o.familiares || []).map((x, i) => Object.assign({ id: `fam${i + 1}`, edad: fechas.edad(x.nacimiento, hoy) }, x)),
        laboral: V.MODALIDADES[m].aportes ? Object.assign({ cuitEmpleador: cuit('30', 71000000 + n * 1234), razonSocialEmpleador: o.empleador || 'Servicios Integrales SA', aportePerCapita: 42000 }, obraSocial(o.os || OS_APORTES[n % OS_APORTES.length]), o.laboral || {}) : Object.assign({ cuitEmpleador: '', razonSocialEmpleador: '', aportePerCapita: 0 }, obraSocial(o.os || OS_DIRECTO[n % OS_DIRECTO.length])),
        arca: V.usaArca({ modalidad: m }) ? { estado: 'no_solicitada', autogestion: false, avisarCambioClave: true, tieneClave: false, clave: null } : null,
        ddjj: { completada: true, personas: { titular: respuestas((o.si || {}).titular) }, observaciones: '' },
        // Génesis: solo la modalidad que eligió el afiliado (nunca tarjeta ni CBU); en los planes sin cuota, vacía
        modalidadPago: V.MODALIDADES[m].bolsillo ? (o.pago || PAGOS[n % PAGOS.length]) : '',
        documentos: [], historial: [], historialInterno: [], transiciones: [], creadoEn: iso(o.horas + 30), estadoDesde: iso(o.horas + 30)
      };
      f.familiares.forEach((x) => { f.ddjj.personas[x.id] = respuestas((o.si || {})[x.id]); });
      f.historial.push({ en: f.creadoEn, por: f.broker.nombre, accion: 'Ficha creada', detalle: '' });
      ventas.requeridos(f).forEach((t) => { if (!(o.sinDocs || []).includes(t)) doc(f, t); });
      // Videollamada de respaldo que sube el broker (solo video)
      if (o.video) doc(f, 'consentimiento');
      // Lo que «leyó» la IA: coincide con lo declarado, salvo las inconsistencias de cada caso
      const t = f.titular;
      lectura(f, 'dni_frente', Object.assign({ dni: Number(t.dni).toLocaleString('es-AR'), apellido: t.apellido.toUpperCase(), nombre: t.nombre.toUpperCase(), sexo: t.sexo, nacionalidad: 'ARGENTINA', nacimiento: ddmmaaaa(t.nacimiento), vencimiento: ddmmaaaa(fechas.sumarDias(hoy, 2200 - n * 40)), ejemplar: 'B' }, o.dniLeido || {}));
      lectura(f, 'dni_dorso', { cuil: cuit(t.sexo === 'M' ? '20' : '27', t.dni), domicilio: `${t.domicilio.toUpperCase()} - ${t.localidad.toUpperCase()} - ${t.provincia.toUpperCase()}`, lugar_nacimiento: 'BUENOS AIRES' });
      if (V.MODALIDADES[m].aportes) {
        const cap = 1 + f.familiares.length;
        const ap = (o.aporteReal || f.laboral.aportePerCapita) * cap;
        lectura(f, 'codem', { cuil: t.cuit, nombre: `${t.nombre} ${t.apellido}`, obra_social_codigo: f.laboral.rnas_codigo, obra_social_nombre: f.laboral.rnas_nombre.toUpperCase(), empleador_cuit: f.laboral.cuitEmpleador, grupo_familiar: f.familiares.map((x) => ({ nombre: `${x.nombre} ${x.apellido}`, dni: x.dni, cuil: '', parentesco: x.vinculo })) });
        lectura(f, 'cdil', { cuil: t.cuit, empleador_cuit: f.laboral.cuitEmpleador, fecha_alta: fechas.sumarDias(hoy, -900), situacion: 'Relación de dependencia' });
        lectura(f, 'cert_negativa', { cuil: t.cuit, tiene_relacion_laboral: true, fecha_emision: fechas.sumarDias(hoy, -6) });
        lectura(f, 'sabana', { cuil: t.cuit, empleador_cuit: f.laboral.cuitEmpleador, periodos: [1, 2, 3, 4, 5, 6].map((k) => ({ periodo: fechas.sumarMeses(fechas.periodo(hoy), -k), remuneracion: Math.round(ap / 0.09), aporte_os: Math.round(ap * 0.33), contribucion_os: Math.round(ap * 0.67) })) });
      }
      if (o.ddjjPapel) { doc(f, 'ddjj'); lectura(f, 'ddjj', { firmada: true, patologias: o.ddjjPapel, medicacion: '', internaciones: '' }); }
      return f;
    }
    // Cada paso pasa por el motor del núcleo: registro de auditoría (quién, cuándo, de qué a qué) y reloj del SLA
    const paso = (f, a, quien, h, detalle = '') => V.transicion(f, a, quien, { ahora: iso(h), detalle });
    const enviar = (f, h, turno = 'manana') => { paso(f, 'enviada', f.broker.id === BROKERS.demo.id ? BROKERS.demo : Object.values(BROKERS).find((b) => b.id === f.broker.id), h, 'Enviada a Auditoría'); Object.assign(f, { enviadaEn: iso(h), turno, asignadaA: { id: AUD[turno].id, nombre: AUD[turno].nombre } }); f.historial.push({ en: f.enviadaEn, por: f.broker.nombre, accion: 'Enviada a Auditoría', detalle: `Turno ${V.TURNOS[turno]} · ${AUD[turno].nombre}` }); };
    const tomar = (f, h) => { paso(f, 'en_auditoria', AUD[f.turno], h, 'Tomada por Administración de Auditoría'); f.tomadaEn = iso(h); };
    /** Estado 1 aprobado: control de documentación y aportes. Pasa al enrutamiento según el plan. */
    const ingreso = (f, h) => {
      if (f.estado === 'enviada') tomar(f, h + 2);
      f.auditoria = { checklist: V.checklistIngreso(f).reduce((a, [k]) => Object.assign(a, { [k]: true }), {}), auditora: { id: AUD[f.turno].id, nombre: AUD[f.turno].nombre }, resultado: 'aprobada', aprobadaEn: iso(h) };
      f.auditoria.hashDocumento = V.hashFicha(db, f);
      paso(f, V.siguiente(f), AUD[f.turno], h, 'Documentación y aportes controlados');
      f.historial.push({ en: iso(h), por: AUD[f.turno].nombre, accion: 'Revisión administrativa aprobada', detalle: 'Documentación y aportes' });
    };
    /* Auditoría telefónica (rol «Auditoría telefónica»), con el núcleo como en el panel: la fórmula de la empresa,
       los intentos de llamado dentro de la franja, el audio de la llamada (o la videollamada del broker), lo que marca
       la auditora, una transcripción de ejemplo, el informe orientativo y el cierre con hash. Marina Pereyra hace las
       de los últimos días; Andrea Medina, las anteriores. */
    const TEL_AUD = { reciente: { id: 'demo-telefonica', nombre: 'Marina Pereyra', rol: 'telefonica' }, anterior: { id: 'demo-tel-medina', nombre: 'Andrea Medina', rol: 'telefonica' } };
    const FRANJA = tel.config(db).franja;
    const isoMs = (ms) => new Date(ms).toISOString();
    /** El último momento dentro de la franja para llamar entre `desde` y `hasta` (ISO); null si no hay ninguno. */
    const enHorario = (hasta, desde) => { for (let t = Date.parse(hasta); t > Date.parse(desde); t -= 900000) if (tel.enFranja(isoMs(t), FRANJA)) return isoMs(t); return null; };
    /** Un momento de la franja cerca de `objetivo`: el último antes (sin pasar `desde`) o, si no hay, el primero después (antes de `hasta`). */
    const horario = (objetivo, desde, hasta) => {
      const atras = enHorario(objetivo, desde);
      if (atras) return atras;
      const sig = tel.siguienteEnFranja(objetivo, FRANJA);
      if (sig && Date.parse(sig) < Date.parse(hasta)) return sig;
      return Date.parse(objetivo) > Date.parse(desde) ? objetivo : isoMs(Date.parse(desde) + 60000);
    };
    /** Día de Argentina (UTC−3) de un instante. */
    const diaAR = (x) => new Date(Date.parse(x) - 3 * 3600000).toISOString().slice(0, 10);
    /** El próximo día de la franja a esa hora, como lo carga la auditora al reprogramar («AAAA-MM-DDTHH:MM», hora de Argentina). */
    const proximoEnFranja = (desde, hhmm) => { for (let k = 1; k <= 8; k += 1) { const x = `${fechas.sumarDias(diaAR(desde), k)}T${hhmm}`; if (tel.enFranja(tel.instanteAR(x), FRANJA)) return x; } return null; };
    /** Lo que marca la auditora: las de control «Verificado»; las de salud, «Sí» con el detalle si alguien lo declaró, si no «No». */
    const tildesTel = (f, r, cambios = {}, respondidas = Infinity) => {
      const dj = V.ddjjVigente(f);
      const corto = (k) => (V.PREGUNTAS_DDJJ.find((x) => x.id === k) || {}).corto || k;
      return r.formula.preguntas.slice(0, respondidas).reduce((a, q) => {
        let base = { valor: 'verificado', aclaracion: '' };
        if (q.tipo === 'salud') {
          const dec = V.personasDe(f).map((pp) => { const resp = (((dj.personas || {})[pp.clave]) || {}).respuestas || {}; const d = (q.ddjj || []).filter((k) => resp[k] && resp[k].si).map((k) => resp[k].detalle || corto(k)); return d.length ? `${pp.titular ? 'Titular' : pp.nombre}: ${d.join(', ')}` : ''; }).filter(Boolean);
          base = dec.length ? { valor: 'si', aclaracion: dec.join(' · ').slice(0, 300) } : { valor: 'no', aclaracion: '' };
        }
        return Object.assign(a, { [q.id]: Object.assign(base, cambios[q.id] || {}) });
      }, {});
    };
    const interno = (f, en, por, accion, detalle = '') => { (f.historialInterno = f.historialInterno || []).push({ en, por: por.nombre, porId: por.id, accion, detalle }); };
    /**
     * h: hace cuántas horas terminó. o: { videoBroker, auditora, intentos: [{ h, resultado, preaviso, nota, reprogramadoHora }],
     * respondidas, tildes, comentarios, transcripcion: { conMencion, mencion, respuestas } o false, informe: 'reglas', false
     * o un informe con el formato de la IA (ejemplo armado para la demostración), resultado: 'conforme', 'no_conforme'
     * o null (queda en curso), duracionMin }.
     */
    const telefonica = (f, h, o = {}) => {
      const aud = o.auditora || (h <= 230 ? TEL_AUD.reciente : TEL_AUD.anterior);
      const entrada = ((f.transiciones || []).filter((t) => t.a === 'auditoria_telefonica').slice(-1)[0] || {}).en || iso(h + 3);
      const fin = iso(h);
      const resultado = o.resultado === undefined ? 'conforme' : o.resultado;
      const video = o.videoBroker ? V.docsDe(f, 'consentimiento').slice(-1)[0] : null;
      const dur = o.duracionMin || 8 + (n % 6);
      // Intentos de llamado (la videollamada del broker no lleva): por defecto, uno solo y atendió, dentro de la franja
      const pedidos = video ? [] : (o.intentos || [{ resultado: 'atendio', preaviso: 'enviado' }]);
      const ultimo = isoMs(Date.parse(fin) - (dur + 6) * 60000);
      // Si antes no hubo horario de la franja (un domingo, de noche), el llamado puede correrse hasta antes del paso siguiente
      const tope = o.antesDe != null ? isoMs(Date.parse(iso(o.antesDe)) - (dur + 15) * 60000) : ultimo;
      const objetivos = pedidos.map((x) => (x.h != null ? iso(x.h) : ultimo));
      let previo = entrada;
      const horas = objetivos.map((objetivo, k) => { previo = horario(objetivo, previo, k + 1 < objetivos.length ? objetivos[k + 1] : tope); return previo; });
      const primero = horas.length ? Date.parse(horas[0]) : video ? Date.parse(horario(ultimo, entrada, tope)) : Date.parse(fin) - (dur + 14) * 60000;
      const inicio = isoMs(Math.max(Date.parse(entrada) + 1000, primero - 4 * 60000));
      const r = tel.iniciar(db, f, aud, { ahora: inicio });
      interno(f, inicio, aud, 'Auditoría telefónica iniciada', `Fórmula de preguntas versión ${r.formula.version}`);
      tel.guardarAvance(f, { origenAuditoria: video ? 'videollamada_broker' : 'auditora_humana', videoId: video ? video.id : null }, aud, { ahora: inicio });
      pedidos.forEach((x, k) => {
        const i = tel.registrarIntento(db, f, { canal: 'humana', resultado: x.resultado, preaviso: x.preaviso || 'no_enviado', nota: x.nota || '', reprogramadoPara: x.reprogramadoHora ? proximoEnFranja(horas[k], x.reprogramadoHora) : undefined }, aud, { ahora: horas[k] });
        const res0 = (tel.RESULTADOS_INTENTO.find((y) => y.id === i.resultado) || {}).nombre;
        interno(f, horas[k], aud, 'Intento de llamado', `${i.numero}.º intento · ${res0}${i.preaviso === 'enviado' ? ' · preaviso por WhatsApp' : ''}${i.reprogramadoPara ? ` · reprogramado para el ${fechas.fechaHora(i.reprogramadoPara)}` : ''}${i.fueraDeFranja ? ' · fuera de la franja' : ''}`);
      });
      // La llamada que atendió (o la revisión de la videollamada): de ahí salen el audio, la transcripción y el cierre
      const k0 = pedidos.findIndex((x) => x.resultado === 'atendio');
      const hablo = video ? horario(ultimo, entrada, tope) : k0 >= 0 ? horas[k0] : null;
      if (!video && hablo && o.grabacion !== false) {
        const g = doc(f, 'grabacion_auditoria', { subidoPor: aud.nombre, subidoPorId: aud.id, subidoEn: isoMs(Date.parse(hablo) + (dur + 1) * 60000), tamano: Math.round(dur * 0.96 * 1048576), mime: 'audio/mpeg' });
        tel.vincularGrabacion(f, g, aud, { ahora: g.subidoEn });
      }
      const despues = hablo ? isoMs(Date.parse(hablo) + (dur + 2) * 60000) : fin;
      const avance = { respuestas: tildesTel(f, r, o.tildes, o.respondidas == null ? Infinity : o.respondidas) };
      if (hablo || o.comentarios) avance.comentarios = o.comentarios != null ? o.comentarios : video ? 'Revisé la videollamada del broker: respondió todo con claridad.' : 'Atendió y respondió todo con claridad.';
      if (hablo && o.transcripcion !== false) Object.assign(avance, { transcripcion: tel.transcripcionSimulada(f, r, o.transcripcion || {}), transcripcionFuente: 'simulada', duracionMin: dur });
      if (!hablo && !o.respondidas) delete avance.respuestas;
      tel.guardarAvance(f, avance, aud, { ahora: despues });
      // Informe orientativo: en los datos de ejemplo lo arman las reglas de la empresa (sin IA). Uno viene con el
      // formato del informe de la IA, marcado como ejemplo de la demostración
      if (o.informe !== false && (o.informe || (resultado && hablo))) {
        const e = tel.entradasAnalisis(db, f);
        const inf = typeof o.informe === 'object'
          ? Object.assign(tel.normalizarInforme(o.informe, e, { fuente: 'ia', modelo: 'Ejemplo de la demostración', ahora: despues, por: aud }), { ejemplo: true })
          : tel.normalizarInforme(tel.analisisPorReglas(e), e, { fuente: 'reglas', ahora: despues, por: aud, motivoSinIA: 'Datos de ejemplo de la demostración: lo armaron las reglas de la empresa, sin IA.' });
        tel.guardarInforme(f, inf);
        interno(f, despues, aud, 'Informe orientativo de la auditoría telefónica', `${tel.SEMAFORO[inf.semaforo].nombre} · ${inf.fuente === 'ia' ? 'con IA (ejemplo de la demostración)' : 'sin IA (reglas de la empresa)'}`);
      }
      if (!resultado || !hablo) return r;
      const cierre = isoMs(Date.parse(despues) + 60000);
      const c = tel.cerrar(f, { resultado }, aud, { ahora: cierre });
      if (resultado === 'conforme') V.transicion(f, V.siguiente(f), aud, { ahora: cierre, detalle: video ? 'Videollamada del broker auditada: conforme' : 'Auditoría telefónica conforme' });
      interno(f, cierre, aud, 'Auditoría telefónica', `${video ? `Videollamada aportada por el broker (${f.broker.nombre})` : 'Llamada de la auditora'} · ${resultado === 'conforme' ? `conforme · pasa a ${V.ESTADOS[f.estado].nombre}` : 'no conforme · decide Auditoría comercial'} · hash ${c.hash.slice(0, 12)}…`);
      return r;
    };
    /** DDJJ que firma el afiliado: la pre-auditoría del broker con sus cambios y el campo final obligatorio. */
    const ddjjAfiliado = (f, h, cambios = {}) => {
      const personas = JSON.parse(JSON.stringify(f.ddjj.personas));
      Object.entries(cambios).forEach(([k, r]) => Object.entries(r).forEach(([q, det]) => { personas[k].respuestas[q] = { si: true, detalle: det }; }));
      f.ddjj.afiliado = { personas, observaciones: 'Ninguna.', aclaracion: `${f.titular.nombre} ${f.titular.apellido}`, firmadaEn: iso(h) };
    };
    const firmar = (f, etapa, h, extra = {}) => {
      if (etapa === 'afiliado' && !f.ddjj.afiliado) ddjjAfiliado(f, h);
      const evidencia = etapa === 'afiliado'
        ? { ip: '190.18.44.12', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)', dispositivo: { plataforma: 'iPhone', pantalla: '390x844', idioma: 'es-AR', zona: 'America/Argentina/Buenos_Aires', tactil: true }, geo: null, codigo: { canal: 'sms', destino: '•••• 1234', verificadoEn: iso(h) }, biometria: { trazoSha256: hx(`${f.id}:trazo`), puntos: 214, duracionMs: 2480, conPresion: true, selfieSha256: null }, aclaracion: `${f.titular.nombre} ${f.titular.apellido}`, documentos: [], acepto: 'Leí y acepto el contrato y la declaración jurada de salud.', servidorEn: iso(h) }
        : etapa === 'medico' ? { dictamen: extra.dictamen || 'apto', notas: extra.notas || '' }
          : etapa === 'override' ? { motivo: extra.motivo, comentario: extra.comentario || '', reemplaza: 'medico', firmante: ADMIN.nombre, cargo: 'Administrador Principal' }
            : { revision: 'Papeles y llamada revisados' };
      const e = V.eslabon(db, f, etapa, { firmadoEn: iso(h), evidencia });
      const fr = Object.assign(e, { id: id('ffi'), algoritmo: 'HMAC-SHA256 (demostración)', valor: cred.hex(cred.hmacSha256(CLAVES[etapa], e.texto)), claveDemo: CLAVES[etapa], huella: etapa === 'afiliado' ? 'sello de demostración' : hx(`huella:${etapa}`).slice(0, 32).replace(/(.{4})(?!$)/g, '$1:'), firmante: etapa === 'afiliado' ? { tipo: 'afiliado', nombre: `${f.titular.nombre} ${f.titular.apellido}`, dni: f.titular.dni } : firmantes[etapa], estado: 'valida' });
      fr.hashEslabon = V.hashEslabon(fr);
      db.firmasFicha.push(fr);
      const quien = { afiliado: { id: null, nombre: `${f.titular.nombre} ${f.titular.apellido}`, rol: 'afiliado' }, auditora: AUD[f.turno], medico: MEDICO, override: ADMIN }[etapa];
      if (etapa === 'afiliado') f.firmaAfiliado = { estado: 'firmada', enviadoEn: iso(h + 20), firmadaEn: iso(h), canales: ['whatsapp', 'email'], documentos: [], hashFicha: fr.hashDocumento };
      if (etapa === 'medico') f.medico = { dictamen: evidencia.dictamen, notas: evidencia.notas, en: iso(h), por: MEDICO };
      if (etapa === 'override') f.override = { motivo: extra.motivo, comentario: extra.comentario || '', en: iso(h), por: ADMIN, hash: fr.hashEslabon };
      const accion = { afiliado: 'Firmó el afiliado (contrato y DDJJ)', auditora: 'Sello de la auditora (hash)', medico: 'Aprobación del Médico Auditor (hash)', override: 'Override gerencial: aprobó el Administrador Principal (hash)' }[etapa];
      paso(f, V.siguiente(f), quien, h, accion);
      f.historial.push({ en: iso(h), por: quien.nombre, accion, detalle: etapa === 'override' ? extra.motivo.texto : '' });
    };
    const firmarHasta = (f, h, hasta = 'medico') => { V.etapasFirma(f).forEach((et, i) => { if (f.estado === V.ESTADO_FIRMA[et] && !(hasta === 'auditora' && et === 'medico')) firmar(f, et, h - i * 3); }); };
    /** Estado 4: después del Médico Auditor (o del override), Administración le pide la Clave Fiscal al broker. */
    const pedirClave = (f, h, comentario = '') => {
      V.solicitarClave(f, ADM, { comentario, ahora: iso(h) });
      f.historial.push({ en: iso(h), por: ADM.nombre, accion: 'Clave Fiscal solicitada', detalle: f.arca.comentario || 'Completala en la Ficha: la Clave Fiscal de ARCA o la autogestión del afiliado.' });
    };
    /** El broker la carga (cifrada con AES-256; acá, un valor de ejemplo) o informa la autogestión del afiliado. */
    const cargarClave = (f, h, { autogestion = false } = {}) => {
      const cifrada = autogestion ? null : { alg: 'AES-256-GCM', kid: 'demo', iv: hx(`iv${f.numero}`).slice(0, 24), tag: hx(`tag${f.numero}`).slice(0, 32), datos: hx(`clave${f.numero}`).slice(0, 40), demo: true };
      V.cargarClave(f, Object.assign({ rol: 'broker' }, f.broker), { autogestion, cifrada, ahora: iso(h) });
      f.historial.push({ en: iso(h), por: f.broker.nombre, accion: autogestion ? 'Autogestión informada' : 'Clave Fiscal cargada', detalle: autogestion ? 'Autogestión realizada por el afiliado: sin Clave Fiscal' : 'Guardada cifrada (AES-256)' });
    };
    /** Administración carga el QR de ARCA y se envía al afiliado (con el aviso de la Clave Fiscal si la usó la empresa, que se destruye). */
    const qrArca = (f, h) => {
      const d = doc(f, 'qr_arca', { subidoPor: ADM.nombre, subidoPorId: ADM.id, subidoEn: iso(h) });
      const msj = V.mensajeQrArca(f, { link: `https://tu-dominio.com.ar/qr/${f.numero}` });
      const habiaClave = !!f.arca.clave;
      Object.assign(f.arca, { estado: 'finalizada', qr: { docId: d.id, sha256: d.sha256, subidoEn: iso(h), enviadoEn: iso(h), enviadoPor: { id: ADM.id, nombre: ADM.nombre }, canales: ['whatsapp', 'email'], conAvisoClave: msj.conAvisoClave, mensaje: msj.texto } });
      if (habiaClave) Object.assign(f.arca, { clave: null, tieneClave: false, purgadaEn: iso(h) });
      paso(f, 'por_aprobar', ADM, h, `QR de ARCA enviado${msj.conAvisoClave ? ' con el aviso de la Clave Fiscal' : ''}`);
      f.historial.push({ en: iso(h), por: ADM.nombre, accion: 'QR de ARCA enviado al afiliado', detalle: msj.conAvisoClave ? 'Con el aviso para cambiar la Clave Fiscal' : 'Autogestión: sin aviso de Clave Fiscal' });
    };
    const aprobar = (f, h) => {
      const hashCierre = V.verificarCadena(db, f).hashActual;
      paso(f, 'aprobada', ADM, h, 'Cierre definitivo');
      Object.assign(f, { aprobadaEn: iso(h), aprobadaPor: { id: ADM.id, nombre: ADM.nombre }, hashCierre });
      const a = V.afiliadoDesde(db, f, { nuevoId: id, hoy: fechas.sumarDias(hoy, -Math.floor(h / 24)) });
      db.afiliados.push(a);
      // La Ficha ya tiene que estar guardada: el alta de credenciales lee sus requisitos (QR, aporte, contrato)
      add(f);
      f.afiliadoId = a.id;
      // Credenciales: alta según el plan (PMO y Plan Único se activan en el acto; Génesis espera la 1.ª cuota)
      const r = credAlta
        ? credAlta.opsAltaDesdeFicha(db, f, { hoy: fechas.sumarDias(hoy, -Math.floor(h / 24)), ahora: iso(h), nuevoId: id, usuario: { id: null, nombre: 'Aprobación de Ficha' } })
        : cred.opsEmitir(db, { hoy, afiliadoIds: [a.id], nuevoId: id, usuario: 'sistema' });
      ['altasCredencial', 'papelesCredencial', 'historialCredencial'].forEach((c) => { if (!Array.isArray(db[c])) db[c] = []; });
      r.ops.forEach((op) => { if (op.op === 'insert') db[op.col].push(op.rec); else { const x = db[op.col].find((y) => y.id === op.id); if (x) Object.assign(x, op.patch); } });
      const c = V.comisionDe(db, f, { nuevoId: id, hoy });
      db.comisiones.push(c);
      f.comision = { id: c.id, monto: c.monto, estado: c.estado };
      const ev = { id: id('evt'), tipo: 'ficha.aprobada', payload: { fichaId: f.id, numero: f.numero, unidad: f.unidad, modalidad: f.modalidad }, creadoEn: iso(h), entregas: [{ destino: 'interno:padron', estado: 'ok', intentos: 1, resultado: { afiliadoId: a.id, numero: a.numero } }, { destino: 'interno:credenciales', estado: 'ok', intentos: 1, resultado: Object.assign({ emitidas: r.emitidas }, r.alta ? { alta: r.activada ? 'activada' : r.falta } : {}) }, { destino: 'interno:comisiones', estado: 'ok', intentos: 1, resultado: { comisionId: c.id, monto: c.monto } }, { destino: 'https://erp.ejemplo.com/webhooks/care', estado: 'ok', intentos: 1, resultado: { http: 200 } }] };
      db.eventos.push(ev);
      f.triggers = { eventoId: ev.id, entregas: ev.entregas.map((x) => ({ destino: x.destino, estado: x.estado, resultado: x.resultado })) };
      f.historial.push({ en: iso(h), por: ADM.nombre, accion: 'Cierre definitivo', detalle: 'Alta en el padrón, credenciales y comisión' });
    };
    /** Medio de pago (solo Génesis, con la Ficha Aprobada): enlace seguro y adhesión, simulados como en el panel. */
    const enlacePago = (f, h) => {
      const r = V.enviarEnlacePago(f, ADM, { ahora: iso(h) });
      f.historial.push({ en: iso(h), por: ADM.nombre, accion: 'Enlace seguro de pago enviado', detalle: `${V.modalidadPagoDe(f).nombre} · ${V.canalesTexto(r.canales)} (simulado: sin pasarela de pago conectada)` });
    };
    const adhesionPago = (f, h) => {
      V.registrarAdhesion(f, ADM, { ahora: iso(h) });
      f.historial.push({ en: iso(h), por: ADM.nombre, accion: 'Medio de pago adherido', detalle: `${V.modalidadPagoDe(f).nombre} (simulado)` });
    };
    const P = (nombre, apellido, dni, edad, sexo = 'F') => ({ nombre, apellido, dni: String(dni), nacimiento: nac(edad), sexo });
    const hijo = (nombre, apellido, dni, edad) => ({ nombre, apellido, dni: String(dni), nacimiento: nac(edad), vinculo: 'Hijo/a' });
    const conyuge = (nombre, apellido, dni, edad) => ({ nombre, apellido, dni: String(dni), nacimiento: nac(edad), vinculo: 'Cónyuge' });
    const add = (f) => { if (!db.fichas.includes(f)) db.fichas.push(f); return f; };
    const B = BROKERS;

    // Molina (10): en la llamada contó que su esposa toma levotiroxina, que no estaba en la DDJJ del broker (la agregó al firmar)
    const MOLINA = {
      duracionMin: 13,
      transcripcion: { respuestas: { s_cronicas: 'Yo tengo diabetes tipo 2, desde hace años. Mi señora tiene hipotiroidismo.', s_medicacion: 'Yo tomo metformina, 850 por día. Y mi señora, Silvia, toma levotiroxina para la tiroides.', s_internaciones: 'No, ninguno de los dos.' } },
      tildes: {
        s_cronicas: { valor: 'si', aclaracion: 'Titular: diabetes tipo 2 · Cónyuge: hipotiroidismo (no figura en la DDJJ)' },
        s_medicacion: { valor: 'si', aclaracion: 'Titular: metformina 850 mg · Cónyuge: levotiroxina (no figura en la DDJJ)' }
      },
      comentarios: 'La cónyuge, Silvia, toma levotiroxina por hipotiroidismo y no estaba en la DDJJ que cargó el broker. Le pedí que lo declare al firmar la DDJJ. El resto coincide.',
      informe: {
        semaforo: 'inconsistencias',
        resumen: 'La llamada coincide con la DDJJ en la diabetes y la metformina del titular. La cónyuge, Silvia Molina, tiene hipotiroidismo y toma levotiroxina todos los días: eso no figura en la DDJJ que cargó el broker (la DDJJ en papel sí menciona hipotiroidismo).',
        comparativo: [
          { tema: 'Diabetes o metabólica', persona: 'Titular: Ricardo Molina', ddjj: 'Diabetes tipo 2', audio: 'Mencionó: «Yo tengo diabetes tipo 2, desde hace años»', estado: 'coincide' },
          { tema: 'Medicación habitual', persona: 'Titular: Ricardo Molina', ddjj: 'Metformina 850 mg', audio: 'Mencionó: «Yo tomo metformina, 850 por día»', estado: 'coincide' },
          { tema: 'Diabetes o metabólica', persona: 'Cónyuge: Silvia Molina', ddjj: 'No declara', audio: 'Mencionó: «Mi señora tiene hipotiroidismo»', estado: 'no_declarado' },
          { tema: 'Medicación habitual', persona: 'Cónyuge: Silvia Molina', ddjj: 'No declara', audio: 'Mencionó: «Mi señora, Silvia, toma levotiroxina para la tiroides»', estado: 'no_declarado' },
          { tema: 'Internaciones o cirugías', persona: 'Grupo familiar', ddjj: 'No declara', audio: 'Lo negó: «No, ninguno de los dos»', estado: 'coincide' }
        ],
        observaciones: [
          { parametroId: 'p_no_declarado', detalle: 'La cónyuge toma levotiroxina todos los días por hipotiroidismo: es medicación crónica y no figura en la DDJJ del broker.', gravedad: 'alta' },
          { parametroId: 'p_contradicciones', detalle: 'Para la cónyuge, la DDJJ dice «No» en enfermedades metabólicas y en medicación habitual, pero en la llamada se mencionaron las dos.', gravedad: 'alta' },
          { parametroId: 'p_datos', detalle: 'El empleador y el grupo familiar que nombró coinciden con la Ficha.', gravedad: 'info' }
        ],
        fragmentos: [
          { texto: 'Mi señora tiene hipotiroidismo.', motivo: 'No figura en la DDJJ' },
          { texto: 'Y mi señora, Silvia, toma levotiroxina para la tiroides.', motivo: 'Medicación crónica no declarada' }
        ]
      }
    };

    // 1. Borrador del broker de la demostración (le faltan documentos)
    add(nueva({ modalidad: 'hibrido', broker: B.demo, horas: 4, titular: P('Camila', 'Rossi', 38201456, 31), familiares: [hijo('Mateo', 'Rossi', 55012345, 4)], sinDocs: ['codem', 'sabana', 'cdil', 'cert_negativa', 'partida', 'consentimiento'] }));
    // 2. Observada con comentario: falta un documento de la cónyuge (la administrativa habilitó solo ese documento)
    add((() => { const x = nueva({ modalidad: 'directo', broker: B.demo, horas: 60, titular: P('Martín', 'Acosta', 32456789, 39, 'M'), familiares: [conyuge('Lucía', 'Pérez', 33567890, 37)] }); enviar(x, 58); tomar(x, 50); V.observar(db, x, AUD.manana, { motivoId: 'obs-doc', comentario: 'El DNI de la cónyuge está cortado: subí el dorso completo.', permisos: ['doc:dni_familiar'], ahora: iso(40) }); x.historial.push({ en: iso(40), por: AUD.manana.nombre, accion: 'Observada', detalle: x.observacion.motivo }, { en: iso(40), por: AUD.manana.nombre, accion: 'Correcciones habilitadas', detalle: V.textoCorrecciones(x) }); return x; })());
    // 3. Ingresada: la sábana no coincide con los aportes declarados
    add((() => { const x = nueva({ modalidad: 'hibrido', broker: B.lucas, horas: 6, titular: P('Florencia', 'Gómez', 35987654, 34), familiares: [hijo('Tiago', 'Gómez', 54321987, 6)], aporteReal: 26000 }); enviar(x, 5); return x; })());
    // 4. Ingresada · Plan Único sin observaciones (turno tarde)
    add((() => { const x = nueva({ modalidad: 'unico', broker: B.vale, horas: 3, titular: P('Diego', 'Fernández', 30111444, 44, 'M') }); enviar(x, 2, 'tarde'); return x; })());
    // 5. En Administración de Auditoría hace más de 24 h (demorada) · Directo con hipertensión declarada
    add((() => { const x = nueva({ modalidad: 'directo', broker: B.lucas, horas: 30, titular: P('Gabriela', 'López', 27888999, 52), si: { titular: { cardio: 'Hipertensión arterial controlada', medicacion: 'Enalapril 10 mg por día' } } }); enviar(x, 30); tomar(x, 28); return x; })());
    // 6. Celius · el DNI leído no coincide con la fecha de nacimiento tipeada (el broker ve la alerta)
    add((() => { const x = nueva({ unidad: 'celius', modalidad: 'pmo', broker: B.demo, horas: 8, titular: P('Julieta', 'Paz', 37456321, 29), dniLeido: { nacimiento: '14/03/1995' } }); enviar(x, 7); tomar(x, 5); return x; })());
    // 7. Auditoría telefónica pendiente (Plan Único): el broker subió una videollamada de respaldo; la auditora elige cómo valida
    add((() => { const x = nueva({ modalidad: 'unico', broker: B.demo, horas: 50, titular: P('Valentina', 'Suárez', 39222111, 28), video: true }); enviar(x, 48); ingreso(x, 30); return x; })());
    // 8. MyC · Contrato PMO y DDJJ esperando la firma del afiliado (ya vio el enlace)
    add((() => { const x = nueva({ unidad: 'myc', modalidad: 'pmo', broker: B.lucas, horas: 80, titular: P('Javier', 'Ramírez', 31555666, 41, 'M'), familiares: [conyuge('Paula', 'Ramírez', 32666777, 40), hijo('Sofía', 'Ramírez', 51234567, 11)] }); enviar(x, 78); ingreso(x, 70); telefonica(x, 40, { antesDe: 30 }); x.firmaAfiliado = { estado: 'vista', enviadoEn: iso(30), vistaEn: iso(8), canales: ['whatsapp', 'email'], documentos: [], hashFicha: V.hashFicha(db, x), demo: true }; return x; })());
    // 9. Auditoría Médica: falta el sello de la auditora (Directo: firmó el afiliado)
    add((() => { const x = nueva({ modalidad: 'directo', broker: B.vale, horas: 70, titular: P('Agustina', 'Herrera', 40111222, 26) }); enviar(x, 68); ingreso(x, 50); firmar(x, 'afiliado', 10); return x; })());
    // 10. Auditoría Médica: espera al Médico Auditor · diabetes declarada y la DDJJ en papel dice algo más (no admite «caso simple»)
    add((() => { const x = nueva({ modalidad: 'hibrido', broker: B.demo, horas: 110, titular: P('Ricardo', 'Molina', 25444333, 58, 'M'), familiares: [conyuge('Silvia', 'Molina', 26555444, 56)], si: { titular: { metabolica: 'Diabetes tipo 2', medicacion: 'Metformina 850 mg' } }, ddjjPapel: ['Diabetes', 'Hipotiroidismo'] }); enviar(x, 108); ingreso(x, 90); telefonica(x, 70, Object.assign({ antesDe: 30 }, MOLINA)); ddjjAfiliado(x, 30, { fam1: { medicacion: 'Levotiroxina 50 mcg' } }); firmar(x, 'afiliado', 30); firmar(x, 'auditora', 12); return x; })());
    // 11. MyC · Auditoría Médica sin preexistencias: candidata al override (fuera de horario). La validación fue la videollamada que subió el broker
    add((() => { const x = nueva({ unidad: 'myc', modalidad: 'pmo', broker: B.vale, horas: 40, titular: P('Sebastián', 'Luna', 34567123, 35, 'M'), video: true }); enviar(x, 39, 'tarde'); ingreso(x, 34); telefonica(x, 20, { videoBroker: true, antesDe: 12 }); firmar(x, 'afiliado', 12); firmar(x, 'auditora', 6); return x; })());
    // 12. Estado 4 · Administración: falta pedir la Clave Fiscal (Plan Único: sellaron auditora y médico)
    add((() => { const x = nueva({ modalidad: 'unico', broker: B.lucas, horas: 160, titular: P('Mariana', 'Ibarra', 34777888, 36) }); enviar(x, 158); ingreso(x, 140); telefonica(x, 120, { antesDe: 100 }); firmarHasta(x, 100); return x; })());
    // 13. Estado 4 · Clave Fiscal pedida al broker de la demostración: la completa en su ficha (o informa la autogestión)
    add((() => { const x = nueva({ modalidad: 'unico', broker: B.demo, horas: 120, titular: P('Lorena', 'Castro', 33998877, 37) }); enviar(x, 118); ingreso(x, 104); telefonica(x, 90, { antesDe: 60 }); firmarHasta(x, 60); pedirClave(x, 5, 'La necesitamos para generar el QR del traspaso.'); return x; })());
    // 14. Estado 4 · Celius: el broker ya cargó la Clave Fiscal (cifrada); falta el QR de ARCA
    add((() => { const x = nueva({ unidad: 'celius', modalidad: 'pmo', broker: B.vale, horas: 140, titular: P('Marcos', 'Giménez', 32111999, 40, 'M') }); enviar(x, 138); ingreso(x, 130); telefonica(x, 110, { antesDe: 90 }); firmarHasta(x, 90); pedirClave(x, 40); cargarClave(x, 12); return x; })());
    // 15. Cierre definitivo pendiente · Híbrido aprobado por override del Administrador Principal, QR enviado con el aviso de la Clave Fiscal
    add((() => { const x = nueva({ modalidad: 'hibrido', broker: B.vale, horas: 220, titular: P('Laura', 'Vega', 33123987, 38), familiares: [hijo('Emma', 'Vega', 52345678, 9)] }); enviar(x, 218); ingreso(x, 200); telefonica(x, 180, { antesDe: 160 }); firmar(x, 'afiliado', 160); firmar(x, 'auditora', 150); firmar(x, 'override', 140, { motivo: V.MOTIVOS_OVERRIDE[0], comentario: 'Sábado: el Médico Auditor no está de guardia.' }); pedirClave(x, 100); cargarClave(x, 60); qrArca(x, 20); return x; })());
    // 16 a 18. Aprobadas: alta en el padrón, credenciales y comisión
    add((() => { const x = nueva({ modalidad: 'directo', broker: B.demo, horas: 300, titular: P('Tomás', 'Navarro', 36444555, 33, 'M') }); enviar(x, 298); ingreso(x, 280); firmarHasta(x, 250); aprobar(x, 240); enlacePago(x, 236); adhesionPago(x, 200); return x; })());
    add((() => { const x = nueva({ modalidad: 'hibrido', broker: B.lucas, horas: 400, titular: P('Carolina', 'Benítez', 31987321, 42), familiares: [conyuge('Pablo', 'Benítez', 30876543, 44)] }); enviar(x, 398); ingreso(x, 380); telefonica(x, 360, { antesDe: 330 }); firmarHasta(x, 330); pedirClave(x, 320); cargarClave(x, 312, { autogestion: true }); qrArca(x, 300); aprobar(x, 290); return x; })());
    add((() => { const x = nueva({ unidad: 'celius', modalidad: 'pmo', broker: B.demo, horas: 350, titular: P('Andrea', 'Sosa', 30222999, 46) }); enviar(x, 348); ingreso(x, 344); telefonica(x, 320, { antesDe: 300 }); firmarHasta(x, 300); pedirClave(x, 292); cargarClave(x, 286); qrArca(x, 280); aprobar(x, 270); return x; })());
    // 19. Rechazada: DNI adulterado → lista negra del CUIT del titular y de los DNI de todo el grupo
    add((() => {
      const x = nueva({ modalidad: 'hibrido', broker: B.vale, horas: 500, titular: P('Hernán', 'Quiroga', 28456123, 45, 'M'), familiares: [conyuge('Mónica', 'Quiroga', 29567234, 43)], dniLeido: { dni: '28.456.128' } });
      enviar(x, 498); tomar(x, 490);
      const r = V.rechazar(db, x, AUD.manana, { motivoId: 'rec-adulterada', comentario: 'El número del DNI no coincide con el declarado y la foto presenta signos de adulteración.', nuevoId: id, ahora: iso(470) });
      db.listaNegra.push(...r.entradas);
      x.historial.push({ en: iso(470), por: AUD.manana.nombre, accion: 'Rechazada', detalle: 'Lista negra' });
      return x;
    })());
    // 20. Observada sin comentario (el broker ve el motivo y el aviso estándar): puede corregir el aporte y subir la sábana
    add((() => { const x = nueva({ unidad: 'myc', modalidad: 'pmo', broker: B.demo, horas: 26, titular: P('Ezequiel', 'Romero', 35111888, 37, 'M'), aporteReal: 30000 }); enviar(x, 25); tomar(x, 22); V.observar(db, x, AUD.manana, { motivoId: 'obs-sabana', permisos: ['laboral', 'doc:sabana'], ahora: iso(18) }); x.historial.push({ en: iso(18), por: AUD.manana.nombre, accion: 'Observada', detalle: x.observacion.motivo }, { en: iso(18), por: AUD.manana.nombre, accion: 'Correcciones habilitadas', detalle: V.textoCorrecciones(x) }); return x; })());
    // 21. Desistida
    add((() => { const x = nueva({ modalidad: 'directo', broker: B.lucas, horas: 90, titular: P('Rocío', 'Méndez', 41333222, 24) }); enviar(x, 88); paso(x, 'desistida', AUD.manana, 70, 'Decidió quedarse en su obra social.'); x.cerradaEn = iso(70); x.historial.push({ en: iso(70), por: AUD.manana.nombre, accion: 'Desistida', detalle: 'Decidió quedarse en su obra social.' }); return x; })());
    // 22. Borrador del broker de la demostración · Plan Único con un aporte que no llega al mínimo PMO ($ 17.000): la alerta frena el envío
    add(nueva({ modalidad: 'unico', broker: B.demo, horas: 2, titular: P('Nicolás', 'Ferreyra', 40888123, 27, 'M'), laboral: { aportePerCapita: 15000 } }));
    // 23. Rechazada en «2. Auditoría telefónica / Contratos»: en la llamada reconoció un tratamiento que no declaró en la DDJJ → lista negra
    add((() => {
      const x = nueva({ unidad: 'celius', modalidad: 'pmo', broker: B.lucas, horas: 260, titular: P('Gustavo', 'Cardozo', 27333444, 50, 'M'), familiares: [hijo('Bruno', 'Cardozo', 47123456, 15)] });
      enviar(x, 258, 'tarde'); ingreso(x, 255);
      telefonica(x, 225, {
        resultado: 'no_conforme', duracionMin: 16, antesDe: 214,
        transcripcion: { respuestas: { s_tratamientos: 'Bueno... (silencio) Sí, estoy haciendo quimioterapia desde hace dos meses. No lo puse porque pensé que no hacía falta.', ddjj: 'La completé con el asesor... no puse lo del tratamiento.' } },
        tildes: { s_tratamientos: { valor: 'si', aclaracion: 'Titular: quimioterapia en curso desde hace 2 meses (no figura en la DDJJ)' }, ddjj: { valor: 'no', aclaracion: 'No la ratifica: falta el tratamiento oncológico' } },
        comentarios: 'En la llamada reconoció que hace quimioterapia desde hace dos meses. No figura en la DDJJ de salud y no la ratifica. Dudó bastante antes de contestar.'
      });
      const r = V.rechazar(db, x, AUD.tarde, { motivoId: 'rec-ddjj', comentario: 'En la auditoría telefónica reconoció un tratamiento oncológico que no figura en la DDJJ de salud.', nuevoId: id, ahora: iso(214) });
      db.listaNegra.push(...r.entradas);
      x.historial.push({ en: iso(214), por: AUD.tarde.nombre, accion: 'Rechazada', detalle: 'Lista negra' });
      return x;
    })());
    // 24. Génesis Directo aprobado: el enlace seguro para adherir el medio de pago ya salió (falta que el afiliado lo use)
    add((() => { const x = nueva({ modalidad: 'directo', broker: B.vale, horas: 180, titular: P('Sofía', 'Delgado', 38654321, 30), os: '126205', pago: 'mercado_pago' }); enviar(x, 178); ingreso(x, 160); firmarHasta(x, 130); aprobar(x, 120); enlacePago(x, 100); return x; })());
    // 25 a 27. Aprobadas con grupo familiar: el titular quedó activo definitivo y la familia, con credenciales provisorias por 15 días
    const fam = (nombre, apellido, dni, edad, vinculo) => ({ nombre, apellido, dni: String(dni), nacimiento: nac(edad), vinculo });
    // 25. Care Salud · Plan Único: aprobada hace 6 días (faltan 9 días); un hijo ya mandó el DNI y al cónyuge se lo observaron
    add((() => { const x = nueva({ modalidad: 'unico', broker: B.vale, horas: 330, titular: P('Verónica', 'Aguirre', 31245678, 39), familiares: [conyuge('Martín', 'Aguirre', 30234567, 41), hijo('Lucía', 'Aguirre', 50123456, 12), hijo('Benjamín', 'Aguirre', 53456789, 7)] }); enviar(x, 328); ingreso(x, 310); telefonica(x, 290, { antesDe: 270 }); firmarHasta(x, 270); pedirClave(x, 250); cargarClave(x, 240); qrArca(x, 160); aprobar(x, 149); return x; })());
    // 26. MyC · PMO: aprobada hace 16 días; la concubina y el menor a cargo no mandaron sus papeles y se suspendieron solas
    add((() => { const x = nueva({ unidad: 'myc', modalidad: 'pmo', broker: B.lucas, horas: 560, titular: P('Ramiro', 'Ojeda', 29876123, 43, 'M'), familiares: [fam('Daniela', 'Suárez', 31876234, 38, 'Concubino/a'), fam('Thiago', 'Ojeda', 56789012, 5, 'Menor a cargo')] }); enviar(x, 558); ingreso(x, 540); telefonica(x, 520, { antesDe: 480 }); firmarHasta(x, 480); pedirClave(x, 450); cargarClave(x, 440, { autogestion: true }); qrArca(x, 400); aprobar(x, 387); return x; })());
    // 27. Celius · PMO: aprobada hace 13 días (faltan 2 días): el hijo subió solo el frente del DNI
    add((() => { const x = nueva({ unidad: 'celius', modalidad: 'pmo', broker: B.vale, horas: 480, titular: P('Cecilia', 'Ponce', 33445566, 36), familiares: [hijo('Joaquín', 'Ponce', 52987654, 10)] }); enviar(x, 478); ingreso(x, 460); telefonica(x, 440, { antesDe: 400 }); firmarHasta(x, 400); pedirClave(x, 380); cargarClave(x, 372); qrArca(x, 330); aprobar(x, 314); return x; })());
    // 28 a 32. En «2. Auditoría telefónica / Contratos»: la bandeja de la auditora telefónica. Cada una se corre hacia
    // atrás las horas justas para que sus intentos de llamado caigan dentro de la franja (por ejemplo, un lunes temprano,
    // hasta el sábado a la tarde)
    const corrida = (...hs) => { for (let k = 0; k <= 240; k += 1) if (hs.every((x) => tel.enFranja(iso(x + k), FRANJA))) return k; return 0; };
    // 28. Care Salud · Plan Único: para llamar; no atendió (con preaviso por WhatsApp) y después daba ocupado
    add((() => { const c = corrida(24, 3); const x = nueva({ modalidad: 'unico', broker: B.lucas, horas: 34 + c, titular: P('Alejandra', 'Ruiz', 36222444, 34), familiares: [hijo('Santino', 'Ruiz', 54888111, 8)] }); enviar(x, 32 + c); ingreso(x, 28 + c); telefonica(x, 1 + c, { resultado: null, intentos: [{ h: 24 + c, resultado: 'no_atendio', preaviso: 'enviado', nota: 'Le dejé el preaviso por WhatsApp.' }, { h: 3 + c, resultado: 'ocupado', preaviso: 'enviado' }] }); return x; })());
    // 29. Celius · PMO: recién llegada, todavía sin llamar
    add((() => { const x = nueva({ unidad: 'celius', modalidad: 'pmo', broker: B.demo, horas: 12, titular: P('Pablo', 'Domínguez', 31444222, 45, 'M') }); enviar(x, 10); ingreso(x, 5); return x; })());
    // 30. MyC · PMO: la auditora ya respondió todo; en la llamada dijo que toma levotiroxina (no figura en la DDJJ)
    add((() => {
      const c = corrida(2);
      const x = nueva({ unidad: 'myc', modalidad: 'pmo', broker: B.vale, horas: 26 + c, titular: P('Graciela', 'Torres', 29333111, 47) });
      enviar(x, 24 + c); ingreso(x, 20 + c);
      telefonica(x, 0.5 + c, {
        resultado: null, informe: 'reglas', duracionMin: 11,
        intentos: [{ h: 2 + c, resultado: 'atendio', preaviso: 'enviado' }],
        transcripcion: { conMencion: true },
        tildes: { s_medicacion: { valor: 'si', aclaracion: 'Levotiroxina todos los días (no figura en la DDJJ)' }, s_cronicas: { valor: 'si', aclaracion: 'Tiroides: dijo que es «poca cosa»' } },
        comentarios: 'Dudó en la pregunta de medicación y después dijo que toma levotiroxina para la tiroides todos los días. No lo declaró en la DDJJ.'
      });
      return x;
    })());
    // 31. Care Salud · Génesis Híbrido: cerrada no conforme (le ofrecieron un mes gratis): decide Auditoría comercial
    add((() => {
      const c = corrida(30, 6.3);
      const x = nueva({ modalidad: 'hibrido', broker: B.demo, horas: 40 + c, titular: P('Federico', 'Álvarez', 32777555, 41, 'M'), familiares: [conyuge('Inés', 'Álvarez', 33888666, 39)] });
      enviar(x, 38 + c); ingreso(x, 33 + c);
      telefonica(x, 6 + c, {
        resultado: 'no_conforme', duracionMin: 12,
        intentos: [{ h: 30 + c, resultado: 'no_atendio', preaviso: 'enviado' }, { resultado: 'atendio', preaviso: 'enviado' }],
        transcripcion: { respuestas: { voluntad: 'Sí, lo decidí yo... bueno, el chico que me atendió me dijo que el primer mes me lo regalaban si me pasaba.' } },
        tildes: { voluntad: { valor: 'no', aclaracion: 'Le ofrecieron un mes gratis para afiliarse' } },
        comentarios: 'Dijo que el asesor le ofreció un mes gratis si se afiliaba. El resto de las respuestas coincide con la Ficha y la DDJJ.'
      });
      return x;
    })());
    // 32. Care Salud · Plan Único: pidió que lo llamen otro día (reprogramado dentro de la franja)
    add((() => { const c = corrida(5); const x = nueva({ modalidad: 'unico', broker: B.vale, horas: 22 + c, titular: P('Hugo', 'Peralta', 26111888, 55, 'M') }); enviar(x, 20 + c); ingreso(x, 16 + c); telefonica(x, 1 + c, { resultado: null, intentos: [{ h: 5 + c, resultado: 'reprogramado', preaviso: 'enviado', nota: 'Estaba manejando: pidió que lo llamen otro día a la mañana.', reprogramadoHora: '10:30' }] }); return x; })());
    db.fichas.forEach((x) => V.recalcular(db, x, hoy));

    // Base normativa inicial
    normativa.BASE_INICIAL.forEach((d) => db.normativa.push(Object.assign({}, d, { fragmentos: normativa.fragmentar(d.texto), activo: true, creadoEn: ts, cargadoPor: 'sistema' })));
  }

  /* ---------- Dirección médica: firmas de liquidaciones y compras ----------
     Firma «de demostración» (HMAC-SHA256); con el servidor es Ed25519 con la clave del médico. */
  function firmasDemo(db, { hoy, id }) {
    const F = firmas;
    const CLAVE = cred.hex(cred.sha256('demostracion:firma:direccion-medica'));
    const firmante = { userId: 'demo-medico', usuario: 'medico', nombre: 'Dra. Directora médica (demo)', matricula: 'MN 104.552' };
    const huella = cred.hex(cred.sha256(`pub:${CLAVE}`)).slice(0, 32).replace(/(.{4})(?!$)/g, '$1:');
    const enviado = (quien) => (quien === 'prestaciones' ? { usuario: 'prestaciones', nombre: 'Prestaciones (demo)' } : { usuario: 'contable', nombre: 'Contabilidad (demo)' });
    const nueva = (tipo, refId, { estado, enviadoEn, firmadoEn, quien, mensaje = '', observacion = null }) => {
      const doc = F.documentoDe(db, tipo, refId, {});
      const f = { id: id('fir'), tipo, refId, estado: 'pendiente', documento: doc, hash: F.hashDe(doc), resumen: F.resumenDe(db, tipo, doc), enviadoPor: enviado(quien), enviadoEn, mensaje, firma: null, observacion: null, historial: [{ evento: 'enviado', por: enviado(quien).usuario, en: enviadoEn, detalle: mensaje }] };
      if (estado === 'firmada') {
        const texto = F.textoFirmado(f, firmadoEn);
        f.firma = { algoritmo: 'HMAC-SHA256 (demostración)', valor: cred.hex(cred.hmacSha256(CLAVE, texto)), texto, firmadoEn, huella, claveDemo: CLAVE, firmante };
        f.historial.push({ evento: 'firmado', por: 'medico', en: firmadoEn, detalle: huella });
      }
      if (estado === 'observada') { f.observacion = Object.assign({ por: 'medico', nombre: firmante.nombre }, observacion); f.historial.push({ evento: 'observado', por: 'medico', en: observacion.en, detalle: observacion.texto }); }
      f.estado = estado;
      db.firmas.push(f);
      return f;
    };
    const iso = (fecha, hh = 10) => `${fecha}T${String(hh).padStart(2, '0')}:${String((fecha.charCodeAt(9) * 7) % 60).padStart(2, '0')}:00.000Z`;
    // Liquidaciones ya aprobadas: las firmó la Dirección médica
    db.liquidaciones.filter((q) => q.estado === 'Aprobada' && q.gastoId).forEach((q) => {
      const ap = String(q.aprobadaEn || '').slice(0, 10) || hoy;
      const f = nueva('liquidacion', q.id, { estado: 'firmada', enviadoEn: iso(fechas.sumarDias(ap, -1), 15), firmadoEn: iso(ap, 11), quien: 'prestaciones' });
      Object.assign(q, { firmaId: f.id, aprobadaPor: `${firmante.nombre} (firma médica)` });
      const g = db.gastos.find((x) => x.id === q.gastoId);
      if (g) Object.assign(g, { firmaId: f.id, firmaHash: f.hash });
    });
    // Una liquidación en revisión ya está en la bandeja, con mensaje de Prestaciones
    // La liquidación ambulatoria del mes de un prestador ya está en la bandeja, con mensaje de Prestaciones
    const base = db.liquidaciones.filter((q) => q.estado === 'Aprobada' && q.tipo === 'Ambulatorio').sort((a, b) => String(b.periodo).localeCompare(String(a.periodo)) || (a.lineas || []).length - (b.lineas || []).length)[0];
    let enRev = null;
    if (base && base.periodo < fechas.periodo(hoy)) {
      const per = fechas.sumarMeses(base.periodo, 1);
      const tope = per === fechas.periodo(hoy) ? Math.max(1, Number(hoy.slice(8, 10)) - 1) : 31; // nada en el futuro
      const mover = (f) => fechas.diaDelPeriodo(per, Math.min(tope, Number(String(f).slice(8, 10)) || 1));
      enRev = { id: id('liq'), prestadorId: base.prestadorId, periodo: per, tipo: 'Ambulatorio', estado: 'En revisión', factura: Object.assign({}, base.factura, { numero: String(Number(base.factura.numero || 0) + 1).padStart(8, '0'), fecha: fechas.sumarDias(`${per}-01`, 3) < hoy ? fechas.sumarDias(`${per}-01`, 3) : hoy, importe: 0 }), lineas: (base.lineas || []).map((l) => Object.assign({}, l, { fecha: mover(l.fecha), debitoManual: null, motivoManual: null })), documentoId: null, observaciones: '', creadoEn: new Date().toISOString() };
      enRev.factura.importe = Math.round(enRev.lineas.reduce((t, l) => t + Number(l.importe || 0), 0));
      if (prest.valorizar(db, enRev).alertas.sinAuditoria.length) enRev = null; else db.liquidaciones.push(enRev);
    }
    if (enRev) {
      const f = nueva('liquidacion', enRev.id, { estado: 'pendiente', enviadoEn: iso(fechas.sumarDias(hoy, -1), 17), quien: 'prestaciones', mensaje: 'Débitos por valores superiores al convenio y dos prácticas sin autorización previa. El prestador ya fue notificado.' });
      Object.assign(enRev, { estado: 'En firma', firmaId: f.id });
    }
    // Compras médicas de los últimos meses: las pagadas, firmadas antes del pago; las del mes, en distintas etapas
    const desde = fechas.sumarMeses(fechas.periodo(hoy), -2);
    const pagos = {};
    db.movimientos.forEach((m) => { if (m.tipo === 'egreso' && m.gastoId) pagos[m.gastoId] = Math.min(pagos[m.gastoId] || '9999', m.fecha) === m.fecha ? m.fecha : pagos[m.gastoId] || m.fecha; });
    const compras = db.gastos.filter((g) => g.origen !== 'liquidacion' && !g.anulado && F.requiereFirma(db, g) && g.periodo >= desde).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
    let pendiente = false; let observada = false;
    compras.forEach((g) => {
      if (pagos[g.id]) { const ant = fechas.sumarDias(pagos[g.id], -1) < g.fecha ? g.fecha : fechas.sumarDias(pagos[g.id], -1); nueva('compra', g.id, { estado: 'firmada', enviadoEn: iso(g.fecha, 9), firmadoEn: iso(ant, 12), quien: 'contable' }); return; }
      if (!pendiente && g.categoriaId === 'medicamentos') { pendiente = true; nueva('compra', g.id, { estado: 'pendiente', enviadoEn: iso(fechas.sumarDias(hoy, -2), 10), quien: 'contable', mensaje: 'Compra mensual de la red de farmacias. Adjunto la factura.' }); return; }
      if (!observada && g.categoriaId === 'insumos') { observada = true; nueva('compra', g.id, { estado: 'observada', enviadoEn: iso(fechas.sumarDias(hoy, -4), 11), quien: 'contable', observacion: { texto: 'Falta el remito firmado por el responsable de consultorios. Adjuntalo y volvé a enviarla.', en: iso(fechas.sumarDias(hoy, -3), 9) } }); }
    });
  }

  /* ---------- Credenciales digitales: emisiones, vencimientos, avisos, tokens, validaciones y renovaciones ----------
     Usa su propio generador de números para no alterar el resto de la demostración. */
  function credencialesDemo(db, { hoy, semilla, id, ts }) {
    const rnd = rng(semilla + 13);
    const ent = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
    const sinTildes = (x) => String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
    const OS = modelo.LISTAS.obrasSocialesOrigen.slice(0, -1);
    const aplicar = (ops) => ops.forEach((op) => { if (op.op === 'insert') db[op.col].push(op.rec); else { const r = db[op.col].find((x) => x.id === op.id); if (r) Object.assign(r, op.patch); } });
    const personas = db.afiliados.filter(cred.esPersona);
    // Datos que usa la credencial: ids estables del grupo, obra social de origen y email
    personas.forEach((a) => {
      a.integrantes = (a.integrantes || []).map((x, k) => Object.assign({ id: `${a.id}-m${k}` }, x));
      a.obraSocialOrigen = rnd() < 0.62 ? pick(OS.slice(1)) : OS[0];
      if (!a.email && rnd() < 0.7) a.email = `${sinTildes(a.nombre)}.${sinTildes(a.apellido)}${ent(1, 99)}@example.com`;
    });
    // Emisión escalonada: la mayoría vigente, algunas por vencer y otras vencidas
    personas.filter((a) => a.estado === 'activo' || a.estado === 'suspendido').forEach((a) => {
      const r = rnd();
      const dias = r < 0.84 ? ent(10, 330) : r < 0.91 ? ent(352, 362) : ent(368, 430);
      const emision = fechas.sumarDias(hoy, -dias) < a.alta ? a.alta : fechas.sumarDias(hoy, -dias);
      const estado = a.estado;
      a.estado = 'activo'; // la emisión es para afiliados activos; después vuelve a su estado
      const e = cred.opsEmitir(db, { hoy: emision, afiliadoIds: [a.id], nuevoId: id, usuario: 'comercial' });
      e.ops.forEach((op) => { op.rec.creadoEn = `${emision}T12:00:00.000Z`; });
      aplicar(e.ops);
      a.estado = estado;
    });
    // La revisión diaria marca las vencidas y genera los avisos (como si se hubieran enviado)
    const rev = cred.revisar(db, hoy);
    aplicar(rev.ops);
    rev.avisos.forEach((av) => {
      const a = cred.titularDe(db, av.afiliadoId);
      const venc = av.credencialIds.map((x) => db.credenciales.find((c) => c.id === x).vencimiento).sort()[0];
      const fecha = `${av.tipo === 'vencida' ? fechas.sumarDias(venc, 1) : fechas.sumarDias(venc, -15) < hoy ? fechas.sumarDias(venc, -15) : hoy}T${String(ent(8, 10)).padStart(2, '0')}:0${ent(0, 9)}:00.000Z`;
      const cel = String(a.telefono || '').replace(/\D/g, '');
      [['email', a.email ? `${a.email[0]}•••@example.com` : ''], ['whatsapp', cel.length >= 10 ? `+54 9 •••• ${cel.slice(-4)}` : '']].forEach(([canal, destino]) => {
        const falla = destino && rnd() < 0.06;
        db.avisosCredencial.push({ id: id('avi'), tipo: av.tipo, canal, afiliadoId: a.id, credencialIds: av.credencialIds, destino, estado: !destino ? 'sin_destino' : falla ? 'error' : canal === 'whatsapp' ? pick(['entregado', 'leido', 'leido']) : 'enviado', detalle: !destino ? (canal === 'email' ? 'El titular no tiene email cargado.' : 'El titular no tiene un celular válido para WhatsApp.') : falla ? (canal === 'email' ? 'El servidor de correo rechazó la dirección.' : '131026 · Message undeliverable') : canal === 'whatsapp' ? 'Enviado por WhatsApp Cloud API' : 'Enviado', mensajeId: canal === 'whatsapp' && destino ? `wamid.demo${id('w')}` : '', intentos: falla ? 3 : 1, fecha, ultimoIntento: fecha });
      });
    });
    db.meta.revisionCredenciales = { fecha: `${hoy}T09:00:00.000Z`, motivo: 'programada', vencidas: rev.ops.filter((o) => o.patch.estado === 'vencida').length, porVencer: rev.avisos.filter((x) => x.tipo === 'por_vencer').reduce((n, x) => n + x.credencialIds.length, 0), avisos: db.avisosCredencial.length, enviados: 0, errores: db.avisosCredencial.filter((x) => x.estado === 'error').length, reintentos: 0 };
    // Validaciones de prestadores y tokens de los últimos 30 días
    const vigentes = db.credenciales.filter((c) => cred.valida(cred.estadoEfectivo(db, c, hoy)));
    const prestadores = db.prestadores || [];
    const nombreP = (p) => p.nombreFantasia || p.razonSocial;
    for (let i = 0; i < 140 && vigentes.length && prestadores.length; i++) {
      const c = pick(vigentes);
      const p = pick(prestadores);
      const dia = fechas.sumarDias(hoy, -ent(0, 29));
      const fecha = `${dia}T${String(ent(11, 22)).padStart(2, '0')}:${String(ent(0, 59)).padStart(2, '0')}:00.000Z`;
      const metodo = rnd() < 0.68 ? 'qr' : 'token';
      const r = rnd();
      const motivo = r < 0.93 ? (metodo === 'qr' ? 'Identidad validada con el QR.' : 'Identidad validada con el token.') : r < 0.97 ? (metodo === 'qr' ? 'El QR venció o no es válido: pedile al afiliado que lo muestre de nuevo.' : 'El token venció: el afiliado tiene que generar uno nuevo.') : 'Token incorrecto.';
      if (metodo === 'token') {
        const creado = new Date(Date.parse(fecha) - ent(30, 200) * 1000).toISOString();
        db.tokensCredencial.push({ id: id('tok'), credencialId: c.id, afiliadoId: c.afiliadoId, numero: c.numero, codigoHash: '', creadoEn: creado, venceEn: new Date(Date.parse(creado) + 5 * 60000).toISOString(), estado: r < 0.93 ? 'usado' : r < 0.97 ? 'vencido' : 'vigente', origen: 'app', dispositivo: pick(['Android', 'iPhone']), generadoPor: 'afiliado', intentosFallidos: r >= 0.97 ? 1 : 0, usadoEn: r < 0.93 ? fecha : null, usadoPor: r < 0.93 ? nombreP(p) : null });
      }
      db.validacionesCredencial.push({ id: id('val'), fecha, metodo, prestadorId: p.id, prestadorNombre: nombreP(p), usuario: '', ip: '', resultado: r < 0.93 ? 'aprobada' : 'rechazada', motivo, credencialId: c.id, afiliadoId: c.afiliadoId, numero: c.numero });
    }
    db.tokensCredencial.forEach((t) => { if (t.estado === 'vigente') t.estado = 'vencido'; });
    db.validacionesCredencial.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
    db.tokensCredencial.sort((a, b) => String(a.creadoEn).localeCompare(String(b.creadoEn)));
    // Pedidos de renovación desde la App: dos pendientes, uno rechazado y uno ya aprobado
    const conVencidas = Array.from(new Set(db.credenciales.filter((c) => c.estado === 'vencida').map((c) => c.afiliadoId))).map((x) => cred.titularDe(db, x)).filter((a) => a && a.estado === 'activo');
    conVencidas.slice(0, 3).forEach((a, k) => {
      const salud = {};
      cred.miembros(a).forEach((m, j) => { salud[m.miembroId] = { condiciones: j === 0 && k === 0 ? 'Hipertensión arterial' : '', medicacion: j === 0 && k === 0 ? 'Enalapril 10 mg' : '', alergias: j === 1 ? 'Penicilina' : '' }; });
      db.renovacionesCredencial.push({ id: id('ren'), afiliadoId: a.id, origen: k === 1 ? 'portal' : 'app', estado: k === 2 ? 'rechazada' : 'pendiente', contacto: { telefono: a.telefono, email: a.email || `${sinTildes(a.nombre)}.${sinTildes(a.apellido)}@example.com`, domicilio: k === 0 ? 'Av. Rivadavia 4820, 3.º B' : a.domicilio || '', localidad: a.localidad }, salud, declaracion: true, creadoEn: `${fechas.sumarDias(hoy, -k - 1)}T1${k}:24:00.000Z`, creadoPor: 'afiliado', revisadoPor: k === 2 ? 'comercial' : null, revisadoEn: k === 2 ? `${fechas.sumarDias(hoy, -1)}T15:10:00.000Z` : null, motivoRechazo: k === 2 ? 'El celular informado no corresponde al titular. Comunicate con nosotros.' : '' });
    });
    const renovar = conVencidas[3];
    if (renovar) {
      const sol = { id: id('ren'), afiliadoId: renovar.id, origen: 'app', estado: 'pendiente', contacto: { telefono: renovar.telefono, email: renovar.email || '', domicilio: renovar.domicilio || '', localidad: renovar.localidad }, salud: {}, declaracion: true, creadoEn: `${fechas.sumarDias(hoy, -6)}T19:02:00.000Z`, creadoPor: 'afiliado', revisadoPor: null, revisadoEn: null, motivoRechazo: '' };
      db.renovacionesCredencial.push(sol);
      const r = cred.opsRenovar(db, renovar.id, { validado: true, medio: 'App del afiliado', contacto: sol.contacto, salud: {} }, { hoy: fechas.sumarDias(hoy, -5), usuario: 'comercial', origen: 'app', solicitudId: sol.id, nuevoId: id });
      if (!r.error) aplicar(r.ops.map((op) => (op.col === 'renovacionesCredencial' ? Object.assign({}, op, { patch: Object.assign({}, op.patch, { revisadoEn: `${fechas.sumarDias(hoy, -5)}T10:30:00.000Z` }) }) : op)));
    }
    void ts;
  }

  /* ---------- Padrón de ARCA/SSS: lotes ya importados para el historial ----------
     La primera carga de Celius y de MyC (hace dos meses) y el padrón del mes pasado de Care Salud, importados
     por Dirección con el mismo archivo de ejemplo del botón «Probar»: así el historial no arranca vacío y el
     ejemplo de este mes muestra cambios de aporte. */
  function padronDemo(db, { hoy, id }) {
    const actual = fechas.periodo(hoy);
    const usuario = { id: 'demo-admin', nombre: 'Diego Andrés Romano', usuario: 'direccion' };
    const bloqueoLegal = (a) => (juridico ? juridico.cambioBloqueado(db, a, { estado: 'baja' }, hoy) : null);
    [
      { unidad: 'celius', meses: -2, dias: -44, hora: '13:12' },
      { unidad: 'myc', meses: -2, dias: -44, hora: '13:31' },
      { unidad: 'care', meses: -1, dias: -14, hora: '12:48' }
    ].forEach((x) => {
      const periodo = fechas.sumarMeses(actual, x.meses);
      // Los afiliados que entraron después de ese período todavía no estaban en el padrón: no cuentan ni se cruzan
      const fin = fechas.ultimoDia(periodo);
      const futuros = db.afiliados.filter((a) => a.estado === 'activo' && a.alta && a.alta > fin);
      futuros.forEach((a) => { a.estado = 'futuro'; });
      try {
        const ej = padron.ejemplo(db, { unidad: x.unidad, periodo, tipo: 'consolidado', hoy, bloqueoLegal });
        const lectura = padron.leerTexto(ej.texto, { codificacion: 'UTF-8', disenos: padron.disenosDe(db) });
        padron.importarLectura(db, lectura, {
          unidad: x.unidad, periodo, tipo: 'consolidado', hoy, nombre: ej.nombre.replace('-ejemplo', ''), tamano: ej.texto.length,
          hash: cred ? cred.hex(cred.sha256(ej.texto)) : '', usuario, nuevoId: id, ahora: `${fechas.sumarDias(hoy, x.dias)}T${x.hora}:00.000Z`, bloqueoLegal
        });
      } finally {
        futuros.forEach((a) => { if (a.estado === 'futuro') a.estado = 'activo'; });
      }
    });
  }

  /* ---------- Credenciales: altas por plan, provisorias de 15 días, robot de avisos y tilde manual ----------
     Repasa día por día las últimas tres semanas con el mismo barrido automático que corre el servidor:
     así la demostración muestra familias en cada momento del circuito (provisorias con la cuenta
     regresiva, papeles en validación u observados, provisorias suspendidas al día 15), una 1.ª cuota
     confirmada, una habilitación manual, una baja manual y una baja del padrón ejecutada. */
  function credencialesAltaDemo(db, { hoy, id }) {
    const CA = credAlta;
    ['altasCredencial', 'papelesCredencial', 'historialCredencial', 'avisosCredencial', 'documentos', 'tokensCredencial'].forEach((c) => { if (!Array.isArray(db[c])) db[c] = []; });
    const aplicar = (ops) => ops.forEach((op) => { if (op.op === 'insert') db[op.col].push(op.rec); else { const r = db[op.col].find((x) => x.id === op.id); if (r) Object.assign(r, op.patch); } });
    const bloquear = (ids, motivo) => db.tokensCredencial.forEach((t) => { if (ids.includes(t.credencialId) && t.estado === 'vigente') Object.assign(t, { estado: 'anulado', motivo }); });
    const OPER = { id: 'demo-credenciales', nombre: 'Sabrina Godoy' };
    const DIR = { id: 'demo-admin', nombre: 'Diego Andrés Romano' };
    const tope = new Date().toISOString();
    const pad = (x) => String(x).padStart(2, '0');
    const dia = (d) => fechas.sumarDias(hoy, d);
    const isoDia = (d, hh, mm = 0) => { const s = `${dia(d)}T${pad(hh)}:${pad(mm)}:00.000Z`; return s > tope ? tope : s; };
    const empresa = (db.config.empresa || {}).nombre || 'Tu prepaga';
    let w = 0;
    // Los avisos del robot, como si ya hubieran salido (en el servidor los manda la mensajería)
    const enviados = (avisos) => avisos.forEach((av) => {
      w += 1;
      if (av.estado === 'pendiente') Object.assign(av, { estado: av.canal === 'whatsapp' ? (w % 3 ? 'leido' : 'entregado') : 'enviado', detalle: av.canal === 'whatsapp' ? 'Enviado por WhatsApp Cloud API' : 'Enviado', mensajeId: av.canal === 'whatsapp' ? `wamid.demo${id('w')}` : '', intentos: 1, ultimoIntento: av.fecha });
      db.avisosCredencial.push(av);
    });
    const avisar = (alta, etapa, hoyAviso, ahora, o = {}) => enviados(CA.avisosEtapa(db, alta, etapa, Object.assign({ hoy: hoyAviso, ahora, nuevoId: id, empresa }, o)).avisos);
    const fichaDe = (dni) => db.fichas.find((f) => f.titular && String(f.titular.dni) === String(dni) && f.afiliadoId);
    const titular = (dni) => { const f = fichaDe(dni); return f ? cred.titularDe(db, f.afiliadoId) : null; };
    const miembro = (a, dni) => (a ? cred.miembros(a).find((m) => String(m.dni) === String(dni)) : null);
    /** Un papel cargado: la foto (de ejemplo) queda en Documentos y el papel, «pendiente de validar». */
    const subir = (a, m, papel, caras, d, hh, origen = 'enlace') => {
      if (!a || !m) return null;
      const archivos = caras.map((cara, k) => {
        const doc = {
          id: id('doc'), entidad: 'credencialPapel', entidadId: a.id, categoria: CA.PAPELES[papel].nombre,
          nombre: papel === 'dni' ? `dni-${cara}-${m.dni}.jpg` : `${papel.replace(/_/g, '-')}-${m.dni}.jpg`, tipo: 'image/jpeg', tamano: 280000 + ((Number(m.dni) + k) % 9) * 41000,
          subidoPor: origen === 'enlace' ? 'Titular (enlace seguro)' : OPER.nombre, subidoEn: isoDia(d, hh), creadoEn: isoDia(d, hh),
          demo: { tipo: 'papel', papel, cara: papel === 'dni' ? cara : null, nombre: m.nombre, dni: m.dni, nacimiento: m.nacimiento, vinculo: m.vinculo || m.parentesco, titular: `${a.nombre} ${a.apellido}` }
        };
        db.documentos.push(doc);
        return { docId: doc.id, nombre: doc.nombre, tipo: doc.tipo, tamano: doc.tamano, cara: papel === 'dni' ? cara : null };
      });
      const r = CA.opsRecibirPapel(db, { afiliadoId: a.id, miembroId: m.miembroId, papel, archivos, origen, usuario: origen === 'enlace' ? null : OPER, ahora: isoDia(d, hh), nuevoId: id });
      aplicar(r.ops);
      return r.papelId;
    };

    // Casos guionados (Fichas de ejemplo aprobadas): A = Care Salud Plan Único (25), B = MyC PMO (26), C = Celius PMO (27)
    const A = titular(31245678);
    const B = titular(29876123);
    const Cc = titular(33445566);
    const tomas = titular(36444555); // Génesis Directo: esperaba la 1.ª cuota
    const carolina = titular(31987321); // Génesis Híbrido: espera la 1.ª cuota (habilitación manual del titular)
    // Un afiliado de antes del circuito de Fichas, con grupo familiar y credenciales vigentes (para la baja manual)
    const legado = db.afiliados.filter((a) => cred.esPersona(a) && a.estado === 'activo' && !CA.altaDe(db, a.id) && cred.miembros(a).length >= 3
      && cred.miembros(a).every((m) => { const c = cred.credencialDe(db, a.id, m.miembroId); return c && cred.estadoEfectivo(db, c, hoy) === 'activa'; }))[4] || null;

    const bienvenidas = new Set();
    let ultimo = null;
    for (let d = -20; d <= 0; d += 1) {
      const fecha = dia(d);
      // Kit de bienvenida de las altas que se activaron solas al aprobarse la Ficha (Plan Único y PMO)
      db.altasCredencial.filter((x) => x.activadaEn && x.activadaEl === fecha && !bienvenidas.has(x.id)).forEach((x) => { bienvenidas.add(x.id); avisar(x, 'bienvenida', fecha, x.activadaEn); });
      // Barrido automático de las 9: activa lo que ya cumple su regla, suspende al día 15 y manda el aviso que toca
      const ahora = isoDia(d, 9, 0);
      const r = CA.planBarrido(db, { hoy: fecha, ahora, nuevoId: id });
      aplicar(r.ops);
      bloquear(r.anular, 'Provisoria suspendida por documentación vencida');
      r.avisos.forEach((av) => { if (av.etapa === 'bienvenida') bienvenidas.add(av.altaId); avisar(CA.altaPorId(db, av.altaId) || av.alta, av.etapa, fecha, ahora); });
      ultimo = { fecha: ahora, motivo: 'programada', activadas: r.activadas.length, suspendidas: r.suspendidas.length, avisos: r.avisos.length };

      if (d === -8 && tomas) {
        // Génesis Directo: Credenciales confirma la 1.ª cuota y el alta se activa en el acto
        const f = fichaDe(36444555);
        const rc = CA.opsCuota(db, tomas.id, { fecha: dia(-9), medio: ventas.modalidadPagoDe(f).nombre, referencia: 'Op. 81234567', usuario: OPER, hoy: fecha, ahora: isoDia(d, 10, 40), nuevoId: id });
        aplicar(rc.ops);
        if (rc.activada) { const x = CA.altaDe(db, tomas.id); bienvenidas.add(x.id); avisar(x, 'bienvenida', fecha, isoDia(d, 10, 41)); }
      }
      if (d === -5 && carolina) {
        // Génesis Híbrido sin la 1.ª cuota: Dirección habilita a mano a la titular (internación programada)
        aplicar(CA.opsManual(db, { afiliadoId: carolina.id, miembroId: carolina.id, accion: 'alta', motivo: 'Excepción autorizada', detalle: 'Internación programada antes de acreditar la 1.ª cuota.', usuario: DIR, hoy: fecha, ahora: isoDia(d, 18, 12), nuevoId: id }).ops);
      }
      if (d === -4 && A) {
        // Familia A: desde el enlace seguro, el DNI de Lucía y el de Martín (frente y dorso)
        subir(A, miembro(A, 50123456), 'dni', ['frente', 'dorso'], d, 21, 'enlace');
        subir(A, miembro(A, 30234567), 'dni', ['frente', 'dorso'], d, 21, 'enlace');
      }
      if (d === -3) {
        if (A) {
          // Credenciales observa el DNI de Martín: el robot le avisa al titular por mail y WhatsApp
          const m = miembro(A, 30234567);
          const p = m && CA.papelesDe(db, A.id, m.miembroId).find((x) => x.papel === 'dni');
          if (p) {
            const ro = CA.opsObservarPapel(db, { papelId: p.id, motivo: 'La imagen está borrosa o no se lee', detalle: 'El dorso salió movido: sacale la foto con buena luz y sin flash.', usuario: OPER, ahora: isoDia(d, 11, 30), nuevoId: id });
            aplicar(ro.ops);
            avisar(CA.altaDe(db, A.id), 'observado', fecha, isoDia(d, 11, 31), { observado: { miembro: m.nombre, papel: CA.PAPELES.dni.nombre, motivo: ro.observacion } });
          }
        }
        if (legado) {
          // Baja manual del último integrante de un grupo de antes del circuito (decisión de Dirección)
          const m = cred.miembros(legado)[cred.miembros(legado).length - 1];
          const rm = CA.opsManual(db, { afiliadoId: legado.id, miembroId: m.miembroId, accion: 'baja', motivo: 'Decisión administrativa / gerencia', detalle: 'Pedido del titular mientras se tramita la baja en el padrón.', usuario: DIR, hoy: fecha, ahora: isoDia(d, 15, 5), nuevoId: id });
          aplicar(rm.ops);
          bloquear(rm.anular, 'Baja manual');
        }
      }
      if (d === -2) {
        // Se valida el DNI de Lucía: su provisoria pasa a Activa definitiva y el robot deja de reclamarle
        const lu = A && miembro(A, 50123456);
        const p = lu && CA.papelesDe(db, A.id, lu.miembroId).find((x) => x.papel === 'dni');
        if (p) aplicar(CA.opsAprobarPapel(db, { papelId: p.id, usuario: OPER, hoy: fecha, ahora: isoDia(d, 10, 15), nuevoId: id }).ops);
        // Familia C: Joaquín subió solo el frente del DNI
        if (Cc) subir(Cc, miembro(Cc, 52987654), 'dni', ['frente'], d, 20, 'enlace');
        // Una baja del padrón ARCA/SSS: Dirección ejecuta la baja de la credencial (las demás quedan pendientes)
        const baja = CA.bajasPendientes(db)[0];
        if (baja) {
          const rb = CA.opsEjecutarBaja(db, baja.id, { usuario: DIR, ahora: isoDia(d, 12, 20), nuevoId: id });
          aplicar(rb.ops);
          bloquear(rb.anular, 'Baja del padrón ARCA/SSS');
        }
      }
      if (d === -1 && A) {
        // Familia A: Benjamín manda el DNI completo (queda pendiente de validar)
        subir(A, miembro(A, 53456789), 'dni', ['frente', 'dorso'], d, 19, 'enlace');
      }
    }
    if (ultimo) db.meta.barridoCredenciales = Object.assign(ultimo, { usuario: 'Robot de seguimiento' });
    db.avisosCredencial.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));

    // Dos pedidos de autorización de familiares del circuito, recibidos hoy: en Autorizaciones se ve el estado de su
    // credencial (Daniela, suspendida por documentación vencida: no se puede aprobar; Joaquín, provisoria por vencer)
    const prestador = db.prestadores.find((p) => p.tipo !== 'Red de Farmacia');
    let nAut = db.autorizaciones.reduce((mx, x) => Math.max(mx, Number(String(x.numero || '').replace(/\D/g, '')) || 0), 0);
    const pedido = (a, dni, practica, codigo, hh, comentario) => {
      const m = miembro(a, dni);
      if (!a || !m) return;
      const en = isoDia(0, hh, 10);
      db.autorizaciones.push({
        id: id('aut'), numero: `AUT-${String(++nAut).padStart(6, '0')}`, afiliadoId: a.id, miembroId: m.miembroId, beneficiario: m.nombre,
        practica, codigo, prestadorId: prestador ? prestador.id : null, origen: 'app', urgente: false, estado: 'pendiente', solicitadaEn: en, resueltaEn: null,
        vence: null, observacion: '', observacionAfiliado: comentario, adjuntos: [],
        historial: [{ estado: 'pendiente', en, por: 'App del afiliado' }], creadoEn: en
      });
    };
    pedido(B, 31876234, 'Ecografía abdominal', '180104', 11, 'Me la pidió la clínica para el control.');
    pedido(Cc, 52987654, 'Kinesiología (10 sesiones)', '250101', 12, '');
  }

  return { generar, VERSION };
});
