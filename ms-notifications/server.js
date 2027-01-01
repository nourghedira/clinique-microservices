
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const path = require('path');
const http = require('http');
const { Kafka } = require('kafkajs');
const client = require('prom-client');
const dbPromise = require('./db');

const HEALTH_PORT = process.env.HEALTH_PORT || 8080;

// Configuration Prometheus
const register = new client.Registry();

register.setDefaultLabels({
  service: 'ms-notifications'
});

client.collectDefaultMetrics({
  register
});

// Métrique métier : nombre total de notifications
const notificationsTotal = new client.Gauge({
  name: 'notifications_total',
  help: 'Nombre total de notifications enregistrées',
  registers: [register],
  async collect() {
    const { notifications } = await dbPromise;
    const docs = await notifications.find().exec();
    this.set(docs.length);
  }
});

// Configuration Kafka
const kafka = new Kafka({
  clientId: 'ms-notifications',
  brokers: [process.env.KAFKA_BROKER || 'localhost:9092']
});

const consumer = kafka.consumer({
  groupId: 'notifications-group'
});

// Chargement Proto
const packageDefinition = protoLoader.loadSync(
  path.join(__dirname, 'notification.proto'),
  {
    keepCase: false,
    longs: String,
    enums: String,
    defaults: true,
    oneofs: true
  }
);

const notificationProto = grpc.loadPackageDefinition(
  packageDefinition
).notifications;

// Récupérer toutes les notifications
async function getAllNotifications(call, callback) {
  try {
    const { notifications } = await dbPromise;
    const docs = await notifications.find().exec();

    callback(null, {
      notifications: docs.map(d => d.toJSON())
    });
  } catch (err) {
    callback({
      code: grpc.status.INTERNAL,
      message: 'Erreur récupération notifications'
    });
  }
}

// Récupérer les notifications d'un patient
async function getNotificationsByPatient(call, callback) {
  try {
    const { notifications } = await dbPromise;

    const docs = await notifications.find({
      selector: {
        patientId: call.request.patientId
      }
    }).exec();

    callback(null, {
      notifications: docs.map(d => d.toJSON())
    });
  } catch (err) {
    callback({
      code: grpc.status.INTERNAL,
      message: 'Erreur récupération notifications'
    });
  }
}

// Consommateur Kafka
async function startKafkaConsumer() {
  await consumer.connect();

  await consumer.subscribe({
    topic: 'rdv-cree',
    fromBeginning: true
  });

  await consumer.run({
    eachMessage: async ({ message }) => {
      const rdv = JSON.parse(message.value.toString());

      console.log('Événement Kafka reçu :', rdv);

      const { notifications, persistNotifications, createId } = await dbPromise;

      await notifications.insert({
        id: createId(),
        patientId: rdv.patientId,
        message: `Votre rendez-vous avec Dr. ${rdv.medecin} est confirmé pour le ${rdv.date} à ${rdv.heure}`,
        date: new Date().toISOString(),
        type: 'rdv_cree'
      });

      await persistNotifications(notifications);

      console.log('Notification enregistrée');
    }
  });
}

// Serveur HTTP : santé et métriques Prometheus
const healthServer = http.createServer(async (req, res) => {
  if (req.url === '/health' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'application/json'
    });

    return res.end(JSON.stringify({
      status: 'UP',
      service: 'ms-notifications'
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
  // Initialisation de RxDB
  await dbPromise;

  // Démarrer HTTP avant Kafka
  healthServer.listen(HEALTH_PORT, '0.0.0.0', () => {
    console.log(`Health check MS Notifications disponible sur le port ${HEALTH_PORT}`);
    console.log(`Prometheus Metrics disponible sur le port ${HEALTH_PORT}/metrics`);
  });

  // Connexion Kafka sans bloquer HTTP et gRPC
  try {
    await startKafkaConsumer();
    console.log('Kafka consumer connecté');
  } catch (err) {
    console.error('Kafka indisponible au démarrage :', err.message);
  }

  // Démarrage gRPC
  const server = new grpc.Server();

  server.addService(notificationProto.NotificationService.service, {
    getAllNotifications,
    getNotificationsByPatient
  });

  server.bindAsync(
    '0.0.0.0:50053',
    grpc.ServerCredentials.createInsecure(),
    (err, port) => {
      if (err) {
        console.error('Erreur démarrage serveur:', err);
        return;
      }

      console.log(`MS Notifications démarré sur le port ${port}`);
    }
  );
}

main().catch(err => {
  console.error('Erreur démarrage MS Notifications:', err);
});
