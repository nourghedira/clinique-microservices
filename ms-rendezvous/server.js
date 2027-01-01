
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const path = require('path');
const http = require('http');
const { randomUUID } = require('crypto');
const { Kafka } = require('kafkajs');
const client = require('prom-client');
const db = require('./db');

const HEALTH_PORT = process.env.HEALTH_PORT || 8080;

// Configuration Prometheus
const register = new client.Registry();

register.setDefaultLabels({
  service: 'ms-rendezvous'
});

client.collectDefaultMetrics({
  register
});

// Métrique métier : nombre total de rendez-vous
const rendezvousTotal = new client.Gauge({
  name: 'rendezvous_total',
  help: 'Nombre total de rendez-vous enregistrés',
  registers: [register],
  collect() {
    const result = db.prepare(
      'SELECT COUNT(*) AS total FROM rendezvous'
    ).get();

    this.set(result.total);
  }
});

// Configuration Kafka
const kafka = new Kafka({
  clientId: 'ms-rendezvous',
  brokers: [process.env.KAFKA_BROKER || 'localhost:9092']
});

const producer = kafka.producer();

// Chargement Proto
const packageDefinition = protoLoader.loadSync(
  path.join(__dirname, 'rendezvous.proto'),
  {
    keepCase: false,
    longs: String,
    enums: String,
    defaults: true,
    oneofs: true
  }
);

const rendezvousProto = grpc.loadPackageDefinition(packageDefinition).rendezvous;

// Récupérer tous les rendez-vous
function getAllRendezvous(call, callback) {
  const rendezvous = db.prepare('SELECT * FROM rendezvous').all();
  callback(null, { rendezvous });
}

// Récupérer un rendez-vous
function getRendezvous(call, callback) {
  const rdv = db.prepare(
    'SELECT * FROM rendezvous WHERE id = ?'
  ).get(call.request.id);

  if (!rdv) {
    return callback({
      code: grpc.status.NOT_FOUND,
      message: 'Rendez-vous non trouvé'
    });
  }

  callback(null, rdv);
}

// Créer un rendez-vous
async function createRendezvous(call, callback) {
  try {
    const { patientId, medecin, date, heure, motif } = call.request;
    const id = randomUUID();
    const statut = 'en_attente';

    db.prepare(`
      INSERT INTO rendezvous (id, patientId, medecin, date, heure, motif, statut)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, patientId, medecin, date, heure, motif, statut);

    await producer.send({
      topic: 'rdv-cree',
      messages: [{
        value: JSON.stringify({
          id,
          patientId,
          medecin,
          date,
          heure,
          motif,
          statut
        })
      }]
    });

    console.log('Événement Kafka publié : rdv-cree');

    callback(null, {
      id,
      patientId,
      medecin,
      date,
      heure,
      motif,
      statut
    });
  } catch (err) {
    console.error('Erreur création rendez-vous:', err);

    callback({
      code: grpc.status.INTERNAL,
      message: 'Erreur lors de la création du rendez-vous'
    });
  }
}

// Modifier un rendez-vous
function updateRendezvous(call, callback) {
  const { id, patientId, medecin, date, heure, motif, statut } = call.request;

  const existing = db.prepare(
    'SELECT * FROM rendezvous WHERE id = ?'
  ).get(id);

  if (!existing) {
    return callback({
      code: grpc.status.NOT_FOUND,
      message: 'Rendez-vous non trouvé'
    });
  }

  db.prepare(`
    UPDATE rendezvous SET patientId=?, medecin=?, date=?, heure=?, motif=?, statut=?
    WHERE id=?
  `).run(patientId, medecin, date, heure, motif, statut, id);

  callback(null, {
    id,
    patientId,
    medecin,
    date,
    heure,
    motif,
    statut
  });
}

// Supprimer un rendez-vous
function deleteRendezvous(call, callback) {
  const existing = db.prepare(
    'SELECT * FROM rendezvous WHERE id = ?'
  ).get(call.request.id);

  if (!existing) {
    return callback({
      code: grpc.status.NOT_FOUND,
      message: 'Rendez-vous non trouvé'
    });
  }

  db.prepare('DELETE FROM rendezvous WHERE id = ?').run(call.request.id);

  callback(null, { success: true });
}

// Serveur HTTP : santé et métriques Prometheus
const healthServer = http.createServer(async (req, res) => {
  if (req.url === '/health' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'application/json'
    });

    return res.end(JSON.stringify({
      status: 'UP',
      service: 'ms-rendezvous'
    }));
  }

  if (req.url === '/metrics' && req.method === 'GET') {
    try {
      res.writeHead(200, {
        'Content-Type': register.contentType
      });

      return res.end(await register.metrics());
    } catch (err) {
      console.error('Erreur génération métriques:', err);
      res.writeHead(500);
      return res.end('Erreur génération métriques');
    }
  }

  res.writeHead(404);
  res.end();
});

// Démarrage des services
async function main() {
  // HTTP démarre indépendamment de Kafka
  healthServer.listen(HEALTH_PORT, '0.0.0.0', () => {
    console.log(`Health check MS Rendez-vous disponible sur le port ${HEALTH_PORT}`);
    console.log(`Prometheus Metrics disponible sur le port ${HEALTH_PORT}/metrics`);
  });

  // Connexion Kafka
  try {
    await producer.connect();
    console.log('Kafka producer connecté');
  } catch (err) {
    console.error('Kafka indisponible au démarrage :', err.message);
  }

  // Démarrage gRPC
  const server = new grpc.Server();

  server.addService(rendezvousProto.RendezvousService.service, {
    getAllRendezvous,
    getRendezvous,
    createRendezvous,
    updateRendezvous,
    deleteRendezvous
  });

  server.bindAsync(
    '0.0.0.0:50052',
    grpc.ServerCredentials.createInsecure(),
    (err, port) => {
      if (err) {
        console.error('Erreur démarrage serveur:', err);
        return;
      }

      console.log(`MS Rendez-vous démarré sur le port ${port}`);
    }
  );
}

main().catch(err => {
  console.error('Erreur démarrage MS Rendez-vous:', err);
});
