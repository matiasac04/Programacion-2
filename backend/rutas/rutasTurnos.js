const router = require("express").Router(); // crea un router de Express

const { sql, getPool } = require("../conexion"); // trae SQL y el pool de conexiones
const { jwtMiddleware, requireAdmin } = require("../autenticacion"); // trae los middlewares de JWT y admin
const { errorFecha, errorId, errorTelefono } = require("../validaciones"); // trae las validaciones de fecha, id y teléfono
const { enviarMail, htmlConfirmacionTurno, formatearFecha } = require("../mailer"); // trae el envío de mails y el HTML de confirmación

const MS_24H = 24 * 60 * 60 * 1000; // 24 horas expresadas en milisegundos

const UTC_OFFSET_ARS = -3 * 60 * 60 * 1000; // Argentina está 3 horas atrás de UTC
const inicioDeTurno = (fechaIso, horaInicio) => { // arma la fecha y hora exactas del turno
  const f = new Date(`${String(fechaIso ?? '').trim()}T00:00:00Z`); // toma la fecha en UTC
  if (Number.isNaN(f.getTime())) return null; // si la fecha es inválida, devuelve null
  const [h, m] = String(horaInicio ?? "00:00").slice(0, 5).split(":").map(Number); // separa hora y minutos
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null; // si no son números, devuelve null
  const inicio = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), f.getUTCDate(), h, m, 0, 0) - UTC_OFFSET_ARS); // arma la fecha con el horario de Argentina
  return Number.isNaN(inicio.getTime()) ? null : inicio; // devuelve la fecha o null
};

const tieneMenosDe24h = (fechaIso, horaInicio) => { // dice si falta menos de 24 horas para el turno
  const inicio = inicioDeTurno(fechaIso, horaInicio); // calcula el inicio
  if (!inicio) return false; // si no se pudo calcular, devuelve false
  return inicio.getTime() - Date.now() < MS_24H; // compara con ahora
};

const horarioYaPaso = (fechaIso, horaInicio) => { // dice si el horario ya pasó
  const inicio = inicioDeTurno(fechaIso, horaInicio); // calcula el inicio
  if (!inicio) return false; // si no se pudo calcular, devuelve false
  return inicio.getTime() <= Date.now(); // compara con ahora
};

const normalizarHora = (valor) => { // convierte una hora a HH:MM
  const p = String(valor ?? '').trim().slice(0, 5).split(':').map(Number); // separa hora y minutos
  if (p.length < 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return ''; // si no es válida, devuelve vacío
  if (p[0] < 0 || p[0] > 23 || p[1] < 0 || p[1] > 59) return ''; // si está fuera de rango, devuelve vacío
  return `${String(p[0]).padStart(2, '0')}:${String(p[1]).padStart(2, '0')}`; // devuelve "HH:MM"
};

const SLOTS_POR_DIA = 30; // cada turno ocupa 30 minutos
const SLOTS_FALLBACK = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '15:00', '15:30', '16:00', '16:30', '17:00']; // horarios de respaldo

