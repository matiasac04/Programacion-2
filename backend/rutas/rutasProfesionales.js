const router = require("express").Router(); // crea un router de Express

const { sql, getPool } = require("../conexion"); // trae SQL y el pool de conexiones
const { jwtMiddleware, requireAdmin } = require("../autenticacion"); // trae los middlewares de JWT y admin
const { errorFecha, errorHora, errorTelefono } = require("../validaciones"); // trae las validaciones de fecha, hora y teléfono

const generarEmailProfesional = () => `prof_${Date.now()}_${Math.floor(Math.random() * 1000000)}@barberia.local`; // genera un mail interno si no cargan uno

const normalizarEmailOpcional = (email) => (email && String(email).trim() ? String(email).trim() : null); // si el mail vino vacío, lo deja en null

router.get("/profesionales", jwtMiddleware, async (req, res) => { // GET protegido: lista profesionales
  try { // intenta consultar
    const db = await getPool(); // obtiene la conexión
    const incluirInactivos = req.query.incluirInactivos === "1"; // si piden "?incluirInactivos=1", muestra también los dados de baja
    const queryBase = "SELECT idProfesional, LTRIM(RTRIM(nombre + ' ' + ISNULL(apellido, ''))) AS nombre, email, telefono, activo FROM Profesional"; // consulta base
    const query = incluirInactivos ? `${queryBase} ORDER BY idProfesional` : `${queryBase} WHERE activo = 1 ORDER BY idProfesional`; // filtra activos o muestra todos
    const result = await db.request().query(query); // ejecuta la consulta
    res.json(result.recordset); // devuelve la lista
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al obtener profesionales." }); // responde 500
  }
});

router.post("/profesionales", jwtMiddleware, requireAdmin, async (req, res) => { // POST solo para admin
  const { nombre, apellido, email, telefono } = req.body; // saca los datos del body
  if (!nombre || !String(nombre).trim()) { // si falta el nombre...
    return res.status(400).json({ error: "El nombre del profesional es obligatorio." }); // responde 400
  }
  const errTelefono = errorTelefono(telefono); // valida el teléfono
  if (errTelefono) return res.status(400).json({ error: errTelefono }); // si hay error, responde 400
  const telefonoFinal = telefono == null ? null : String(telefono).trim() || null; // si vino vacío, guarda null
  try { // intenta insertar
    const db = await getPool(); // obtiene la conexión
    const apellidoFinal = apellido && String(apellido).trim() ? String(apellido).trim() : null; // el apellido es opcional

    const emailFinal = normalizarEmailOpcional(email) || generarEmailProfesional(); // usa el mail cargado o genera uno interno
    const result = await db.request() // prepara el INSERT
      .input("nombre", sql.VarChar, String(nombre).trim()) // pasa el nombre
      .input("apellido", sql.VarChar, apellidoFinal) // pasa el apellido o null
      .input("email", sql.VarChar, emailFinal) // pasa el mail
      .input("telefono", sql.VarChar, telefonoFinal) // pasa el teléfono o null
      .query(`
        INSERT INTO Profesional (nombre, apellido, email, telefono)
        OUTPUT INSERTED.idProfesional
        VALUES (@nombre, @apellido, @email, @telefono)
      `); // ejecuta el INSERT y devuelve el id
    res.status(201).json({ mensaje: "Profesional registrado.", idProfesional: result.recordset[0].idProfesional }); // responde 201 con el id
  } catch (error) { // si falla...
    const violacionUnica = error?.number === 2627 || error?.number === 2601; // 2627/2601: mail repetido
    if (violacionUnica) { // si el mail ya existe...
      return res.status(409).json({ error: "Ya existe un profesional con ese mail. Usá otro o dejá el mail vacío." }); // responde 409
    }
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al registrar profesional." }); // responde 500
  }
});

