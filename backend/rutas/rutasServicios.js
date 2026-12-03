const router = require("express").Router(); // crea un router de Express

const { sql, getPool } = require("../conexion"); // trae SQL y el pool de conexiones
const { jwtMiddleware, requireAdmin } = require("../autenticacion"); // trae los middlewares de JWT y admin

router.get("/servicios", async (req, res) => { // GET público: lista los servicios
  try { // intenta consultar la base
    const db = await getPool(); // obtiene la conexión
    const result = await db.request() // prepara el pedido
      .query("SELECT idServicio, nombre, precio, duracion_minutos FROM Servicio ORDER BY idServicio"); // ejecuta la consulta
    res.json(result.recordset); // devuelve los servicios
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al obtener servicios." }); // responde 500
  }
});

router.post("/servicios", jwtMiddleware, requireAdmin, async (req, res) => { // POST solo para admin
  const { nombre, precio, duracion_minutos } = req.body; // saca los datos del body

  if (!nombre || precio == null || duracion_minutos == null) { // si falta algún dato obligatorio...
    return res.status(400).json({ error: "Nombre, precio y duración son obligatorios." }); // responde 400
  }
  try { // intenta insertar
    const db = await getPool(); // obtiene la conexión

    const result = await db.request() // prepara el pedido
      .input("nombre", sql.VarChar, nombre) // pasa el nombre como parámetro
      .input("precio", sql.Decimal(10, 2), precio) // pasa el precio como decimal
      .input("duracion", sql.Int, duracion_minutos) // pasa la duración como entero
      .query(`
        INSERT INTO Servicio (nombre, precio, duracion_minutos)
        OUTPUT INSERTED.idServicio
        VALUES (@nombre, @precio, @duracion)
      `); // ejecuta el INSERT y devuelve el id creado
    res.status(201).json({ mensaje: "Servicio creado.", idServicio: result.recordset[0].idServicio }); // responde 201 con el id
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al crear servicio." }); // responde 500
  }
});

router.patch("/servicios/:id", jwtMiddleware, requireAdmin, async (req, res) => { // PATCH solo para admin
  const { nombre, precio, duracion_minutos } = req.body; // saca los datos del body

  if (nombre === undefined && precio === undefined && duracion_minutos === undefined) { // si no mandaron ningún campo...
    return res.status(400).json({ error: "No hay campos para actualizar." }); // responde 400
  }
  try { // intenta actualizar
    const db = await getPool(); // obtiene la conexión
    const set = []; // guarda las partes del SET
    const reqPatch = db.request().input("id", sql.Int, req.params.id); // pasa el id como parámetro

    if (nombre !== undefined) { set.push("nombre = @nombre"); reqPatch.input("nombre", sql.VarChar, nombre); } // agrega el nombre si vino
    if (precio !== undefined) { set.push("precio = @precio"); reqPatch.input("precio", sql.Decimal(10, 2), precio); } // agrega el precio si vino
    if (duracion_minutos !== undefined) { set.push("duracion_minutos = @duracion"); reqPatch.input("duracion", sql.Int, duracion_minutos); } // agrega la duración si vino
    await reqPatch.query(`UPDATE Servicio SET ${set.join(", ")} WHERE idServicio = @id`); // ejecuta el UPDATE
    res.json({ mensaje: "Servicio actualizado." }); // responde con el mensaje
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al actualizar servicio." }); // responde 500
  }
});

router.delete("/servicios/:id", jwtMiddleware, requireAdmin, async (req, res) => { // DELETE solo para admin
  try { // intenta borrar
    const db = await getPool(); // obtiene la conexión
    const result = await db.request() // prepara el pedido
      .input("id", sql.Int, req.params.id) // pasa el id como parámetro
      .query("DELETE FROM Servicio WHERE idServicio = @id"); // ejecuta el DELETE

    if (result.rowsAffected[0] === 0) return res.status(404).json({ error: "Servicio no encontrado." }); // si no borró nada, no existía
    res.json({ mensaje: "Servicio eliminado." }); // responde con el mensaje
  } catch (error) { // si falla...
    if (error?.number === 547) { // el error 547 es una violación de clave foránea
      return res.status(409).json({ error: "No se puede eliminar el servicio: hay turnos cargados con él." }); // responde 409
    }
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al eliminar servicio." }); // responde 500
  }
});

module.exports = router; // exporta el router
