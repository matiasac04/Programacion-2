const jwt = require("jsonwebtoken"); // trae la librería que firma y verifica los tokens

if (!process.env.JWT_SECRET) { // si no existe la clave secreta en el .env...
  console.error("Falta JWT_SECRET en el entorno (server/.env). El servicio no se puede iniciar sin él."); // avisa por consola
  process.exit(1); // corta el servidor: sin clave no se pueden firmar tokens
}

const JWT_SECRET = process.env.JWT_SECRET; // guarda la clave para usarla en el login y en el middleware

function jwtMiddleware(req, res, next) { // middleware que protege las rutas con JWT
    const authHeader = req.headers.authorization; // lee el header Authorization del pedido

    if (!authHeader || !authHeader.startsWith('Bearer ')) { // si no vino el header o no empieza con "Bearer "...
        return res.status(401).json({ error: "Acceso denegado. Token requerido." }); // responde 401: falta el token
    }

    const token = authHeader.split(' ')[1]; // separa "Bearer xxx" y se queda con "xxx"

    try { // intenta verificar el token
        const decoded = jwt.verify(token, JWT_SECRET); // valida la firma y que no esté vencido
        req.user = decoded; // guarda los datos del token en req.user
        next(); // deja pasar a la ruta que sigue
    } catch { // si el token está mal o venció...
        return res.status(401).json({ error: "Token inválido o expirado." }); // responde 401
    }
}

function requireAdmin(req, res, next) { // middleware que exige que el usuario sea admin
  if (req.user.role !== 'admin') { // si el token no tiene role "admin"...
    return res.status(403).json({ error: "Solo el administrador puede realizar esta acción." }); // responde 403: está logueado pero no puede
  }
  next(); // si es admin, deja pasar
}

module.exports = { jwtMiddleware, requireAdmin, JWT_SECRET }; // exporta los middlewares y la clave
