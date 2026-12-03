require('dotenv').config(); // carga las variables del .env

const sql = require('mssql'); // trae la librería para hablar con SQL Server

const config = { // datos de conexión a la base
    user: process.env.usuario_bd, // usuario de la base
    password: process.env.psw_bd, // contraseña de la base
    server: process.env.servidor_bd, // servidor de la base
    database: process.env.nombre_bd, // nombre de la base
    options: {
        encrypt: true, // cifra la conexión
        trustServerCertificate: true // acepta el certificado del servidor
    },
    port: 1433 // puerto de SQL Server
};

let pool; // guarda el pool de conexiones
let lastPoolCheck = 0; // guarda cuándo se revisó el pool por última vez
const POOL_PING_INTERVAL = 5000; // espera 5 segundos entre revisiones

let reconociendo = null; // evita abrir varias conexiones al mismo tiempo

async function getPool() { // devuelve un pool de conexiones listo
    if (pool && Date.now() - lastPoolCheck < POOL_PING_INTERVAL) { // si el pool existe y se revisó hace poco...
        return pool; // devuelve el mismo pool
    }

    if (!reconociendo) { // si no hay una conexión en curso...
        reconociendo = (async () => { // arranca una sola conexión compartida
            if (pool) { // si ya había un pool...
                try {
                    await pool.request().query("SELECT 1"); // hace un ping para ver si sigue vivo
                    lastPoolCheck = Date.now(); // guarda la hora del chequeo
                    return pool; // devuelve el pool que ya funciona
                } catch {
                    try { await pool.close(); } catch {} // si falló, lo cierra
                    pool = undefined; // lo marca como inexistente
                }
            }

            try {
                pool = await sql.connect(config); // crea la conexión con SQL Server
            } catch (err) {
                console.error("Error al conectar a la base de datos: ", err); // muestra el error
                throw err; // lo lanza para que lo vea quien llamó
            }
            lastPoolCheck = Date.now(); // guarda la hora de la conexión
            console.log("¡Conectado exitosamente al SQL Server de la nube!"); // avisa que conectó
            return pool; // devuelve el pool nuevo
        })().finally(() => { // cuando termina la conexión...
            reconociendo = null; // libera la marca para permitir otra conexión
        });
    }

    return reconociendo; // si ya había una conexión en curso, espera esa misma
}

module.exports = { sql, getPool }; // exporta SQL y la función del pool