router.delete("/profesionales/:id", jwtMiddleware, requireAdmin, async (req, res) => { // DELETE solo para admin
  try { // intenta dar de baja
    const db = await getPool(); // obtiene la conexión
    const result = await db.request() // prepara la actualización
      .input("id", sql.Int, req.params.id) // pasa el id
      .query("UPDATE Profesional SET activo = 0 WHERE idProfesional = @id"); // no borra: solo lo desactiva
    if (result.rowsAffected[0] === 0) return res.status(404).json({ error: "Profesional no encontrado." }); // si no encontró, 404
    res.json({ mensaje: "Profesional dado de baja." }); // responde con el mensaje
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al dar de baja profesional." }); // responde 500
  }
});

router.patch("/profesionales/:id", jwtMiddleware, requireAdmin, async (req, res) => { // PATCH solo para admin
  try { // intenta actualizar
    const db = await getPool(); // obtiene la conexión
    const id = req.params.id; // toma el id de la URL
    const set = []; // guarda las partes del SET
    const reqPatch = db.request().input("id", sql.Int, id); // pasa el id como parámetro

    if (req.body.nombre !== undefined) { // si mandaron nombre...
      set.push("nombre = @nombre"); // agrega el campo
      reqPatch.input("nombre", sql.VarChar, req.body.nombre); // pasa el valor
    }
    if (req.body.apellido !== undefined) { // si mandaron apellido...
      set.push("apellido = @apellido"); // agrega el campo
      reqPatch.input("apellido", sql.VarChar, req.body.apellido && String(req.body.apellido).trim() ? String(req.body.apellido).trim() : null); // vacío se guarda como null
    }
    if (req.body.telefono !== undefined) { // si mandaron teléfono...
      const errTelefono = errorTelefono(req.body.telefono); // lo valida
      if (errTelefono) return res.status(400).json({ error: errTelefono }); // si hay error, 400
      set.push("telefono = @telefono"); // agrega el campo
      reqPatch.input("telefono", sql.VarChar, req.body.telefono == null ? null : String(req.body.telefono).trim() || null); // vacío se guarda como null
    }
    if (req.body.email !== undefined) { // si mandaron mail...
      const cur = await db.request() // busca el mail actual
        .input("id", sql.Int, id) // pasa el id
        .query("SELECT email FROM Profesional WHERE idProfesional = @id"); // consulta el mail guardado
      const emailActual = cur.recordset[0]?.email; // toma el mail actual
      const emailFinal = normalizarEmailOpcional(req.body.email) || (emailActual && String(emailActual).trim()) || generarEmailProfesional(); // si mandan vacío, conserva el actual o genera uno
      set.push("email = @email"); // agrega el campo
      reqPatch.input("email", sql.VarChar, emailFinal); // pasa el mail final
    }

    if (typeof req.body.activo === "boolean") { // si mandaron activo...
      set.push("activo = @activo"); // agrega el campo
      reqPatch.input("activo", sql.Bit, req.body.activo ? 1 : 0); // convierte true/false a 1/0
    }

    if (set.length === 0) return res.status(400).json({ error: "No hay campos para actualizar." }); // si no mandaron nada, 400
    await reqPatch.query(`UPDATE Profesional SET ${set.join(", ")} WHERE idProfesional = @id`); // ejecuta el UPDATE
    res.json({ mensaje: "Profesional actualizado." }); // responde con el mensaje
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al actualizar profesional." }); // responde 500
  }
});

router.get("/horarios", jwtMiddleware, async (req, res) => { // GET protegido: lista horarios laborales
  try { // intenta consultar
    const db = await getPool(); // obtiene la conexión
    const result = await db.request() // prepara la consulta
      .query(`
        SELECT idProfesional, diaSemana,
               CONVERT(varchar(5), horaEntrada, 108) AS horaEntrada,
               CONVERT(varchar(5), horaSalida, 108) AS horaSalida
        FROM HorarioLaboral
        WHERE horaEntrada IS NOT NULL AND horaSalida IS NOT NULL
      `); // ejecuta la consulta
    res.json(result.recordset); // devuelve los horarios
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al obtener horarios." }); // responde 500
  }
});

