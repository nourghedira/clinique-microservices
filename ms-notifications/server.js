
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const path = require('path');
const http = require('http');
const { Kafka } = require('kafkajs');
const dbPromise = require('./db');

const HEALTH_PORT = process.env.HEALTH_PORT || 8080;

const kafka = new Kafka({
  clientId: 'ms-notifications',
  brokers: [process.env.KAFKA_BROKER || 'localhost:9092']
});

const consumer = kafka.consumer({ groupId: 'notifications-group' });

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

const notificationProto = grpc.loadPackageDefinition(packageDefinition).notifications;

async function getAllNotifications(call, callback) {
  try {
    const { notifications } = await dbPromise;
    const docs = await notifications.find().exec();
    callback(null, { notifications: docs.map(d => d.toJSON()) });
  } catch (err) {
    callback({
      code: grpc.status.INTERNAL,
      message: 'Erreur récupération notifications'
    });
  }
}

async function getNotificationsByPatient(call, callback) {
  try {
    const { notifications } = await dbPromise;
    const docs = await notifications.find({
      selector: { patientId: call.request.patientId }
    }).exec();

    callback(null, { notifications: docs.map(d => d.toJSON()) });
  } catch (err) {
    callback({
      code: grpc.status.INTERNAL,
      message: 'Erreur récupération notifications'
    });
  }
}

async function startKafkaConsumer() {
  await consumer.connect();
  await consumer.subscribe({ topic: 'rdv-cree', fromBeginning: true });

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

// Endpoint HTTP de santé
const healthServer = http.createServer((req, res) => {
  if (req.url === '/health' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      status: 'UP',
      service: 'ms-notifications'
    }));
  }

  res.writeHead(404);
  res.end();
});

async function main() {
  await dbPromise;
  await startKafkaConsumer();
  console.log('Kafka consumer connecté');

  healthServer.listen(HEALTH_PORT, '0.0.0.0', () => {
    console.log(`Health check MS Notifications disponible sur le port ${HEALTH_PORT}`);
  });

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
  process.exit(1);
});
