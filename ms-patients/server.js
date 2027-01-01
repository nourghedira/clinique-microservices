
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const path = require('path');
const http = require('http');
const { randomUUID } = require('crypto');
const client = require('prom-client');
const db = require('./db');

const HEALTH_PORT = process.env.HEALTH_PORT || 8080;

// Configuration Prometheus
const register = new client.Registry();

register.setDefaultLabels({
  service: 'ms-patients'
});

client.collectDefaultMetrics({
  register
});

// Métrique métier : nombre total de patients
const patientsTotal = new client.Gauge({
  name: 'patients_total',
  help: 'Nombre total de patients enregistrés',
  registers: [register],
  collect() {
    const result = db.prepare(
      'SELECT COUNT(*) AS total FROM patients'
    ).get();

    this.set(result.total);
  }
});

const packageDefinition = protoLoader.loadSync(
  path.join(__dirname, 'patient.proto'),
  {
    keepCase: false,
    longs: String,
    enums: String,
    defaults: true,
    oneofs: true
  }
);

const patientProto = grpc.loadPackageDefinition(packageDefinition).patients;

function getAllPatients(call, callback) {
  const patients = db.prepare('SELECT * FROM patients').all();
  callback(null, { patients });
}

function getPatient(call, callback) {
  const patient = db.prepare(
    'SELECT * FROM patients WHERE id = ?'
  ).get(call.request.id);

  if (!patient) {
    return callback({
      code: grpc.status.NOT_FOUND,
      message: 'Patient non trouvé'
    });
  }

  callback(null, patient);
}

function createPatient(call, callback) {
  const { nom, prenom, dateNaissance, telephone, email } = call.request;
  const id = randomUUID();

  db.prepare(`
    INSERT INTO patients (id, nom, prenom, dateNaissance, telephone, email)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, nom, prenom, dateNaissance, telephone, email);

  callback(null, { id, nom, prenom, dateNaissance, telephone, email });
}

function updatePatient(call, callback) {
  const { id, nom, prenom, dateNaissance, telephone, email } = call.request;

  const existing = db.prepare(
    'SELECT * FROM patients WHERE id = ?'
  ).get(id);

  if (!existing) {
    return callback({
      code: grpc.status.NOT_FOUND,
      message: 'Patient non trouvé'
    });
  }

  db.prepare(`
    UPDATE patients SET nom=?, prenom=?, dateNaissance=?, telephone=?, email=?
    WHERE id=?
  `).run(nom, prenom, dateNaissance, telephone, email, id);

  callback(null, { id, nom, prenom, dateNaissance, telephone, email });
}

function deletePatient(call, callback) {
  const existing = db.prepare(
    'SELECT * FROM patients WHERE id = ?'
  ).get(call.request.id);

  if (!existing) {
    return callback({
      code: grpc.status.NOT_FOUND,
      message: 'Patient non trouvé'
    });
  }

  db.prepare('DELETE FROM patients WHERE id = ?').run(call.request.id);

  callback(null, { success: true });
}

// Serveur HTTP : santé et métriques Prometheus
const healthServer = http.createServer(async (req, res) => {
  if (req.url === '/health' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });

    return res.end(JSON.stringify({
      status: 'UP',
      service: 'ms-patients'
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

function main() {
  healthServer.listen(HEALTH_PORT, '0.0.0.0', () => {
    console.log(`Health check MS Patients disponible sur le port ${HEALTH_PORT}`);
    console.log(`Prometheus Metrics MS Patients disponible sur le port ${HEALTH_PORT}/metrics`);
  });

  const server = new grpc.Server();

  server.addService(patientProto.PatientService.service, {
    getAllPatients,
    getPatient,
    createPatient,
    updatePatient,
    deletePatient
  });

  server.bindAsync(
    '0.0.0.0:50051',
    grpc.ServerCredentials.createInsecure(),
    (err, port) => {
      if (err) {
        console.error('Erreur démarrage serveur:', err);
        return;
      }

      console.log(`MS Patients démarré sur le port ${port}`);
    }
  );
}

main();
