require('dotenv').config(); // carga las variables del archivo .env

const express = require("express"); // trae Express, el framework del servidor
const cors = require("cors"); // permite pedidos desde el frontend
const helmet = require("helmet"); // agrega cabeceras de seguridad
const rateLimit = require("express-rate-limit"); // limita la cantidad de pedidos

const rutasSesion = require("./rutas/rutasSesion"); // trae las rutas de registro y login
const rutasClientes = require("./rutas/rutasClientes"); // trae las rutas de clientes
const rutasTurnos = require("./rutas/rutasTurnos"); // trae las rutas de turnos
const rutasProfesionales = require("./rutas/rutasProfesionales"); // trae las rutas de profesionales
const rutasServicios = require("./rutas/rutasServicios"); // trae las rutas de servicios
const { getPool } = require("./conexion"); // trae la función que conecta con SQL Server

const app = express(); // crea la aplicación Express

app.set("trust proxy", 1); // confía en el proxy de Vercel para leer bien la IP

app.use(helmet()); // activa las cabeceras de seguridad
app.use(cors()); // permite que el frontend llame a la API
app.use(express.json()); // convierte el body JSON en un objeto de JavaScript

const limiter = rateLimit({ // limitador general de pedidos
  windowMs: 15 * 60 * 1000, // ventana de 15 minutos
  max: 300, // máximo 300 pedidos por ventana
  standardHeaders: true, // manda las cabeceras estándar del límite
  legacyHeaders: false, // no manda las cabeceras viejas
  message: { error: "Demasiadas consultas. Esperá un rato y volvé a intentar." }, // mensaje si se pasa el límite
});
app.use(limiter); // aplica el limitador a todas las rutas

const authLimiter = rateLimit({ // limitador especial para login y registro
  windowMs: 15 * 60 * 1000, // ventana de 15 minutos
  max: 20, // máximo 20 intentos por ventana
  standardHeaders: true, // manda las cabeceras estándar del límite
  legacyHeaders: false, // no manda las cabeceras viejas
  message: { error: "Demasiados intentos de acceso. Esperá 15 minutos y volvé a intentar." }, // mensaje si se pasa el límite
});
app.use(["/login", "/registro", "/recuperar", "/restablecer"], authLimiter); // aplica el límite a las rutas de acceso

app.use(rutasSesion); // monta las rutas de sesión
app.use(rutasClientes); // monta las rutas de clientes
app.use(rutasTurnos); // monta las rutas de turnos
app.use(rutasProfesionales); // monta las rutas de profesionales
app.use(rutasServicios); // monta las rutas de servicios

app.use((req, res) => { // si ninguna ruta anterior coincidió...
  res.status(404).json({ error: "Ruta no encontrada." }); // responde 404
});

app.use((err, req, res, _next) => { // middleware de errores
  console.error(err); // muestra el error en la consola
  res.status(500).json({ error: "Error interno del servidor." }); // responde 500 sin mostrar detalles internos
});

const PORT = process.env.PORT || 3000; // toma el puerto del .env o usa 3000

app.listen(PORT, () => { // arranca el servidor
  console.log(`Servidor escuchando en el puerto ${PORT}`); // avisa en qué puerto quedó escuchando

  getPool().catch((e) => console.error("No se pudo pre-calentar la conexión a la base:", e.message)); // prueba la conexión a la base al arrancar
});

module.exports = app; // exporta la app para Vercel
