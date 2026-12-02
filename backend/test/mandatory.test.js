const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test, after } = require('node:test');
const db = require('../src/config/db');

const apiBaseUrl = process.env.API_BASE_URL || 'http://127.0.0.1:3000/api';

const candidateDocumentKeys = [];
const testUserIds = [];
const testStudentIds = [];
const testCandidateIds = [];
const testFiliereIds = [];
const testCourseIds = [];

async function request(path, { method = 'GET', body, file, token } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let requestBody;
  if (file) {
    const formData = new FormData();
    for (const [key, value] of Object.entries(body || {})) formData.append(key, value);
    formData.append('diplome', new Blob([file.content], { type: file.type }), file.name);
    requestBody = formData;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    requestBody = JSON.stringify(body);
  }
  const response = await fetch(`${apiBaseUrl}${path}`, { method, headers, body: requestBody });
  const contentType = response.headers.get('content-type') || '';
  let payload = null;
  if (response.status !== 204 && contentType.includes('application/json')) {
    payload = await response.json();
  } else if (response.status !== 204) {
    const text = await response.text();
    payload = text ? { text } : null;
  }
  return { status: response.status, payload };
}

async function login(email, password = 'password') {
  const { status, payload } = await request('/auth/login', {
    method: 'POST',
    body: { email, password }
  });
  return { status, payload };
}

async function createTestFiliere() {
  const { rows } = await db.query(
    `INSERT INTO filieres (code, nom) VALUES ($1, $2) RETURNING id`,
    [`TST-${randomUUID().slice(0, 8)}`, `Filière test ${randomUUID().slice(0, 8)}`]
  );
  testFiliereIds.push(rows[0].id);
  return rows[0].id;
}

async function createTestStudent(filiereId) {
  const { rows } = await db.query(
    `INSERT INTO etudiants (numero_etudiant, filiere_id, niveau, annee_academique)
     VALUES ($1, $2, 'L2', '2026-2027') RETURNING id`,
    [`SIG-M-${randomUUID().slice(0, 20)}`, filiereId]
  );
  testStudentIds.push(rows[0].id);
  return rows[0].id;
}

after(async () => {
  for (const storageKey of candidateDocumentKeys) {
    try {
      const { removeFile, getStoredPath } = require('../src/middleware/candidate-document');
      await removeFile(getStoredPath(storageKey));
    } catch (e) { /* ignore */ }
  }
  if (testCourseIds.length) {
    await db.query('DELETE FROM unites_enseignement WHERE id = ANY($1::bigint[])', [testCourseIds]);
  }
  if (testStudentIds.length) {
    await db.query('DELETE FROM etudiants WHERE id = ANY($1::bigint[])', [testStudentIds]);
  }
  if (testUserIds.length) {
    await db.query('UPDATE etudiants SET utilisateur_id = NULL WHERE utilisateur_id = ANY($1::bigint[])', [testUserIds]);
    await db.query('DELETE FROM utilisateurs WHERE id = ANY($1::bigint[])', [testUserIds]);
  }
  if (testCandidateIds.length) {
    await db.query('DELETE FROM etudiants WHERE candidat_id = ANY($1::bigint[])', [testCandidateIds]);
    await db.query('DELETE FROM candidats WHERE id = ANY($1::bigint[])', [testCandidateIds]);
  }
  if (testFiliereIds.length) {
    await db.query('DELETE FROM filieres WHERE id = ANY($1::bigint[])', [testFiliereIds]);
  }
  await db.end();
});

test('Connexion invalide avec mauvais mot de passe', async () => {
  const result = await login('admin@sigis.local', 'mauvais-mot-de-passe');
  assert.equal(result.status, 401);
  assert.equal(result.payload.error, 'Identifiants incorrects.');
});

test('Connexion avec compte inexistant', async () => {
  const result = await login('inconnu@sigis.local', 'password');
  assert.equal(result.status, 401);
});