router.put("/profesionales/:id/horarios", jwtMiddleware, requireAdmin, async (req, res) => { // PUT solo para admin: reemplaza horarios
  const { horarios } = req.body; // saca la lista de horarios
  if (!Array.isArray(horarios)) return res.status(400).json({ error: "Falta la lista de horarios." }); // si no es un array, 400

  for (const h of horarios) { // recorre cada horario
    const dia = Number(h && h.diaSemana); // toma el día de la semana
    if (!Number.isInteger(dia) || dia < 0 || dia > 6) { // si no es un número del 0 al 6...
      return res.status(400).json({ error: "El día de la semana debe ser un número del 0 (domingo) al 6 (sábado)." }); // responde 400
    }
    if (h.horaEntrada != null) { // si vino hora de entrada...
      const e = errorHora(h.horaEntrada); // la valida
      if (e) return res.status(400).json({ error: `horaEntrada: ${e}` }); // si hay error, 400
    }
    if (h.horaSalida != null) { // si vino hora de salida...
      const e = errorHora(h.horaSalida); // la valida
      if (e) return res.status(400).json({ error: `horaSalida: ${e}` }); // si hay error, 400
    }

    if (h.horaEntrada != null && h.horaSalida != null && h.horaSalida <= h.horaEntrada) { // si la salida no es posterior a la entrada...
      return res.status(400).json({ error: "La hora de salida tiene que ser posterior a la de entrada." }); // responde 400
    }
  }
  try { // intenta guardar
    const db = await getPool(); // obtiene la conexión
    const profesionalId = Number(req.params.id); // toma el id del profesional

    const existe = await new sql.Request(db) // busca si el profesional existe
      .input("id", sql.Int, profesionalId) // pasa el id
      .query("SELECT idProfesional FROM Profesional WHERE idProfesional = @id"); // consulta
    if (existe.recordset.length === 0) { // si no existe...
      return res.status(404).json({ error: "Profesional no encontrado." }); // responde 404
    }
    const transaction = new sql.Transaction(db); // crea una transacción
    await transaction.begin(); // arranca la transacción
    try { // intenta reemplazar los horarios
      await new sql.Request(transaction) // prepara el borrado
        .input("id", sql.Int, profesionalId) // pasa el id
        .query("DELETE FROM HorarioLaboral WHERE idProfesional = @id"); // borra los horarios viejos

      if (horarios.length > 0) { // si mandaron horarios...
        for (const h of horarios) { // recorre cada uno
          await new sql.Request(transaction) // prepara el INSERT
            .input("idProfesional", sql.Int, profesionalId) // pasa el profesional
            .input("diaSemana", sql.Int, Number(h.diaSemana)) // pasa el día
            .input("horaEntrada", sql.VarChar, h.horaEntrada != null ? h.horaEntrada : null) // pasa la entrada
            .input("horaSalida", sql.VarChar, h.horaSalida != null ? h.horaSalida : null) // pasa la salida
            .query(`INSERT INTO HorarioLaboral (idProfesional, diaSemana, horaEntrada, horaSalida) VALUES (@idProfesional, @diaSemana, @horaEntrada, @horaSalida)`); // inserta el horario
        }
      }

      await transaction.commit(); // confirma todos los cambios
      res.json({ mensaje: "Horarios actualizados." }); // responde con el mensaje
    } catch (error) { // si falla dentro de la transacción...
      try { await transaction.rollback(); } catch {} // deshace los cambios
      throw error; // lanza el error hacia afuera
    }
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al actualizar horarios." }); // responde 500
  }
});

