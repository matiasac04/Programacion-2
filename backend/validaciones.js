const esFechaIsoValida = (valor) => { // dice si el valor es una fecha AAAA-MM-DD válida
    if (typeof valor !== "string") return false; // si no es texto, no sirve
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valor.trim()); // separa año, mes y día con una expresión regular
    if (!m) return false; // si no tiene el formato, es inválida
    const anio = Number(m[1]); // convierte el año a número
    const mes = Number(m[2]); // convierte el mes a número
    const dia = Number(m[3]); // convierte el día a número
    if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return false; // descarta meses y días fuera de rango

    const d = new Date(Date.UTC(anio, mes - 1, dia)); // arma la fecha en UTC
    return d.getUTCFullYear() === anio && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia; // confirma que el día exista de verdad
};

const errorFecha = (valor) => // valida una fecha y devuelve el error o null
    esFechaIsoValida(valor) ? null : "La fecha no tiene un formato válido (se espera AAAA-MM-DD)."; // si es válida no hay error; si no, devuelve el mensaje

const esHoraValida = (valor) => { // dice si el valor es una hora HH:MM válida
    if (typeof valor !== "string") return false; // si no es texto, no sirve
    const m = /^(\d{2}):(\d{2})$/.exec(valor.trim()); // separa hora y minutos
    if (!m) return false; // si no tiene el formato, es inválida
    const h = Number(m[1]); // convierte la hora a número
    const min = Number(m[2]); // convierte los minutos a número
    return h >= 0 && h <= 23 && min >= 0 && min <= 59; // chequea que estén en rango
};

const errorHora = (valor) => // valida una hora y devuelve el error o null
    esHoraValida(valor) ? null : "La hora no tiene un formato válido (se espera HH:MM)."; // si es válida no hay error; si no, devuelve el mensaje

const PASSWORD_MIN = 8; // mínimo de caracteres de la contraseña
const PASSWORD_MAX_BYTES = 72; // máximo de bytes que acepta bcrypt

const errorPassword = (valor) => { // valida la contraseña
    if (typeof valor !== "string" || !valor) return "Falta la contraseña."; // si no vino o no es texto, avisa
    if (valor.length < PASSWORD_MIN) return `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres.`; // si es corta, avisa
    if (Buffer.byteLength(valor, "utf8") > PASSWORD_MAX_BYTES) return "La contraseña es demasiado larga."; // si ocupa muchos bytes, avisa
    return null; // si está bien, no hay error
};

const esIdValido = (valor) => { // dice si el valor es un id positivo
    const n = Number(valor); // lo convierte a número
    return Number.isInteger(n) && n > 0; // tiene que ser entero y mayor que cero
};

const errorId = (valor) => (esIdValido(valor) ? null : "El identificador no es válido."); // devuelve el error del id o null

const errorTelefono = (valor) => { // valida el teléfono
    if (valor == null || String(valor).trim() === "") return null; // si viene vacío, está permitido
    return /^[0-9]{6,20}$/.test(String(valor).trim()) // prueba que tenga solo dígitos, entre 6 y 20
        ? null // si cumple, no hay error
        : "El teléfono debe contener solo números (entre 6 y 20 dígitos)."; // si no, devuelve el mensaje
};

module.exports = { // exporta las validaciones para usarlas en las rutas
    errorFecha, // validación de fecha
    errorHora, // validación de hora
    errorPassword, // validación de contraseña
    errorId, // validación de id
    errorTelefono, // validación de teléfono
};