test('Admission avec diplôme JPEG valide', async () => {
  const filiereId = await createTestFiliere();
  const email = `test-${randomUUID()}@example.test`;
  const result = await request('/admission', {
    method: 'POST',
    body: {
      nom: 'Test', prenom: 'JPEG', email,
      filiere_id: filiereId, niveau_souhaite: 'L1', annee_academique: '2026-2027'
    },
    file: {
      content: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]),
      type: 'image/jpeg', name: 'diplome.jpg'
    }
  });
  assert.equal(result.status, 201);
  const candidateId = result.payload.candidate.id;
  testCandidateIds.push(candidateId);
  const { rows } = await db.query(
    `SELECT mime_type FROM pieces_candidature WHERE candidat_id = $1 AND type_document = 'DIPLOME'`,
    [candidateId]
  );
  assert.equal(rows[0].mime_type, 'image/jpeg');
});

test('Admission avec diplôme PNG valide', async () => {
  const filiereId = await createTestFiliere();
  const email = `test-${randomUUID()}@example.test`;
  const result = await request('/admission', {
    method: 'POST',
    body: {
      nom: 'Test', prenom: 'PNG', email,
      filiere_id: filiereId, niveau_souhaite: 'L1', annee_academique: '2026-2027'
    },
    file: {
      content: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      type: 'image/png', name: 'diplome.png'
    }
  });
  assert.equal(result.status, 201);
  const candidateId = result.payload.candidate.id;
  testCandidateIds.push(candidateId);
  const { rows } = await db.query(
    `SELECT mime_type FROM pieces_candidature WHERE candidat_id = $1 AND type_document = 'DIPLOME'`,
    [candidateId]
  );
  assert.equal(rows[0].mime_type, 'image/png');
});

test('Rejet du doublon email + année (majuscules)', async () => {
  const filiereId = await createTestFiliere();
  const email = `test-${randomUUID()}@example.test`;
  await request('/admission', {
    method: 'POST',
    body: {
      nom: 'Test', prenom: 'Un', email,
      filiere_id: filiereId, niveau_souhaite: 'L1', annee_academique: '2026-2027'
    },
    file: { content: Buffer.from('%PDF-1.7\n'), type: 'application/pdf', name: 'd1.pdf' }
  });
  const duplicate = await request('/admission', {
    method: 'POST',
    body: {
      nom: 'Test', prenom: 'Deux', email: email.toUpperCase(),
      filiere_id: filiereId, niveau_souhaite: 'L1', annee_academique: '2026-2027'
    },
    file: { content: Buffer.from('%PDF-1.7\n'), type: 'application/pdf', name: 'd2.pdf' }
  });
  assert.equal(duplicate.status, 409);
  const rows = await db.query('SELECT id FROM candidats WHERE email = $1 AND annee_academique = $2', [email, '2026-2027']);
  testCandidateIds.push(rows.rows[0].id);
});

test('RBAC: ETUDIANT ne peut pas lister les utilisateurs', async () => {
  const { status, payload } = await login('etudiant@sigis.local');
  assert.equal(status, 200);
  const result = await request('/users', { token: payload.token });
  assert.equal(result.status, 403);
});

test('RBAC: ETUDIANT ne peut pas créer une UE', async () => {
  const { status, payload } = await login('etudiant@sigis.local');
  assert.equal(status, 200);
  const result = await request('/scolarite/courses', {
    method: 'POST', token: payload.token,
    body: { code: 'UE-NO', intitule: 'Interdit', filiere_id: 1, niveau: 'L2', semestre: 3, ects: 5 }
  });
  assert.equal(result.status, 403);
});

test('RBAC: ETUDIANT ne peut pas saisir une note', async () => {
  const { status, payload } = await login('etudiant@sigis.local');
  assert.equal(status, 200);
  const result = await request('/notes', {
    method: 'POST', token: payload.token,
    body: { inscription_ue_id: 1, type_evaluation: 'CC', note: 10 }
  });
  assert.equal(result.status, 403);
});

test('RBAC: SCOLARITE peut créer une UE', async () => {
  const { status, payload } = await login('scolarite@sigis.local');
  assert.equal(status, 200);
  const filiereId = await createTestFiliere();
  const result = await request('/scolarite/courses', {
    method: 'POST', token: payload.token,
    body: { code: `UE-S-${randomUUID().slice(0, 8)}`, intitule: 'UE scolarité', filiere_id: filiereId, niveau: 'L2', semestre: 3, ects: 5 }
  });
  assert.equal(result.status, 201);
  testCourseIds.push(result.payload.course.id);
});