/* ==========================================================================
   Sistema de Gestión en Salud · Base normativa para el RAG de Auditoría
   ---------------------------------------------------------------------------
   · Fragmenta leyes, resoluciones y manuales por artículo o párrafo.
   · Búsqueda léxica BM25 en español (sin tildes, sin palabras vacías y con
     raíces simples). En el servidor se combina con embeddings (búsqueda
     vectorial) si hay una clave de Voyage AI; sin ella, alcanza con BM25.
   · Base inicial: resúmenes ORIENTATIVOS de normas y manuales de ejemplo.
     Se reemplazan por los textos oficiales (InfoLEG, Boletín Oficial, SSS)
     y por los manuales reales de la prepaga.
   Sirve en el navegador (SALUD.normativa) y en el servidor (require).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.normativa = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VACIAS = new Set('a al algo algun alguna algunas alguno algunos ante antes aquel aquella como con contra cual cuales cuando de del desde donde durante e el ella ellas ellos en entre era es esa esas ese eso esos esta estan estas este esto estos fue ha hace han hasta hay la las le les lo los mas me mi mis muy no nos o otra otras otro otros para pero por porque que quien se sea segun ser si sin sobre son su sus tambien te tiene tienen todo todos tu un una uno unos y ya'.split(' '));
  const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  /** Raíz simple: saca plurales y terminaciones frecuentes («afiliados» y «afiliado» → «afili»). */
  const raiz = (w) => w.replace(/(aciones|acion|amientos|amiento|mente|idades|idad|ables|able|istas|ista|iones|ion|ados|adas|ado|ada|idos|idas|ido|ida|es|os|as|s)$/, '').slice(0, 9) || w;
  const terminos = (s) => sinTildes(s).split(/[^a-z0-9ñ]+/).filter((w) => w.length > 1 && !VACIAS.has(w)).map(raiz);

  /** Fragmentos de hasta ~900 caracteres, cortando por artículo o párrafo y con un poco de solapamiento. */
  function fragmentar(texto, { max = 900 } = {}) {
    const bloques = String(texto || '').replace(/\r/g, '').split(/\n(?=\s*(?:art[íi]culo|art\.)\s*\d)|\n\s*\n/i).map((b) => b.trim()).filter(Boolean);
    const out = [];
    let actual = '';
    bloques.forEach((b) => {
      if ((actual + '\n\n' + b).length > max && actual) { out.push(actual); actual = actual.slice(-150).replace(/^\S*\s/, '') + '\n\n' + b; } else actual = actual ? `${actual}\n\n${b}` : b;
      while (actual.length > max * 1.6) { out.push(actual.slice(0, max)); actual = actual.slice(max - 150); }
    });
    if (actual) out.push(actual);
    return out;
  }

  /** Índice BM25 de todos los fragmentos de la base. */
  function indexar(documentos) {
    const frags = [];
    documentos.filter((d) => d.activo !== false).forEach((d) => (d.fragmentos || fragmentar(d.texto)).forEach((texto, i) => frags.push({ docId: d.id, titulo: d.titulo, fuente: d.fuente || '', tipo: d.tipo || '', orientativo: !!d.orientativo, i, texto, t: terminos(`${d.titulo} ${texto}`) })));
    const df = {};
    frags.forEach((f) => new Set(f.t).forEach((w) => { df[w] = (df[w] || 0) + 1; }));
    const prom = frags.reduce((s, f) => s + f.t.length, 0) / Math.max(1, frags.length);
    return { frags, df, prom, n: frags.length };
  }
  /** Los k fragmentos más relevantes para la pregunta (BM25, k1 = 1,4, b = 0,75). */
  function buscar(indice, consulta, k = 6) {
    const q = [...new Set(terminos(consulta))];
    if (!q.length || !indice.n) return [];
    const k1 = 1.4, b = 0.75;
    return indice.frags.map((f) => {
      const tf = {};
      f.t.forEach((w) => { tf[w] = (tf[w] || 0) + 1; });
      const puntaje = q.reduce((s, w) => {
        if (!tf[w]) return s;
        const idf = Math.log(1 + (indice.n - indice.df[w] + 0.5) / (indice.df[w] + 0.5));
        return s + idf * ((tf[w] * (k1 + 1)) / (tf[w] + k1 * (1 - b + (b * f.t.length) / indice.prom)));
      }, 0);
      return { docId: f.docId, titulo: f.titulo, fuente: f.fuente, tipo: f.tipo, orientativo: f.orientativo, i: f.i, texto: f.texto, puntaje };
    }).filter((x) => x.puntaje > 0).sort((a, b2) => b2.puntaje - a.puntaje).slice(0, k);
  }

  /** Instrucciones para Claude: responder solo con las fuentes, citar y avisar si no alcanza. */
  const SISTEMA = 'Sos el asistente normativo del equipo de Auditoría de una empresa de medicina prepaga argentina. Respondé en español rioplatense, claro y breve, SOLO con lo que dicen las fuentes que te pasan (leyes, resoluciones de la Superintendencia de Servicios de Salud y manuales internos). Citá cada afirmación. Si las fuentes no alcanzan para responder, decilo y sugerí qué norma o manual habría que cargar. Si una fuente está marcada como resumen orientativo, aclaralo y recomendá verificar con el texto oficial. No inventes números de artículo ni plazos. No es asesoramiento legal.';

  /** Base inicial: resúmenes orientativos (verificar con el texto oficial) y manuales de ejemplo. */
  const BASE_INICIAL = [
    { id: 'nor-26682', titulo: 'Ley 26.682 · Marco regulatorio de la medicina prepaga (resumen orientativo)', fuente: 'Ley 26.682 (InfoLEG) · resumen', tipo: 'ley', orientativo: true, texto: `Objeto. La ley regula a las empresas de medicina prepaga, los planes de adhesión voluntaria y los planes superadores o complementarios por mayor cobertura que comercialicen los agentes del seguro de salud. La autoridad de aplicación es el Ministerio de Salud, a través de la Superintendencia de Servicios de Salud.

Artículo 9. Rescisión. El usuario puede rescindir el contrato en cualquier momento, sin limitación ni penalidad, notificando fehacientemente con treinta días de anticipación. La empresa solo puede rescindirlo cuando el usuario incurra, como mínimo, en la falta de pago de tres cuotas consecutivas o cuando haya falseado la declaración jurada.

Artículo 10. Enfermedades preexistentes. Las enfermedades preexistentes solo pueden establecerse a partir de la declaración jurada del usuario y no pueden ser criterio de rechazo de admisión. La autoridad de aplicación autoriza valores diferenciales debidamente justificados para la admisión de usuarios con enfermedades preexistentes.

Artículo 12. Edad. Para las personas mayores de sesenta y cinco años, la autoridad de aplicación define los porcentajes de aumento según riesgo para los rangos etarios. A quienes tengan más de sesenta y cinco años y una antigüedad mayor a diez años en una o varias entidades, no se les puede aplicar el aumento en razón de su edad.

Cobertura mínima. Las entidades deben cubrir, como mínimo, el Programa Médico Obligatorio (PMO) vigente.` },
    { id: 'nor-pmo', titulo: 'Programa Médico Obligatorio (PMO) (resumen orientativo)', fuente: 'Res. MS 201/2002 y normas complementarias · resumen', tipo: 'resolucion', orientativo: true, texto: `El Programa Médico Obligatorio (PMO) es la canasta básica de prestaciones que deben garantizar los agentes del seguro de salud y, por la Ley 26.682, también las empresas de medicina prepaga como cobertura mínima.

Incluye atención primaria, ambulatoria y de especialidades, internación, salud mental, odontología básica, medicamentos con los porcentajes de cobertura que fija la norma, plan materno infantil y prevención.

En un plan financiado solo con los aportes de ley (como el Plan Único), la cobertura garantizada es el PMO; las prestaciones superadoras requieren un plan con pago adicional.` },
    { id: 'nor-opcion', titulo: 'Opción de cambio de obra social y derivación de aportes (resumen orientativo)', fuente: 'Decreto 504/98 y resoluciones de la SSS · resumen', tipo: 'resolucion', orientativo: true, texto: `Los beneficiarios del sistema de obras sociales pueden ejercer la opción de cambio de obra social. La opción es personal del titular y alcanza a su grupo familiar a cargo.

La opción se tramita ante la Superintendencia de Servicios de Salud por los medios que habilite (presencial o electrónico). La cobertura en la nueva entidad comienza cuando la opción queda efectiva según el cronograma de la Superintendencia.

Para que los aportes de ley se deriven a un plan de una empresa de medicina prepaga, la derivación se hace a través de un agente del seguro de salud con convenio. La diferencia entre el precio del plan y los aportes la paga el afiliado.

Verificar en el texto vigente: frecuencia anual de la opción, plazos de efectividad y documentación exigida.` },
    { id: 'nor-25326', titulo: 'Ley 25.326 · Protección de datos personales de salud (resumen orientativo)', fuente: 'Ley 25.326 (InfoLEG) · resumen', tipo: 'ley', orientativo: true, texto: `Los datos de salud son datos sensibles. Su tratamiento requiere el consentimiento libre, expreso e informado del titular, salvo las excepciones legales, y solo puede hacerse para la finalidad para la que se recolectaron.

Quien trata los datos debe adoptar medidas de seguridad y confidencialidad. El titular tiene derecho de acceso, rectificación, actualización y supresión.

La Agencia de Acceso a la Información Pública es el órgano de control.` },
    { id: 'nor-25506', titulo: 'Ley 25.506 · Firma digital y firma electrónica (resumen orientativo)', fuente: 'Ley 25.506 (InfoLEG) · resumen', tipo: 'ley', orientativo: true, texto: `La firma digital se basa en un certificado emitido por un certificador licenciado y goza de presunción de autoría e integridad.

Artículo 5. Firma electrónica. Es el conjunto de datos electrónicos integrados, ligados o asociados de manera lógica a otros datos electrónicos, utilizado por el signatario como su medio de identificación, que carezca de alguno de los requisitos legales para ser considerada firma digital. En caso de ser desconocida, corresponde a quien la invoca acreditar su validez.

Por eso, en la firma electrónica de contratos conviene guardar evidencia: identidad verificada, código enviado al celular o email, IP, dispositivo, hora, trazo y la huella (hash) del documento firmado.` },
    { id: 'man-auditoria', titulo: 'Manual de auditoría de Fichas (ejemplo de la prepaga)', fuente: 'Manual interno · Auditoría comercial', tipo: 'manual', texto: `Documentación obligatoria. Todas las Fichas: DNI del titular, DDJJ de salud firmada y consentimiento en audio o video. Con familiares: DNI de cada uno y partidas. Plan Único y Génesis Híbrido (con aportes): CODEM, sábana de aportes y CDIL.

Aportes. Se compara el aporte per cápita declarado con el promedio de aportes y contribuciones de los últimos tres meses de la sábana, dividido por las cápitas. Una diferencia mayor al 15 % se observa. Dos o más meses sin aportes en el último semestre también se observan.

Preexistencias. Si la DDJJ declara patologías, tratamientos o internaciones, la Ficha se deriva al Médico Auditor. Las preexistencias no son motivo de rechazo (Ley 26.682, art. 10). Si la DDJJ firmada menciona patologías que no se declararon en la Ficha, se trata como inconsistencia grave.

Turnos. La auditoría documental trabaja en dos turnos: mañana de 7 a 14 h y tarde de 14 a 21 h. Cada Ficha se asigna a la auditora del turno con menos Fichas abiertas.

No aprobada. Por fraude o inconsistencias graves (documentos adulterados, identidad que no coincide, ocultamiento en la DDJJ), la Ficha se califica No aprobada. El CUIT del titular y los DNI de todo el grupo pasan a la lista negra de forma permanente y el sistema bloquea cualquier Ficha futura con esos datos.

Auditoría telefónica. Plan Único y Génesis Híbrido requieren llamada o videollamada grabada: se confirma identidad, conformidad con el plan y el precio, ratificación de la DDJJ y conocimiento del traspaso. El Génesis Directo no lleva llamada.

Firmas. Génesis Híbrido y Directo: firma el afiliado (contrato y DDJJ), después la auditora y por último el Médico Auditor. Plan Único: no hay contrato comercial; firman la auditora y el Médico Auditor sobre la auditoría telefónica. Toda auditoría la valida el Médico Auditor.` },
    { id: 'man-ventas', titulo: 'Manual del broker (ejemplo de la prepaga)', fuente: 'Manual interno · Ventas', tipo: 'manual', texto: `Carga de la Ficha. El broker carga los datos del titular, del grupo familiar y los laborales, elige la modalidad y sube la documentación. Una vez enviada a Auditoría, la Ficha no se puede editar: si Auditoría la observa, solo se pueden agregar los documentos que faltan.

Modalidades. Plan Único: solo aportes de ley, cobertura PMO. Génesis Híbrido: aportes per cápita más una diferencia de bolsillo. Génesis Directo: 100 % de bolsillo, sin aportes.

Comisiones. Se liquidan cuando la Ficha queda aprobada: Plan Único, un monto por cápita; Génesis Híbrido, un monto por cápita más un porcentaje de la primera cuota de bolsillo; Génesis Directo, un porcentaje de la primera cuota.` }
  ];

  return { terminos, fragmentar, indexar, buscar, SISTEMA, BASE_INICIAL, sinTildes };
});
