const router = require("express").Router(); // crea un router de Express para agrupar estas rutas

const { sql, getPool } = require("../conexion"); // trae los tipos de SQL y la función que da el pool
const { jwtMiddleware } = require("../autenticacion"); // trae el middleware que valida el JWT

router.get("/clientes/:idCliente/turnos", jwtMiddleware, async (req, res) => { // GET: turnos de un cliente, protegido con JWT
  try { // intenta hacer la consulta
    if (Number(req.user.idCliente) !== Number(req.params.idCliente)) { // si el token no es del dueño de esos turnos...
      return res.status(403).json({ error: "No tenés permiso para ver los turnos de otro cliente." }); // responde 403
    }
    const db = await getPool(); // obtiene una conexión a la base
    const result = await db.request() // prepara un pedido a SQL Server
      .input("idCliente", sql.Int, req.params.idCliente) // pasa el id como parámetro seguro
      .query(`
        SELECT t.idTurno, CONVERT(varchar(10), t.fecha, 23) AS fecha, CONVERT(varchar(5), t.horaInicio, 108) AS horaInicio, t.estado, t.precioTotal, t.idProfesional,
               p.nombre + ' ' + p.apellido AS profesional,
               s.nombre AS servicio
        FROM Turno t
        JOIN Profesional p ON t.idProfesional = p.idProfesional
        JOIN Servicio s ON t.idServicio = s.idServicio
        WHERE t.idCliente = @idCliente
        ORDER BY t.fecha DESC
      `); // ejecuta la consulta SQL
    res.json(result.recordset); // devuelve las filas encontradas
  } catch (error) { // si algo falla...
    console.error(error); // muestra el error en la consola
    res.status(500).json({ error: "Error al obtener turnos." }); // responde 500
  }
});

module.exports = router; // exporta el router para montarlo en index.js
