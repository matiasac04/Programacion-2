const router = require("express").Router(); // crea un router de Express
const jwt = require("jsonwebtoken"); // trae la librería para firmar el token
const bcrypt = require("bcryptjs"); // trae la librería para hashear contraseñas
const crypto = require("crypto"); // trae crypto para generar el token de recuperación

const { sql, getPool } = require("../conexion"); // trae SQL y el pool de conexiones
const { jwtMiddleware, JWT_SECRET } = require("../autenticacion"); // trae el middleware y la clave secreta
const { errorPassword, errorTelefono } = require("../validaciones"); // trae las validaciones de contraseña y teléfono
const { enviarMail, htmlRecuperacionPassword } = require("../mailer"); // trae el envío de mails y el HTML de recuperación

const verificarPassword = async (passwordPlano, hash) => { // compara la contraseña que escribió el usuario con la guardada
  if (!hash) return { ok: false, hash }; // si no hay contraseña guardada, no puede entrar
  if (String(hash).startsWith("$2")) return { ok: await bcrypt.compare(passwordPlano, hash), hash }; // si ya es un hash bcrypt, compara con bcrypt
  const ok = passwordPlano === hash; // si es texto plano (dato viejo), compara directo
  return { ok, hash: ok ? await bcrypt.hash(passwordPlano, 10) : hash }; // si coincide, devuelve el hash nuevo para migrarlo
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/; // formato básico de mail: algo@algo.algo

const hashToken = (token) => crypto.createHash("sha256").update(String(token)).digest("hex"); // guarda el token de recuperación hasheado, no en texto plano

router.post("/registro", async (req, res) => { // POST público: crea un cliente
  const { nombre, apellido, email, telefono, password } = req.body; // saca los datos del body
  if (!nombre || !apellido || !email || !password) { // si falta algún dato obligatorio...
    return res.status(400).json({ error: "Nombre, apellido, mail y contraseña son obligatorios." }); // responde 400
  }
  try { // intenta registrar
    const db = await getPool(); // obtiene la conexión
    const emailFinal = String(email).trim().toLowerCase(); // normaliza el mail: sin espacios y en minúsculas

    if (!EMAIL_REGEX.test(emailFinal)) { // si el mail no tiene formato válido...
      return res.status(400).json({ error: "El mail ingresado no es válido." }); // responde 400
    }

    const errPass = errorPassword(password); // valida la contraseña
    if (errPass) return res.status(400).json({ error: errPass }); // si hay error, responde 400

    if (String(nombre).length > 100 || String(apellido).length > 100) { // si nombre o apellido son demasiado largos...
      return res.status(400).json({ error: "Nombre y apellido no pueden superar los 100 caracteres." }); // responde 400
    }
    const errTelefono = errorTelefono(telefono); // valida el teléfono
    if (errTelefono) return res.status(400).json({ error: errTelefono }); // si hay error, responde 400
    const telefonoFinal = telefono == null ? null : String(telefono).trim() || null; // si vino vacío, guarda null

    const existe = await db.request() // prepara la búsqueda de mail repetido
      .input("email", sql.VarChar, emailFinal) // pasa el mail como parámetro
      .query("SELECT idCliente FROM Cliente WHERE email = @email"); // busca si ya existe
    if (existe.recordset.length > 0) { // si encontró uno...
      return res.status(409).json({ error: "Ya existe una cuenta con ese mail." }); // responde 409: conflicto
    }

    const passwordHash = await bcrypt.hash(String(password), 10); // hashea la contraseña con bcrypt (10 rondas)
    const result = await db.request() // prepara el INSERT
      .input("nombre", sql.VarChar, nombre) // pasa el nombre
      .input("apellido", sql.VarChar, apellido) // pasa el apellido
      .input("email", sql.VarChar, emailFinal) // pasa el mail normalizado
      .input("telefono", sql.VarChar, telefonoFinal) // pasa el teléfono o null
      .input("password", sql.VarChar, passwordHash) // pasa la contraseña hasheada
      .query(`
        INSERT INTO Cliente (nombre, apellido, email, telefono, password)
        OUTPUT INSERTED.idCliente
        VALUES (@nombre, @apellido, @email, @telefono, @password)
      `); // ejecuta el INSERT y devuelve el id creado
    res.status(201).json({ mensaje: "Cliente registrado.", idCliente: result.recordset[0].idCliente }); // responde 201 con el id
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al registrar cliente." }); // responde 500
  }
});

router.post("/login", async (req, res) => { // POST con Basic Auth: entra admin o cliente
  const authHeader = req.headers.authorization; // lee el header Authorization

  if (!authHeader || !authHeader.startsWith("Basic ")) { // si no vino o no es Basic...
    return res.status(401).json({ error: "Se requiere autenticación básica (Basic Auth)." }); // responde 401
  }

  const base64Credentials = authHeader.split(" ")[1]; // agarra la parte que viene después de "Basic "
  const credentials = Buffer.from(base64Credentials, "base64").toString("utf-8"); // decodifica base64 a "usuario:contraseña"
  const colonIndex = credentials.indexOf(":"); // busca el primer dos puntos
  const userOrEmail = colonIndex === -1 ? credentials : credentials.slice(0, colonIndex); // lo de la izquierda es el usuario o mail
  const password = colonIndex === -1 ? "" : credentials.slice(colonIndex + 1); // lo de la derecha es la contraseña

  try { // intenta loguear
    const db = await getPool(); // obtiene la conexión

    const adminRes = await db.request() // busca primero en administradores
      .input("usuario", sql.VarChar, userOrEmail) // pasa el usuario
      .query("SELECT idAdmin, usuario, nombre, apellido, email, password FROM Administrador WHERE usuario = @usuario"); // busca por nombre de usuario

    const admin = adminRes.recordset[0]; // toma el primer admin encontrado
    if (admin) { // si existe ese admin...
      const verif = await verificarPassword(password, admin.password); // compara la contraseña
      if (verif.ok) { // si coincide...
        if (verif.hash !== admin.password) { // si la contraseña era texto plano y se migró...
          await db.request() // prepara la actualización
            .input("idAdmin", sql.Int, admin.idAdmin) // pasa el id del admin
            .input("hash", sql.VarChar, verif.hash) // pasa el hash nuevo
            .query("UPDATE Administrador SET password = @hash WHERE idAdmin = @idAdmin"); // guarda el hash
        }
        const token = jwt.sign( // firma el token del admin
          { idAdmin: admin.idAdmin, usuario: admin.usuario, nombre: admin.nombre, role: "admin" }, // datos que lleva el token
          JWT_SECRET, // clave secreta
          { expiresIn: "1h" } // vence en 1 hora
        );
        return res.json({ // responde al login del admin
          mensaje: "Login de administrador exitoso.", // mensaje
          role: "admin", // rol
          token, // token JWT
          admin: { idAdmin: admin.idAdmin, usuario: admin.usuario, nombre: admin.nombre, apellido: admin.apellido, email: admin.email } // datos públicos del admin
        });
      }
    }

    const result = await db.request() // si no era admin, busca en clientes
      .input("email", sql.VarChar, String(userOrEmail).trim().toLowerCase()) // pasa el mail normalizado
      .query("SELECT idCliente, nombre, apellido, telefono, password FROM Cliente WHERE email = @email"); // busca por mail

    const clienteLogueado = result.recordset[0]; // toma el cliente encontrado
    if (!clienteLogueado) { // si no existe...
      return res.status(401).json({ error: "Usuario/mail o contraseña incorrectos." }); // responde 401 sin decir cuál falló
    }
    const verif = await verificarPassword(password, clienteLogueado.password); // compara la contraseña
    if (!verif.ok) { // si no coincide...
      return res.status(401).json({ error: "Usuario/mail o contraseña incorrectos." }); // responde 401
    }
    if (verif.hash !== clienteLogueado.password) { // si la contraseña era texto plano y se migró...
      await db.request() // prepara la actualización
        .input("idCliente", sql.Int, clienteLogueado.idCliente) // pasa el id del cliente
        .input("hash", sql.VarChar, verif.hash) // pasa el hash nuevo
        .query("UPDATE Cliente SET password = @hash WHERE idCliente = @idCliente"); // guarda el hash
    }

    const token = jwt.sign( // firma el token del cliente
      { idCliente: clienteLogueado.idCliente, nombre: clienteLogueado.nombre, role: "client" }, // datos que lleva el token
      JWT_SECRET, // clave secreta
      { expiresIn: "1h" } // vence en 1 hora
    );

    const { idCliente, nombre, apellido, telefono } = clienteLogueado; // separa los datos del cliente
    res.json({ // responde al login del cliente
      mensaje: "Login exitoso.", // mensaje
      role: "client", // rol
      token: token, // token JWT
      cliente: { idCliente, nombre, apellido, telefono, email: String(userOrEmail).trim().toLowerCase() } // datos públicos del cliente
    });
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al iniciar sesión." }); // responde 500
  }
});

router.get("/verificar", jwtMiddleware, async (req, res) => { // GET protegido: confirma que el token sirve
  res.json({ valido: true, role: req.user.role ?? 'client', idCliente: req.user.idCliente ?? null, idAdmin: req.user.idAdmin ?? null }); // devuelve los datos del token
});

router.post("/recuperar", async (req, res) => { // POST público: pide el link de recuperación
  const mensaje = "Si el mail está registrado, te enviamos un link para restablecer tu contraseña."; // mensaje genérico para no revelar si el mail existe
  try { // intenta generar el token
    const emailFinal = String(req.body?.email ?? "").trim().toLowerCase(); // normaliza el mail
    if (!EMAIL_REGEX.test(emailFinal)) { // si el mail no es válido...
      return res.status(400).json({ error: "El mail ingresado no es válido." }); // responde 400
    }
    const db = await getPool(); // obtiene la conexión
    const result = await db.request() // busca el cliente
      .input("email", sql.VarChar, emailFinal) // pasa el mail
      .query("SELECT idCliente, nombre FROM Cliente WHERE email = @email"); // busca por mail
    const cliente = result.recordset[0]; // toma el cliente
    if (!cliente) return res.json({ mensaje }); // si no existe, igual responde el mensaje genérico

    const token = crypto.randomBytes(32).toString("hex"); // genera un token aleatorio de 64 caracteres
    const tokenHash = hashToken(token); // lo hashea para guardarlo
    await db.request() // prepara la actualización
      .input("idCliente", sql.Int, cliente.idCliente) // pasa el id
      .input("token", sql.VarChar, tokenHash) // pasa el hash
      .query(`
        UPDATE Cliente
        SET tokenRecuperacion = @token, tokenExpira = DATEADD(minute, 60, GETDATE())
        WHERE idCliente = @idCliente
      `); // guarda el token y su vencimiento (60 minutos)

    const base = (process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/+$/, ""); // toma la URL del front
    const enlace = `${base}/?reset=${token}`; // arma el link que va en el mail

    try { // intenta mandar el mail
      await enviarMail({ // envía el correo
        para: emailFinal, // destinatario
        asunto: "Recuperá tu contraseña — Barberia", // asunto
        html: htmlRecuperacionPassword({ nombre: cliente.nombre, enlace }), // cuerpo HTML
      });
    } catch (error) { // si el mail falla...
      console.error("No se pudo enviar el mail de recuperación:", error.message); // avisa en consola
    }

    return res.json({ mensaje }); // responde el mensaje genérico
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al solicitar la recuperación de contraseña." }); // responde 500
  }
});

router.post("/restablecer", async (req, res) => { // POST público: cambia la contraseña con el token del mail
  try { // intenta cambiar la contraseña
    const token = String(req.body?.token ?? "").trim(); // toma el token del body
    const password = req.body?.password; // toma la contraseña nueva
    if (token.length !== 64) { // si el token no tiene el largo esperado...
      return res.status(400).json({ error: "El link no es válido o venció. Pedí uno nuevo." }); // responde 400
    }
    if (!password) { // si no vino la contraseña...
      return res.status(400).json({ error: "La nueva contraseña es obligatoria." }); // responde 400
    }
    const errPass = errorPassword(password); // valida la contraseña
    if (errPass) return res.status(400).json({ error: errPass }); // si hay error, responde 400

    const db = await getPool(); // obtiene la conexión
    const tokenHash = hashToken(token); // hashea el token recibido
    const result = await db.request() // busca el token en la base
      .input("token", sql.VarChar, tokenHash) // pasa el hash
      .query("SELECT idCliente FROM Cliente WHERE tokenRecuperacion = @token AND tokenExpira > GETDATE()"); // busca uno vigente
    const cliente = result.recordset[0]; // toma el cliente
    if (!cliente) { // si no encontró token válido...
      return res.status(400).json({ error: "El link no es válido o venció. Pedí uno nuevo." }); // responde 400
    }

    const passwordHash = await bcrypt.hash(String(password), 10); // hashea la contraseña nueva
    await db.request() // prepara la actualización
      .input("idCliente", sql.Int, cliente.idCliente) // pasa el id
      .input("password", sql.VarChar, passwordHash) // pasa el hash
      .query(`
        UPDATE Cliente
        SET password = @password, tokenRecuperacion = NULL, tokenExpira = NULL
        WHERE idCliente = @idCliente
      `); // guarda la contraseña y borra el token usado

    res.json({ mensaje: "Contraseña actualizada. Ya podés iniciar sesión." }); // responde con el mensaje
  } catch (error) { // si falla...
    console.error(error); // muestra el error
    res.status(500).json({ error: "Error al restablecer la contraseña." }); // responde 500
  }
});

module.exports = router; // exporta el router
