const jwt = require('jsonwebtoken');

const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'agimenez';

// Middleware per a verificar el token JWT
const verifyJWT = (request, reply, done) => {
  const token = request.headers['authorization']?.split(' ')[1];

  if (!token) {
    return reply.status(401).send({ error: 'Token no proporcionat.' });
  }

  jwt.verify(token, process.env.JWT_SECRET, (err, decoded) => {
    if (err) {
      return reply.status(401).send({ error: 'Token no vàlid.' });
    }

    // Token vàlid
    request.user = decoded;
    done();
  });
};

// Només l'usuari administrador pot executar accions de gestió.
const verifyAdmin = (request, reply, done) => {
  if (!request.user || request.user.username !== ADMIN_USERNAME) {
    return reply.status(403).send({ error: "No tens permisos d'administrador." });
  }
  done();
};

module.exports = { verifyJWT, verifyAdmin, ADMIN_USERNAME };
