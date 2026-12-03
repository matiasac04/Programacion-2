require("dotenv").config(); // carga las variables del .env
const nodemailer = require("nodemailer"); // trae la librería para mandar mails

const transporter = nodemailer.createTransport({ // crea el transportador de mails
  service: "gmail", // usa Gmail
  auth: {
    user: process.env.GMAIL_USER, // usuario de Gmail
    pass: process.env.GMAIL_APP_PASS, // contraseña de aplicación de Gmail
  },
});

async function enviarMail({ para, asunto, html }) { // manda un mail
  if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASS) { // si faltan las credenciales...
    throw new Error("Faltan GMAIL_USER / GMAIL_APP_PASS en el .env del server."); // corta con un error claro
  }
  await transporter.sendMail({ // envía el correo
    from: `"Barberia" <${process.env.GMAIL_USER}>`, // remitente
    to: para, // destinatario
    subject: asunto, // asunto
    html, // cuerpo HTML
  });
}

function formatearFecha(fecha) { // convierte una fecha a texto legible
  return new Intl.DateTimeFormat("es-AR", { // usa el formato de Argentina
    weekday: "long", // día de la semana
    day: "numeric", // día
    month: "long", // mes
    year: "numeric", // año
  }).format(new Date(`${fecha}T00:00:00`)); // arma la fecha y la formatea
}

function htmlConfirmacionTurno({ cliente, servicio, profesional, fecha, hora, precio, duracion }) { // arma el HTML del mail de confirmación
  const fechaLegible = formatearFecha(fecha); // pasa la fecha a texto
  const precioArs = Number(precio).toLocaleString("es-AR", { // formatea el precio en pesos
    style: "currency", // con símbolo de moneda
    currency: "ARS", // pesos argentinos
    minimumFractionDigits: 0, // sin centavos
  });

  // Arma el HTML del mail con los datos del turno.
  return `
  <div style="font-family: Arial, Helvetica, sans-serif; background:#f4f4f4; padding:24px;">
    <div style="max-width:520px; margin:auto; background:#ffffff; border-radius:8px; padding:32px; color:#222222;">
      <h1 style="margin:0 0 4px; font-size:22px;">¡Turno reservado!</h1>
      <p style="margin:0 0 24px; color:#555555;">Hola ${cliente}, tu turno en Barberia quedó confirmado.</p>
      <table style="width:100%; border-collapse:collapse; font-size:15px;">
        <tr><td style="padding:8px 0; color:#777777;">Servicio</td><td style="padding:8px 0; text-align:right;"><strong>${servicio}</strong></td></tr>
        <tr><td style="padding:8px 0; color:#777777;">Profesional</td><td style="padding:8px 0; text-align:right;"><strong>${profesional}</strong></td></tr>
        <tr><td style="padding:8px 0; color:#777777;">Fecha</td><td style="padding:8px 0; text-align:right;"><strong>${fechaLegible}</strong></td></tr>
        <tr><td style="padding:8px 0; color:#777777;">Hora</td><td style="padding:8px 0; text-align:right;"><strong>${hora} hs</strong></td></tr>
        <tr><td style="padding:8px 0; color:#777777;">Duración</td><td style="padding:8px 0; text-align:right;"><strong>${duracion} min</strong></td></tr>
        <tr style="border-top:1px solid #eeeeee;"><td style="padding:12px 0 0; color:#777777;">Total</td><td style="padding:12px 0 0; text-align:right;"><strong>${precioArs}</strong></td></tr>
      </table>
      <p style="margin:24px 0 0; font-size:13px; color:#888888;">
        Si necesitás cancelar o reprogramar, hacelo desde la app con al menos 24 horas de antelación.
      </p>
    </div>
  </div>`;
}

function htmlRecuperacionPassword({ nombre, enlace }) { // arma el HTML del mail de recuperación
  // El link viene armado desde rutasSesion.js con el token de recuperación.
  return `
  <div style="font-family: Arial, Helvetica, sans-serif; background:#f4f4f4; padding:24px;">
    <div style="max-width:520px; margin:auto; background:#ffffff; border-radius:8px; padding:32px; color:#222222;">
      <h1 style="margin:0 0 4px; font-size:22px;">Restablecé tu contraseña</h1>
      <p style="margin:0 0 20px; color:#555555;">Hola ${nombre}, recibimos un pedido para cambiar la contraseña de tu cuenta en Barberia.</p>
      <p style="margin:0 0 24px;">
        <a href="${enlace}" style="display:inline-block; background:#222222; color:#ffffff; text-decoration:none; padding:12px 24px; border-radius:6px; font-weight:bold;">Elegir nueva contraseña</a>
      </p>
      <p style="margin:0 0 8px; font-size:13px; color:#888888;">El link vence en 1 hora y sirve una sola vez.</p>
      <p style="margin:0; font-size:13px; color:#888888;">Si no pediste este cambio, ignorá este mail: tu contraseña actual sigue funcionando.</p>
    </div>
  </div>`;
}

module.exports = { enviarMail, htmlConfirmacionTurno, htmlRecuperacionPassword, formatearFecha }; // exporta las funciones