const aMinutos = (hora) => { // convierte "HH:MM" a minutos
  const p = String(hora ?? '').slice(0, 5).split(':').map(Number); // separa hora y minutos
  return (Number(p[0]) || 0) * 60 + (Number(p[1]) || 0); // devuelve los minutos totales
};
const desdeMinutos = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`; // convierte minutos a "HH:MM"

const slotsAtendiblesDelDia = async (db, idProfesional, diaSemana) => { // busca los horarios de atención de un día
  const rows = await db.request() // prepara la consulta
    .input("idProfesional", sql.Int, idProfesional) // pasa el profesional
    .input("diaSemana", sql.Int, diaSemana) // pasa el día de la semana
    .query(`
      SELECT CONVERT(varchar(5), horaEntrada, 108) AS horaEntrada,
             CONVERT(varchar(5), horaSalida, 108) AS horaSalida
      FROM HorarioLaboral
      WHERE idProfesional = @idProfesional AND diaSemana = @diaSemana
        AND horaEntrada IS NOT NULL AND horaSalida IS NOT NULL
    `); // ejecuta la consulta
  if (rows.recordset.length === 0) return SLOTS_FALLBACK; // si no hay horarios cargados, usa los de respaldo
  const slots = new Set(); // guarda los horarios sin repetir
  for (const r of rows.recordset) { // recorre cada franja horaria
    const desde = aMinutos(r.horaEntrada), hasta = aMinutos(r.horaSalida); // pasa entrada y salida a minutos
    if (hasta < desde) continue; // si la salida es antes, ignora la franja
    for (let m = desde; m <= hasta; m += SLOTS_POR_DIA) slots.add(desdeMinutos(m)); // agrega cada slot de 30 minutos
  }
  return [...slots].sort(); // devuelve los horarios ordenados
};

const estaBloqueado = async (db, idProfesional, fecha, hora) => { // dice si un horario está bloqueado
  const r = await db.request() // prepara la consulta
    .input("idProfesional", sql.Int, idProfesional) // pasa el profesional
    .input("fecha", sql.Date, fecha) // pasa la fecha
    .input("hora", sql.VarChar, hora) // pasa la hora
    .query("SELECT idBloqueo FROM BloqueoHorario WHERE idProfesional = @idProfesional AND fecha = @fecha AND (hora IS NULL OR hora = @hora)"); // busca bloqueo del día completo o de esa hora
  return r.recordset.length > 0; // si encontró algo, está bloqueado
};

const avisarReservaPorMail = async (db, { idCliente, idProfesional, idServicio, fecha, hora }) => { // manda el mail de confirmación
  const r = await new sql.Request(db) // prepara la consulta
    .input("idCliente", sql.Int, idCliente) // pasa el cliente
    .input("idProfesional", sql.Int, idProfesional) // pasa el profesional
    .input("idServicio", sql.Int, idServicio) // pasa el servicio
    .query(`
      SELECT c.email,
             LTRIM(RTRIM(c.nombre + ' ' + ISNULL(c.apellido, ''))) AS cliente,
             LTRIM(RTRIM(p.nombre + ' ' + ISNULL(p.apellido, ''))) AS profesional,
             s.nombre AS servicio, s.precio, s.duracion_minutos
      FROM Cliente c
      CROSS JOIN Profesional p
      CROSS JOIN Servicio s
      WHERE c.idCliente = @idCliente
        AND p.idProfesional = @idProfesional
        AND s.idServicio = @idServicio
    `); // ejecuta la consulta
  if (r.recordset.length === 0) return; // si no encontró datos, no manda nada
  const { email, cliente, profesional, servicio, precio, duracion_minutos } = r.recordset[0]; // separa los datos
  if (!email) return; // si el cliente no tiene mail, no manda nada
  await enviarMail({ // envía el correo
    para: email, // destinatario
    asunto: `Turno reservado: ${formatearFecha(fecha)} a las ${hora} hs`, // asunto
    html: htmlConfirmacionTurno({ cliente, servicio, profesional, fecha, hora, precio, duracion: duracion_minutos }), // cuerpo HTML
  });
};

router.get("/turnos/disponibles", jwtMiddleware, async (req, res) => { // GET protegido: ocupados de un profesional en una fecha
  const { fecha, idProfesional } = req.query; // toma los datos de la URL
  const errFecha = errorFecha(fecha); // valida la fecha
  if (errFecha) return res.status(400).json({ error: errFecha }); // si hay error, 400
  const errId = errorId(idProfesional); // valida el id
  if (errId) return res.status(400).json({ error: errId }); // si hay error, 400
  try { // intenta consultar
    const db = await getPool(); // obtiene la conexión
    const ocupados = await db.request() // prepara la consulta
      .input("idProfesional", sql.Int, Number(idProfesional)) // pasa el profesional
      .input("fecha", sql.Date, fecha) // pasa la fecha
      .query("SELECT CONVERT(varchar(5), horaInicio, 108) AS horaInicio, CONVERT(varchar(5), horaFin, 108) AS horaFin FROM Turno WHERE idProfesional = @idProfesional AND fecha = @fecha AND (estado IS NULL OR estado <> 'Cancelado')"); // busca turnos no cancelados
    res.json({ fecha, idProfesional: Number(idProfesional), turnosOcupados: ocupados.recordset }); // devuelve los ocupados
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al consultar disponibilidad." }); // responde 500
  }
});

router.get("/turnos/ocupados", jwtMiddleware, async (req, res) => { // GET protegido: ocupados en un rango
  const { inicio, fin } = req.query; // toma las fechas de la URL
  const errInicio = errorFecha(inicio); // valida el inicio
  if (errInicio) return res.status(400).json({ error: `Parámetro "inicio": ${errInicio}` }); // si hay error, 400
  const errFin = errorFecha(fin); // valida el fin
  if (errFin) return res.status(400).json({ error: `Parámetro "fin": ${errFin}` }); // si hay error, 400
  if (inicio > fin) { // si el rango está invertido...
    return res.status(400).json({ error: 'El rango de fechas está invertido: "inicio" tiene que ser anterior a "fin".' }); // responde 400
  }
  const dias = (new Date(`${fin}T00:00:00`) - new Date(`${inicio}T00:00:00`)) / 86400000; // calcula cuántos días hay
  if (dias > 93) { // si piden más de 3 meses...
    return res.status(400).json({ error: "El rango es demasiado grande (máximo 3 meses)." }); // responde 400
  }
  try { // intenta consultar
    const db = await getPool(); // obtiene la conexión
    const ocupados = await db.request() // prepara la consulta
      .input("inicio", sql.Date, inicio) // pasa el inicio
      .input("fin", sql.Date, fin) // pasa el fin
      .query("SELECT idProfesional, CONVERT(varchar(10), fecha, 23) AS fecha, CONVERT(varchar(5), horaInicio, 108) AS horaInicio FROM Turno WHERE fecha BETWEEN @inicio AND @fin AND (estado IS NULL OR estado <> 'Cancelado')"); // busca turnos en el rango
    res.json(ocupados.recordset); // devuelve los turnos
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al consultar turnos ocupados." }); // responde 500
  }
});

router.get("/turnos", jwtMiddleware, requireAdmin, async (req, res) => { // GET solo para admin: toda la agenda
  try { // intenta consultar
    const db = await getPool(); // obtiene la conexión
    const result = await db.request() // prepara la consulta
      .query(`
        SELECT t.idTurno, t.idCliente, t.idProfesional, t.idServicio, CONVERT(varchar(10), t.fecha, 23) AS fecha, CONVERT(varchar(5), t.horaInicio, 108) AS horaInicio, t.estado, t.precioTotal,
               c.nombre + ' ' + c.apellido AS nombreCliente, c.email, COALESCE(t.telefono, c.telefono) AS telefono,
               p.nombre + ' ' + p.apellido AS profesional,
               s.nombre AS servicio
        FROM Turno t
        JOIN Cliente c ON t.idCliente = c.idCliente
        JOIN Profesional p ON t.idProfesional = p.idProfesional
        JOIN Servicio s ON t.idServicio = s.idServicio
        ORDER BY t.fecha DESC, t.horaInicio ASC
      `); // ejecuta la consulta
    res.json(result.recordset); // devuelve todos los turnos
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al obtener turnos." }); // responde 500
  }
});

router.post("/turnos", jwtMiddleware, async (req, res) => { // POST protegido: reserva un turno
  const { idCliente, idProfesional, idServicio, fecha, horaInicio, telefono } = req.body; // saca los datos del body

  if (!idCliente || !idProfesional || !idServicio || !fecha || !horaInicio) { // si falta algún dato obligatorio...
    return res.status(400).json({ error: "Cliente, profesional, servicio, fecha y horario son obligatorios." }); // responde 400
  }

  for (const [campo, valor] of Object.entries({ idCliente, idProfesional, idServicio })) { // recorre los ids
    if (errorId(valor)) { // si alguno no es válido...
      return res.status(400).json({ error: `El campo ${campo} no es un identificador válido.` }); // responde 400
    }
  }

  const errTelefono = errorTelefono(telefono); // valida el teléfono
  if (errTelefono) return res.status(400).json({ error: errTelefono }); // si hay error, 400
  const telefonoFinal = telefono == null ? null : String(telefono).trim() || null; // si vino vacío, guarda null

  const hora = normalizarHora(horaInicio); // normaliza la hora
  if (!hora) { // si la hora no es válida...
    return res.status(400).json({ error: "El horario no tiene un formato válido (se espera HH:MM)." }); // responde 400
  }

  if (Number(req.user.idCliente) !== Number(idCliente)) { // si el turno es para otro cliente...
    return res.status(403).json({ error: "No podés reservar un turno a nombre de otro cliente." }); // responde 403
  }

  const errFecha = errorFecha(fecha); // valida la fecha
  if (errFecha) { // si hay error...
    return res.status(400).json({ error: errFecha }); // responde 400
  }
  const fechaObj = new Date(`${fecha}T00:00:00`); // convierte la fecha a Date
  const diaNum = fechaObj.getDay(); // saca el día de la semana
  const hoyInicio = new Date(); hoyInicio.setHours(0, 0, 0, 0); // hoy a las 00:00
  const hoyFin = new Date(hoyInicio); hoyFin.setDate(hoyFin.getDate() + 30); hoyFin.setHours(23, 59, 59, 999); // dentro de 30 días
  if (diaNum === 0 || diaNum === 1) { // si es domingo o lunes...
    return res.status(400).json({ error: "No se pueden pedir turnos los domingos ni los lunes (cerrado)." }); // responde 400
  }
  if (fechaObj < hoyInicio || fechaObj > hoyFin) { // si está fuera de la ventana de 30 días...
    return res.status(400).json({ error: "Solo se pueden pedir turnos desde hoy hasta dentro de un mes." }); // responde 400
  }

  if (horarioYaPaso(fecha, hora)) { // si el horario ya pasó...
    return res.status(400).json({ error: "Ese horario ya pasó. Elegí uno más adelante." }); // responde 400
  }

  try { // intenta reservar
    const db = await getPool(); // obtiene la conexión

    const servicio = await db.request() // busca el servicio
      .input("idServicio", sql.Int, idServicio) // pasa el id
      .query("SELECT duracion_minutos, precio FROM Servicio WHERE idServicio = @idServicio"); // consulta duración y precio

    if (servicio.recordset.length === 0) { // si no existe...
      return res.status(404).json({ error: "El servicio elegido no existe." }); // responde 404
    }
    const { duracion_minutos, precio } = servicio.recordset[0]; // toma duración y precio

    const profesional = await db.request() // busca el profesional
      .input("id", sql.Int, idProfesional) // pasa el id
      .query("SELECT activo FROM Profesional WHERE idProfesional = @id"); // consulta si está activo
    if (profesional.recordset.length === 0) { // si no existe...
      return res.status(404).json({ error: "El profesional elegido no existe." }); // responde 404
    }
    if (profesional.recordset[0].activo !== true) { // si está dado de baja...
      return res.status(400).json({ error: "Ese profesional no está disponible para recibir reservas." }); // responde 400
    }

    const slots = await slotsAtendiblesDelDia(db, idProfesional, diaNum); // busca los horarios de atención
    if (!slots.includes(hora)) { // si la hora no está dentro del horario...
      return res.status(400).json({ error: "Ese horario está fuera del horario de atención del profesional." }); // responde 400
    }

    if (await estaBloqueado(db, idProfesional, fecha, hora)) { // si el horario está bloqueado...
      return res.status(409).json({ error: "Ese horario está bloqueado. Elegí otro horario disponible." }); // responde 409
    }

    const transaction = new sql.Transaction(db); // crea una transacción
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE); // la abre en modo SERIALIZABLE para evitar dos reservas a la vez
    try { // intenta insertar el turno
      const ocupado = await new sql.Request(transaction) // busca si ya está ocupado
        .input("idProfesional", sql.Int, idProfesional) // pasa el profesional
        .input("fecha", sql.Date, fecha) // pasa la fecha
        .input("horaInicio", sql.VarChar, hora) // pasa la hora
        .query("SELECT idTurno FROM Turno WHERE idProfesional = @idProfesional AND fecha = @fecha AND horaInicio = @horaInicio AND (estado IS NULL OR estado <> 'Cancelado')"); // consulta el mismo slot

      if (ocupado.recordset.length > 0) { // si ya hay un turno...
        await transaction.rollback(); // deshace la transacción
        return res.status(409).json({ error: "Ese horario ya fue reservado. Elegí otro horario disponible." }); // responde 409
      }

      const result = await new sql.Request(transaction) // prepara el INSERT
        .input("idProfesional", sql.Int, idProfesional) // pasa el profesional
        .input("idCliente", sql.Int, idCliente) // pasa el cliente
        .input("idServicio", sql.Int, idServicio) // pasa el servicio
        .input("fecha", sql.Date, fecha) // pasa la fecha
        .input("horaInicio", sql.VarChar, hora) // pasa la hora
        .input("duracion", sql.Int, duracion_minutos) // pasa la duración
        .input("precio", sql.Decimal(10, 2), precio) // pasa el precio
        .input("telefono", sql.VarChar, telefonoFinal) // pasa el teléfono
        .input("estado", sql.VarChar, 'Confirmado') // arranca como confirmado
        .query(`
          INSERT INTO Turno (idProfesional, idCliente, idServicio, fecha, horaInicio, duracionReal, precioTotal, telefono, estado)
          OUTPUT INSERTED.idTurno
          VALUES (@idProfesional, @idCliente, @idServicio, @fecha, @horaInicio, @duracion, @precio, @telefono, @estado)
        `); // ejecuta el INSERT y devuelve el id

      await transaction.commit(); // confirma la reserva

      try { // intenta mandar el mail
        await avisarReservaPorMail(db, { idCliente, idProfesional, idServicio, fecha, hora }); // manda la confirmación
        console.log("Mail de confirmación enviado."); // avisa en consola
      } catch (e) { // si el mail falla...
        console.error("No se pudo enviar el mail de confirmación:", e.message); // no cancela la reserva, solo avisa
      }

      res.status(201).json({ mensaje: "Turno reservado.", idTurno: result.recordset[0].idTurno }); // responde 201 con el id
    } catch (error) { // si falla la transacción...
      try { await transaction.rollback(); } catch {} // deshace los cambios
      throw error; // lanza el error hacia afuera
    }
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al reservar turno." }); // responde 500
  }
});

router.patch("/turnos/:id/cancelar", jwtMiddleware, async (req, res) => { // PATCH protegido: cancela un turno
  const errId = errorId(req.params.id); // valida el id
  if (errId) return res.status(400).json({ error: errId }); // si hay error, 400
  try { // intenta cancelar
    const db = await getPool(); // obtiene la conexión
    const turno = await db.request() // busca el turno
      .input("id", sql.Int, req.params.id) // pasa el id
      .query("SELECT idCliente, CONVERT(varchar(10), fecha, 23) AS fecha, CONVERT(varchar(5), horaInicio, 108) AS horaIso FROM Turno WHERE idTurno = @id"); // consulta dueño y horario
    if (turno.recordset.length === 0) return res.status(404).json({ error: "Turno no encontrado." }); // si no existe, 404
    const { idCliente, fecha, horaIso } = turno.recordset[0]; // separa los datos
    if (req.user.role !== 'admin' && Number(req.user.idCliente) !== Number(idCliente)) { // si no es admin ni dueño...
      return res.status(403).json({ error: "No tenés permiso para cancelar este turno." }); // responde 403
    }
    if (req.user.role !== 'admin' && tieneMenosDe24h(fecha, horaIso)) { // si es cliente y falta menos de 24 h...
      return res.status(400).json({ error: "No se puede cancelar con menos de 24 horas de antelación. Contactanos al local." }); // responde 400
    }
    await db.request() // prepara la actualización
      .input("id", sql.Int, req.params.id) // pasa el id
      .query("UPDATE Turno SET estado = 'Cancelado' WHERE idTurno = @id"); // no borra: cambia el estado
    res.json({ mensaje: "Turno cancelado." }); // responde con el mensaje
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al cancelar turno." }); // responde 500
  }
});

router.patch("/turnos/:id", jwtMiddleware, async (req, res) => { // PATCH protegido: reprograma o cambia estado
  const { idProfesional, idServicio, fecha, horaInicio, estado, nombreCliente, telefono } = req.body; // saca los datos del body
  const errIdUrl = errorId(req.params.id); // valida el id de la URL
  if (errIdUrl) return res.status(400).json({ error: errIdUrl }); // si hay error, 400
  if (idProfesional !== undefined && errorId(idProfesional)) { // si mandaron un profesional inválido...
    return res.status(400).json({ error: "El campo idProfesional no es un identificador válido." }); // responde 400
  }
  if (idServicio !== undefined && errorId(idServicio)) { // si mandaron un servicio inválido...
    return res.status(400).json({ error: "El campo idServicio no es un identificador válido." }); // responde 400
  }
  let telefonoFinal = telefono; // guarda el teléfono final
  if (telefono !== undefined) { // si mandaron teléfono...
    const errTelefono = errorTelefono(telefono); // lo valida
    if (errTelefono) return res.status(400).json({ error: errTelefono }); // si hay error, 400
    telefonoFinal = telefono == null ? null : String(telefono).trim() || null; // vacío se guarda como null
  }
  try { // intenta actualizar
    const db = await getPool(); // obtiene la conexión
    const turno = await db.request() // busca el turno actual
      .input("id", sql.Int, req.params.id) // pasa el id
      .query("SELECT idCliente, idProfesional, idServicio, duracionReal, precioTotal, fecha, CONVERT(varchar(10), fecha, 23) AS fechaIso, CONVERT(varchar(5), horaInicio, 108) AS horaIso FROM Turno WHERE idTurno = @id"); // consulta sus datos
    if (turno.recordset.length === 0) return res.status(404).json({ error: "Turno no encontrado." }); // si no existe, 404
    const turnoActual = turno.recordset[0]; // toma el turno
    const idCliente = turnoActual.idCliente; // guarda el dueño
    if (req.user.role !== 'admin' && Number(req.user.idCliente) !== Number(idCliente)) { // si no es admin ni dueño...
      return res.status(403).json({ error: "No tenés permiso para editar este turno." }); // responde 403
    }
    if (estado !== undefined && req.user.role !== 'admin') { // si un cliente quiere cambiar el estado...
      return res.status(403).json({ error: "Solo el administrador puede cambiar el estado de un turno." }); // responde 403
    }
    if (estado !== undefined) { // si mandaron estado...
      const estadosValidos = ['Confirmado', 'Completado', 'NoSePresento', 'Cancelado']; // estados permitidos
      if (!estadosValidos.includes(estado)) { // si no es uno de ellos...
        return res.status(400).json({ error: "El estado indicado no es válido." }); // responde 400
      }
    }
    if (req.user.role !== 'admin' && (fecha !== undefined || horaInicio !== undefined) && tieneMenosDe24h(turnoActual.fechaIso, turnoActual.horaIso)) { // si es cliente y reprograma con menos de 24 h...
      return res.status(400).json({ error: "No se puede reprogramar con menos de 24 horas de antelación. Contactanos al local." }); // responde 400
    }

    if (horaInicio !== undefined && !normalizarHora(horaInicio)) { // si la hora nueva no es válida...
      return res.status(400).json({ error: "El horario no tiene un formato válido (se espera HH:MM)." }); // responde 400
    }

    if (fecha !== undefined) { // si mandaron fecha...
      const errFecha = errorFecha(fecha); // la valida
      if (errFecha) { // si hay error...
        return res.status(400).json({ error: errFecha }); // responde 400
      }
      const fechaObj = new Date(`${fecha}T00:00:00`); // convierte a Date
      const diaNum = fechaObj.getDay(); // saca el día de la semana
      const hoyInicio = new Date(); hoyInicio.setHours(0, 0, 0, 0); // hoy a las 00:00
      const hoyFin = new Date(hoyInicio); hoyFin.setDate(hoyFin.getDate() + 30); hoyFin.setHours(23, 59, 59, 999); // dentro de 30 días
      if (diaNum === 0 || diaNum === 1) { // si es domingo o lunes...
        return res.status(400).json({ error: "La fecha elegida es domingo o lunes: la barbería está cerrada." }); // responde 400
      }
      if (fechaObj < hoyInicio || fechaObj > hoyFin) { // si está fuera de la ventana...
        return res.status(400).json({ error: "Solo se pueden pedir turnos desde hoy hasta dentro de un mes." }); // responde 400
      }
    }

    let servicioCambio = false; // dice si cambió el servicio
    let duracionFinal = Number(turnoActual.duracionReal) > 0 ? Number(turnoActual.duracionReal) : SLOTS_POR_DIA; // usa la duración actual o 30
    let precioFinal = turnoActual.precioTotal; // usa el precio actual
    if (idServicio !== undefined && Number(idServicio) !== Number(turnoActual.idServicio)) { // si cambió el servicio...
      const servicio = await db.request() // busca el servicio nuevo
        .input("idServicio", sql.Int, idServicio) // pasa el id
        .query("SELECT precio, duracion_minutos FROM Servicio WHERE idServicio = @idServicio"); // consulta precio y duración
      if (servicio.recordset.length === 0) { // si no existe...
        return res.status(404).json({ error: "El servicio elegido no existe." }); // responde 404
      }
      duracionFinal = Number(servicio.recordset[0].duracion_minutos); // toma la duración nueva
      precioFinal = servicio.recordset[0].precio; // toma el precio nuevo
      servicioCambio = true; // marca que cambió
    }

    const profFinal = idProfesional != null ? idProfesional : turnoActual.idProfesional; // usa el profesional nuevo o el actual
    const fechaFinal = fecha !== undefined ? fecha : turnoActual.fechaIso; // usa la fecha nueva o la actual
    const horaFinal = horaInicio !== undefined ? normalizarHora(horaInicio) : turnoActual.horaIso; // usa la hora nueva o la actual

    if (req.user.role !== 'admin' && (fecha !== undefined || horaInicio !== undefined || idProfesional !== undefined)) { // si un cliente cambia fecha, hora o profesional...
      if (horarioYaPaso(fechaFinal, horaFinal)) { // si el horario ya pasó...
        return res.status(400).json({ error: "Ese horario ya pasó. Elegí uno más adelante." }); // responde 400
      }
      const diaFinal = new Date(`${fechaFinal}T00:00:00`).getDay(); // saca el día
      const slotsFinal = await slotsAtendiblesDelDia(db, profFinal, diaFinal); // busca horarios de atención
      if (!slotsFinal.includes(horaFinal)) { // si la hora no está permitida...
        return res.status(400).json({ error: "Ese horario está fuera del horario de atención del profesional." }); // responde 400
      }
      if (await estaBloqueado(db, profFinal, fechaFinal, horaFinal)) { // si está bloqueado...
        return res.status(409).json({ error: "Ese horario está bloqueado. Elegí otro horario disponible." }); // responde 409
      }
    }

    const transaction = new sql.Transaction(db); // crea una transacción
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE); // la abre en SERIALIZABLE
    try { // intenta actualizar
      const ocupado = await new sql.Request(transaction) // busca si el nuevo horario está ocupado
        .input("idProfesional", sql.Int, profFinal) // pasa el profesional
        .input("fecha", sql.Date, fechaFinal) // pasa la fecha
        .input("horaInicio", sql.VarChar, horaFinal) // pasa la hora
        .input("id", sql.Int, req.params.id) // pasa el id del turno actual
        .query("SELECT idTurno FROM Turno WHERE idProfesional = @idProfesional AND fecha = @fecha AND horaInicio = @horaInicio AND idTurno <> @id AND (estado IS NULL OR estado <> 'Cancelado')"); // busca otro turno en ese slot
      if (ocupado.recordset.length > 0) { // si ya hay otro...
        await transaction.rollback(); // deshace
        return res.status(409).json({ error: "Ese horario ya fue reservado para ese profesional. Elegí otro horario disponible." }); // responde 409
      }

      const set = []; // guarda las partes del SET
      const reqPatch = new sql.Request(transaction).input("id", sql.Int, req.params.id); // pasa el id
      if (idProfesional !== undefined) { set.push("idProfesional = @idProfesional"); reqPatch.input("idProfesional", sql.Int, idProfesional); } // agrega profesional si vino
      if (idServicio !== undefined) { // si vino servicio...
        set.push("idServicio = @idServicio"); // agrega el campo
        reqPatch.input("idServicio", sql.Int, idServicio); // pasa el valor
      }
      if (servicioCambio) { // si cambió el servicio...
        set.push("duracionReal = @duracion", "precioTotal = @precio"); // actualiza duración y precio
        reqPatch.input("duracion", sql.Int, duracionFinal); // pasa la duración
        reqPatch.input("precio", sql.Decimal(10, 2), precioFinal); // pasa el precio
      }
      if (fecha !== undefined) { set.push("fecha = @fecha"); reqPatch.input("fecha", sql.Date, fecha); } // agrega fecha si vino
      if (horaInicio !== undefined) { set.push("horaInicio = @horaInicio"); reqPatch.input("horaInicio", sql.VarChar, horaFinal); } // agrega hora si vino
      if (estado !== undefined) { // si vino estado...
        set.push("estado = @estado"); // agrega el campo
        reqPatch.input("estado", sql.VarChar, estado); // pasa el estado
      }
      if (set.length > 0) await reqPatch.query(`UPDATE Turno SET ${set.join(", ")} WHERE idTurno = @id`); // ejecuta el UPDATE

      if (idCliente != null && (nombreCliente !== undefined || telefono !== undefined)) { // si hay que actualizar datos del cliente...
        const cs = []; // guarda las partes del SET del cliente
        const cReq = new sql.Request(transaction).input("idCliente", sql.Int, idCliente); // pasa el id del cliente
        if (nombreCliente !== undefined) { // si vino nombre...
          const partes = String(nombreCliente).trim().split(/\s+/); // separa nombre y apellido
          cs.push("nombre = @nombre", "apellido = @apellido"); // agrega los campos
          cReq.input("nombre", sql.VarChar, partes[0] ?? ''); // pasa el nombre
          cReq.input("apellido", sql.VarChar, partes.slice(1).join(' ') || ''); // pasa el apellido
        }
        if (telefono !== undefined) { cs.push("telefono = @telefono"); cReq.input("telefono", sql.VarChar, telefonoFinal); } // agrega teléfono si vino
        if (cs.length > 0) await cReq.query(`UPDATE Cliente SET ${cs.join(", ")} WHERE idCliente = @idCliente`); // ejecuta el UPDATE del cliente
      }

      await transaction.commit(); // confirma todos los cambios
      res.json({ mensaje: "Turno actualizado." }); // responde con el mensaje
    } catch (error) { // si falla la transacción...
      try { await transaction.rollback(); } catch {} // deshace
      throw error; // lanza el error hacia afuera
    }
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al actualizar el turno." }); // responde 500
  }
});

router.delete("/turnos/:id", jwtMiddleware, async (req, res) => { // DELETE protegido: borra un turno
  try { // intenta borrar
    if (req.user.role !== 'admin') { // si no es admin...
      return res.status(403).json({ error: "Solo el administrador puede eliminar turnos." }); // responde 403
    }
    const errId = errorId(req.params.id); // valida el id
    if (errId) return res.status(400).json({ error: errId }); // si hay error, 400
    const db = await getPool(); // obtiene la conexión
    const result = await db.request() // prepara el borrado
      .input("id", sql.Int, req.params.id) // pasa el id
      .query("DELETE FROM Turno WHERE idTurno = @id"); // ejecuta el DELETE
    if (result.rowsAffected[0] === 0) return res.status(404).json({ error: "Turno no encontrado." }); // si no borró nada, 404
    res.json({ mensaje: "Turno eliminado." }); // responde con el mensaje
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al eliminar el turno." }); // responde 500
  }
});

module.exports = router; // exporta el router