router.get("/bloqueos", jwtMiddleware, async (req, res) => { // GET protegido: lista bloqueos
  try { // intenta consultar
    const db = await getPool(); // obtiene la conexión
    const result = await db.request() // prepara la consulta
      .query(`
        SELECT idProfesional, CONVERT(varchar(10), fecha, 23) AS fecha, hora
        FROM BloqueoHorario
      `); // ejecuta la consulta
    res.json(result.recordset); // devuelve los bloqueos
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al obtener bloqueos." }); // responde 500
  }
});

router.post("/profesionales/:id/bloqueos", jwtMiddleware, requireAdmin, async (req, res) => { // POST solo para admin: crea bloqueos
  const { fecha, diaCompleto, slots } = req.body || {}; // saca los datos del body
  if (!fecha) return res.status(400).json({ error: "Falta la fecha." }); // si no hay fecha, 400
  const errFecha = errorFecha(fecha); // valida la fecha
  if (errFecha) return res.status(400).json({ error: errFecha }); // si hay error, 400

  if (!diaCompleto && !Array.isArray(slots)) { // si no es día completo ni mandaron slots...
    return res.status(400).json({ error: 'Mandá "diaCompleto": true para bloquear el día entero, o "slots": [] para desbloquearlo.' }); // responde 400
  }

  if (Array.isArray(slots)) { // si mandaron slots...
    for (const slot of slots) { // recorre cada uno
      if (slot == null) continue; // ignora los nulos
      const errHora = errorHora(slot); // valida la hora
      if (errHora) return res.status(400).json({ error: `Horario inválido: ${errHora}` }); // si hay error, 400
    }
  }
  try { // intenta guardar
    const db = await getPool(); // obtiene la conexión

    const existe = await new sql.Request(db) // busca si el profesional existe
      .input("id", sql.Int, req.params.id) // pasa el id
      .query("SELECT idProfesional FROM Profesional WHERE idProfesional = @id"); // consulta
    if (existe.recordset.length === 0) { // si no existe...
      return res.status(404).json({ error: "Profesional no encontrado." }); // responde 404
    }
    const transaction = new sql.Transaction(db); // crea una transacción
    await transaction.begin(); // arranca la transacción
    try { // intenta reemplazar los bloqueos de ese día
      await new sql.Request(transaction) // prepara el borrado
        .input("id", sql.Int, req.params.id) // pasa el profesional
        .input("fecha", sql.Date, fecha) // pasa la fecha
        .query("DELETE FROM BloqueoHorario WHERE idProfesional = @id AND fecha = @fecha"); // borra los bloqueos viejos de ese día

      if (diaCompleto) { // si hay que bloquear el día entero...
        await new sql.Request(transaction) // prepara el INSERT
          .input("id", sql.Int, req.params.id) // pasa el profesional
          .input("fecha", sql.Date, fecha) // pasa la fecha
          .query("INSERT INTO BloqueoHorario (idProfesional, fecha, hora) VALUES (@id, @fecha, NULL)"); // guarda hora NULL = día completo
      }

      else if (Array.isArray(slots)) { // si hay que bloquear horarios puntuales...
        for (const slot of slots) { // recorre cada slot
          if (slot == null) continue; // ignora los nulos
          await new sql.Request(transaction) // prepara el INSERT
            .input("id", sql.Int, req.params.id) // pasa el profesional
            .input("fecha", sql.Date, fecha) // pasa la fecha
            .input("hora", sql.VarChar, slot) // pasa la hora
            .query("INSERT INTO BloqueoHorario (idProfesional, fecha, hora) VALUES (@id, @fecha, @hora)"); // guarda el bloqueo
        }
      }

      await transaction.commit(); // confirma los cambios
      res.json({ mensaje: "Bloqueos actualizados." }); // responde con el mensaje
    } catch (error) { // si falla dentro de la transacción...
      await transaction.rollback(); // deshace los cambios
      throw error; // lanza el error hacia afuera
    }
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al guardar bloqueos." }); // responde 500
  }
});

module.exports = router; // exporta el router
