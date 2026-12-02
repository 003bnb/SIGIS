const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { after, test } = require('node:test');
const db = require('../src/config/db');
const { getStoredPath, removeFile } = require('../src/middleware/candidate-document');

const apiBaseUrl = process.env.API_BASE_URL || 'http://127.0.0.1:3000/api';
const candidateIds = [];
const candidateDocumentKeys = [];
const testStudentIds = [];
const testUserIds = [];
const testCourseIds = [];
const testEnrollmentIds = [];
const testFiliereIds = [];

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
  const response = await fetch(`${apiBaseUrl}${path}`, {
    method,
    headers,
    body: requestBody
  });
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

async function download(path, token) {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  return {
    status: response.status,
    contentType: response.headers.get('content-type'),
    content: Buffer.from(await response.arrayBuffer())
  };
}

async function login(email) {
  const { status, payload } = await request('/auth/login', {
    method: 'POST',
    body: { email, password: 'password' }
  });
  assert.equal(status, 200);
  return payload;
}

test('admission acceptance creates one student file and role access stays scoped', async (t) => {
  t.after(async () => {
    for (const storageKey of candidateDocumentKeys) {
      await removeFile(getStoredPath(storageKey));
    }
    if (testEnrollmentIds.length) {
      await db.query('DELETE FROM inscriptions_ue WHERE id = ANY($1::bigint[])', [testEnrollmentIds]);
    }
    if (testCourseIds.length) {
      await db.query('DELETE FROM unites_enseignement WHERE id = ANY($1::bigint[])', [testCourseIds]);
    }
    if (testUserIds.length) {
      await db.query('UPDATE etudiants SET utilisateur_id = NULL WHERE utilisateur_id = ANY($1::bigint[])', [testUserIds]);
      await db.query('DELETE FROM utilisateurs WHERE id = ANY($1::bigint[])', [testUserIds]);
    }
    if (testStudentIds.length) {
      await db.query('DELETE FROM etudiants WHERE id = ANY($1::bigint[])', [testStudentIds]);
    }
    if (candidateIds.length) {
      await db.query('DELETE FROM etudiants WHERE candidat_id = ANY($1::bigint[])', [candidateIds]);
      await db.query('DELETE FROM candidats WHERE id = ANY($1::bigint[])', [candidateIds]);
    }
    if (testFiliereIds.length) {
      await db.query('DELETE FROM filieres WHERE id = ANY($1::bigint[])', [testFiliereIds]);
    }
    await db.end();
  });

  const [{ token: adminToken }, studentUser, { token: staffToken }] = await Promise.all([
    login('admin@sigis.local'),
    login('etudiant@sigis.local'),
    login('scolarite@sigis.local')
  ]);
  const programs = await request('/scolarite/programs');
  assert.equal(programs.status, 200);
  const programId = programs.payload.programs[0]?.id;
  assert.ok(programId, 'seed data should include a program');

  const missingProgram = await request('/admission', {
    method: 'POST',
    body: {
      nom: 'Test',
      prenom: 'Validation',
      email: `test-${randomUUID()}@example.test`,
      niveau_souhaite: 'L1',
      annee_academique: '2026-2027'
    }
  });
  assert.equal(missingProgram.status, 400);

  const invalidCandidateLevel = await request('/admission', {
    method: 'POST',
    body: {
      nom: 'Test',
      prenom: 'Niveau',
      email: `test-${randomUUID()}@example.test`,
      filiere_id: programId,
      niveau_souhaite: 'D1',
      annee_academique: '2026-2027'
    }
  });
  assert.equal(invalidCandidateLevel.status, 400);

  const invalidCandidateYear = await request('/admission', {
    method: 'POST',
    body: {
      nom: 'Test',
      prenom: 'Année',
      email: `test-${randomUUID()}@example.test`,
      filiere_id: programId,
      niveau_souhaite: 'L1',
      annee_academique: '2026-2028'
    }
  });
  assert.equal(invalidCandidateYear.status, 400);

  const invalidStudentLevel = await request('/scolarite/students', {
    method: 'POST',
    token: adminToken,
    body: {
      numero_etudiant: `SIG-T-${randomUUID().slice(0, 20)}`,
      filiere_id: programId,
      niveau: 'D1',
      annee_academique: '2026-2027'
    }
  });
  assert.equal(invalidStudentLevel.status, 400);

  const invalidStudentYear = await request('/scolarite/students', {
    method: 'POST',
    token: adminToken,
    body: {
      numero_etudiant: `SIG-T-${randomUUID().slice(0, 20)}`,
      filiere_id: programId,
      niveau: 'L1',
      annee_academique: '2026-2028'
    }
  });
  assert.equal(invalidStudentYear.status, 400);

  const email = `test-${randomUUID()}@example.test`;
  const validDiploma = {
    content: '%PDF-1.7\nSIGIS test diploma',
    type: 'application/pdf',
    name: 'diplome.pdf'
  };
  const missingDiploma = await request('/admission', {
    method: 'POST',
    body: {
      nom: 'Candidat',
      prenom: 'SansPiece',
      email: `test-${randomUUID()}@example.test`,
      filiere_id: programId,
      niveau_souhaite: 'L1',
      annee_academique: '2026-2027'
    }
  });
  assert.equal(missingDiploma.status, 400);

  const invalidDiploma = await request('/admission', {
    method: 'POST',
    body: {
      nom: 'Candidat',
      prenom: 'FichierInvalide',
      email: `test-${randomUUID()}@example.test`,
      filiere_id: programId,
      niveau_souhaite: 'L1',
      annee_academique: '2026-2027'
    },
    file: { content: 'not a pdf', type: 'application/pdf', name: 'fake.pdf' }
  });
  assert.equal(invalidDiploma.status, 400);

  const oversizedDiploma = await request('/admission', {
    method: 'POST',
    body: {
      nom: 'Candidat',
      prenom: 'FichierVolumineux',
      email: `test-${randomUUID()}@example.test`,
      filiere_id: programId,
      niveau_souhaite: 'L1',
      annee_academique: '2026-2027'
    },
    file: {
      content: Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(5 * 1024 * 1024)]),
      type: 'application/pdf',
      name: 'volumineux.pdf'
    }
  });
  assert.equal(oversizedDiploma.status, 413);

  const created = await request('/admission', {
    method: 'POST',
    body: {
      nom: 'Candidat',
      prenom: 'Integration',
      email,
      filiere_id: programId,
      niveau_souhaite: 'L1',
      annee_academique: '2026-2027'
    },
    file: validDiploma
  });
  assert.equal(created.status, 201);
  const candidateId = created.payload.candidate.id;
  candidateIds.push(candidateId);
  const savedDocument = await db.query(
    `SELECT storage_key FROM pieces_candidature
     WHERE candidat_id = $1 AND type_document = 'DIPLOME'`,
    [candidateId]
  );
  assert.equal(savedDocument.rowCount, 1);
  candidateDocumentKeys.push(savedDocument.rows[0].storage_key);

  const duplicate = await request('/admission', {
    method: 'POST',
    body: {
      nom: 'Candidat',
      prenom: 'Doublon',
      email: email.toUpperCase(),
      filiere_id: programId,
      niveau_souhaite: 'L1',
      annee_academique: '2026-2027'
    },
    file: validDiploma
  });
  assert.equal(duplicate.status, 409);

  const adminDownload = await download(`/admission/${candidateId}/documents/diplome`, adminToken);
  assert.equal(adminDownload.status, 200);
  assert.match(adminDownload.contentType, /^application\/pdf/);
  assert.equal(adminDownload.content.subarray(0, 5).toString(), '%PDF-');
  const studentDownload = await download(`/admission/${candidateId}/documents/diplome`, studentUser.token);
  assert.equal(studentDownload.status, 403);

  const studentAccess = await request('/admission', { token: studentUser.token });
  assert.equal(studentAccess.status, 403);

  const accepted = await request(`/admission/${candidateId}/status`, {
    method: 'PATCH',
    token: adminToken,
    body: { statut: 'ACCEPTE' }
  });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.payload.candidate.statut, 'ACCEPTE');
  assert.match(accepted.payload.student.numero_etudiant, /^SIG-2026-\d{6,}$/);

  const studentFiles = await db.query(
    'SELECT id, numero_etudiant FROM etudiants WHERE candidat_id = $1',
    [candidateId]
  );
  assert.equal(studentFiles.rowCount, 1);
  assert.equal(studentFiles.rows[0].numero_etudiant, accepted.payload.student.numero_etudiant);

  const acceptedAgain = await request(`/admission/${candidateId}/status`, {
    method: 'PATCH',
    token: adminToken,
    body: { statut: 'ACCEPTE' }
  });
  assert.equal(acceptedAgain.status, 200);
  assert.equal(acceptedAgain.payload.student.id, accepted.payload.student.id);
  assert.equal((await db.query('SELECT id FROM etudiants WHERE candidat_id = $1', [candidateId])).rowCount, 1);

  const refusalWithoutReason = await request(`/admission/${candidateId}/status`, {
    method: 'PATCH',
    token: adminToken,
    body: { statut: 'REFUSE' }
  });
  assert.equal(refusalWithoutReason.status, 400);

  const rejectedAfterAdmission = await request(`/admission/${candidateId}/status`, {
    method: 'PATCH',
    token: adminToken,
    body: { statut: 'REFUSE', notes_admin: 'Admission corrigée par erreur.' }
  });
  assert.equal(rejectedAfterAdmission.status, 200);
  assert.equal(rejectedAfterAdmission.payload.student.statut, 'RADIE');

  const staffCorrection = await request(`/admission/${candidateId}/status`, {
    method: 'PATCH',
    token: staffToken,
    body: { statut: 'EN_ATTENTE' }
  });
  assert.equal(staffCorrection.status, 403);

  const reopened = await request(`/admission/${candidateId}/status`, {
    method: 'PATCH',
    token: adminToken,
    body: { statut: 'EN_ATTENTE' }
  });
  assert.equal(reopened.status, 200);

  const reaccepted = await request(`/admission/${candidateId}/status`, {
    method: 'PATCH',
    token: adminToken,
    body: { statut: 'ACCEPTE' }
  });
  assert.equal(reaccepted.status, 200);
  assert.equal(reaccepted.payload.student.statut, 'RADIE');

  const ownStudent = await db.query(
    `SELECT id FROM etudiants
     WHERE utilisateur_id = (SELECT id FROM utilisateurs WHERE email = $1)`,
    ['etudiant@sigis.local']
  );
  assert.equal(ownStudent.rowCount, 1, 'seed student should be linked to the demo account');
  const ownTranscript = await request(`/notes/student/${ownStudent.rows[0].id}/transcript`, {
    token: studentUser.token
  });
  assert.equal(ownTranscript.status, 200);
  assert.equal(ownTranscript.payload.summary.average, 15.04);

  const testCourses = await db.query(
    'SELECT id, filiere_id FROM unites_enseignement ORDER BY id LIMIT 2'
  );
  assert.equal(testCourses.rowCount, 2, 'seed data should include at least two courses');

  const invalidDatabaseInserts = [
    () => db.query(
      `INSERT INTO candidats (nom, prenom, email, filiere_id, niveau_souhaite, annee_academique)
       VALUES ('Test', 'Niveau', $1, $2, 'D1', '2026-2027')`,
      [`test-${randomUUID()}@example.test`, testCourses.rows[0].filiere_id]
    ),
    () => db.query(
      `INSERT INTO candidats (nom, prenom, email, filiere_id, niveau_souhaite, annee_academique)
       VALUES ('Test', 'Année', $1, $2, 'L1', '2026-2028')`,
      [`test-${randomUUID()}@example.test`, testCourses.rows[0].filiere_id]
    ),
    () => db.query(
      `INSERT INTO etudiants (numero_etudiant, filiere_id, niveau, annee_academique)
       VALUES ($1, $2, 'D1', '2026-2027')`,
      [`SIG-T-${randomUUID().slice(0, 20)}`, testCourses.rows[0].filiere_id]
    ),
    () => db.query(
      `INSERT INTO etudiants (numero_etudiant, filiere_id, niveau, annee_academique)
       VALUES ($1, $2, 'L1', '2026-2028')`,
      [`SIG-T-${randomUUID().slice(0, 20)}`, testCourses.rows[0].filiere_id]
    )
  ];
  for (const invalidInsert of invalidDatabaseInserts) {
    await assert.rejects(invalidInsert(), (error) => error.code === '23514');
  }

  await assert.rejects(
    db.query(
      `INSERT INTO unites_enseignement (code, intitule, filiere_id, niveau, semestre, ects)
       VALUES ($1, 'Semestre invalide', $2, 'L2', 11, 5)`,
      [`UE-T-${randomUUID().slice(0, 20)}`, testCourses.rows[0].filiere_id]
    ),
    (error) => error.code === '23514'
  );

  const testStudent = await db.query(
    `INSERT INTO etudiants (numero_etudiant, filiere_id, niveau, annee_academique)
     VALUES ($1, $2, 'L2', '2026-2027')
     RETURNING id`,
    [`SIG-T-${randomUUID().slice(0, 20)}`, testCourses.rows[0].filiere_id]
  );
  const testStudentId = testStudent.rows[0].id;
  testStudentIds.push(testStudentId);

  const invalidStudentUpdate = await request(`/scolarite/students/${testStudentId}`, {
    method: 'PATCH',
    token: adminToken,
    body: { niveau: 'D1' }
  });
  assert.equal(invalidStudentUpdate.status, 400);

  const invalidStudentYearUpdate = await request(`/scolarite/students/${testStudentId}`, {
    method: 'PATCH',
    token: adminToken,
    body: { annee_academique: '2026-2028' }
  });
  assert.equal(invalidStudentYearUpdate.status, 400);

  await assert.rejects(
    db.query(
      `INSERT INTO inscriptions_ue (etudiant_id, ue_id, annee_academique)
       VALUES ($1, $2, '2026-2028')`,
      [testStudentId, testCourses.rows[0].id]
    ),
    (error) => error.code === '23514'
  );

  const registrations = [];
  for (const course of testCourses.rows) {
    const registration = await db.query(
      `INSERT INTO inscriptions_ue (etudiant_id, ue_id, annee_academique)
       VALUES ($1, $2, '2026-2027')
       RETURNING id`,
      [testStudentId, course.id]
    );
    registrations.push(registration.rows[0].id);
  }
  await db.query(
    `INSERT INTO notes (inscription_ue_id, type_evaluation, note)
     VALUES ($1, 'CC', 14)`,
    [registrations[0]]
  );
  const incompleteTranscript = await request(
    `/notes/student/${testStudentId}/transcript`,
    { token: adminToken }
  );
  assert.equal(incompleteTranscript.status, 200);
  assert.equal(incompleteTranscript.payload.courses[0].average, 14);
  assert.equal(incompleteTranscript.payload.courses[1].average, null);
  assert.equal(incompleteTranscript.payload.summary.average, null);

  const forbiddenTranscript = await request(`/notes/student/${accepted.payload.student.id}/transcript`, {
    token: studentUser.token
  });
  assert.equal(forbiddenTranscript.status, 403);

  const usersAccess = await request('/users', { token: staffToken });
  assert.equal(usersAccess.status, 403);

  const createdUser = await request('/users', {
    method: 'POST',
    token: adminToken,
    body: {
      nom_complet: 'Compte Test',
      email: `test-user-${randomUUID()}@example.test`,
      password: 'Password123!',
      role: 'ETUDIANT'
    }
  });
  assert.equal(createdUser.status, 201);
  assert.equal(createdUser.payload.user.role, 'ETUDIANT');
  testUserIds.push(createdUser.payload.user.id);

  const duplicateUser = await request('/users', {
    method: 'POST',
    token: adminToken,
    body: {
      nom_complet: 'Compte Test Doublon',
      email: createdUser.payload.user.email,
      password: 'Password123!',
      role: 'ETUDIANT'
    }
  });
  assert.equal(duplicateUser.status, 409);

  const listedUsers = await request('/users', { token: adminToken });
  assert.equal(listedUsers.status, 200);
  assert.ok(listedUsers.payload.users.some((user) => user.id === createdUser.payload.user.id));

  const linkedStudent = await db.query(
    `INSERT INTO etudiants (numero_etudiant, filiere_id, niveau, annee_academique)
     VALUES ($1, $2, 'L1', '2026-2027')
     RETURNING id`,
    [`SIG-T-${randomUUID().slice(0, 20)}`, testCourses.rows[0].filiere_id]
  );
  const linkedStudentId = linkedStudent.rows[0].id;
  testStudentIds.push(linkedStudentId);

  const linked = await request(`/users/${createdUser.payload.user.id}`, {
    method: 'PATCH',
    token: adminToken,
    body: { etudiant_id: linkedStudentId }
  });
  assert.equal(linked.status, 200);
  const linkedCheck = await db.query('SELECT utilisateur_id FROM etudiants WHERE id = $1', [linkedStudentId]);
  assert.equal(String(linkedCheck.rows[0].utilisateur_id), String(createdUser.payload.user.id));

  const unlinked = await request(`/users/${createdUser.payload.user.id}`, {
    method: 'PATCH',
    token: adminToken,
    body: { etudiant_id: null }
  });
  assert.equal(unlinked.status, 200);
  const unlinkedCheck = await db.query('SELECT utilisateur_id FROM etudiants WHERE id = $1', [linkedStudentId]);
  assert.equal(unlinkedCheck.rows[0].utilisateur_id, null);

  const deactivated = await request(`/users/${createdUser.payload.user.id}`, {
    method: 'PATCH',
    token: adminToken,
    body: { actif: false }
  });
  assert.equal(deactivated.status, 200);
  assert.equal(deactivated.payload.user.actif, false);

  const deactivatedLogin = await request('/auth/login', {
    method: 'POST',
    body: { email: createdUser.payload.user.email, password: 'Password123!' }
  });
  assert.equal(deactivatedLogin.status, 401);

  const reactivated = await request(`/users/${createdUser.payload.user.id}`, {
    method: 'PATCH',
    token: adminToken,
    body: { actif: true, password: 'NewPassword123!' }
  });
  assert.equal(reactivated.status, 200);
  assert.equal(reactivated.payload.user.actif, true);

  const resetPasswordLogin = await request('/auth/login', {
    method: 'POST',
    body: { email: createdUser.payload.user.email, password: 'NewPassword123!' }
  });
  assert.equal(resetPasswordLogin.status, 200);
  assert.ok(resetPasswordLogin.payload.token);

  const wrongSelfChange = await request('/auth/change-password', {
    method: 'POST',
    token: resetPasswordLogin.payload.token,
    body: { current_password: 'mauvais-mot-de-passe', new_password: 'AnotherPass123!' }
  });
  assert.equal(wrongSelfChange.status, 401);

  const selfChange = await request('/auth/change-password', {
    method: 'POST',
    token: resetPasswordLogin.payload.token,
    body: { current_password: 'NewPassword123!', new_password: 'AnotherPass123!' }
  });
  assert.equal(selfChange.status, 200);

  const selfChangedLogin = await request('/auth/login', {
    method: 'POST',
    body: { email: createdUser.payload.user.email, password: 'AnotherPass123!' }
  });
  assert.equal(selfChangedLogin.status, 200);

  const coursesForStudent = await request('/scolarite/courses', { token: studentUser.token });
  assert.equal(coursesForStudent.status, 200);
  assert.ok(Array.isArray(coursesForStudent.payload.courses));

  const createdCourse = await request('/scolarite/courses', {
    method: 'POST',
    token: staffToken,
    body: {
      code: `UE-TASK-${randomUUID().slice(0, 8)}`,
      intitule: 'UE de test gestion',
      filiere_id: testCourses.rows[0].filiere_id,
      niveau: 'L2',
      semestre: 4,
      ects: 3,
      coefficient: 1
    }
  });
  assert.equal(createdCourse.status, 201);
  const createdCourseId = createdCourse.payload.course.id;
  testCourseIds.push(createdCourseId);

  const updatedCourse = await request(`/scolarite/courses/${createdCourseId}`, {
    method: 'PATCH',
    token: adminToken,
    body: { intitule: 'UE de test gestion mise à jour', semestre: 5 }
  });
  assert.equal(updatedCourse.status, 200);
  assert.equal(updatedCourse.payload.course.semestre, 5);

  const forbiddenCourseCreate = await request('/scolarite/courses', {
    method: 'POST',
    token: studentUser.token,
    body: {
      code: `UE-NO-${randomUUID().slice(0, 8)}`,
      intitule: 'Interdit',
      filiere_id: programId,
      niveau: 'L2',
      semestre: 4,
      ects: 3
    }
  });
  assert.equal(forbiddenCourseCreate.status, 403);

  const createdEnrollment = await request('/scolarite/enrollments', {
    method: 'POST',
    token: adminToken,
    body: {
      etudiant_id: testStudentId,
      ue_id: createdCourseId,
      annee_academique: '2026-2027'
    }
  });
  assert.equal(createdEnrollment.status, 201);
  const createdEnrollmentId = createdEnrollment.payload.enrollment.id;
  testEnrollmentIds.push(createdEnrollmentId);

  const listedEnrollments = await request(
    `/scolarite/enrollments?etudiant_id=${testStudentId}&annee_academique=2026-2027`,
    { token: staffToken }
  );
  assert.equal(listedEnrollments.status, 200);
  assert.ok(listedEnrollments.payload.enrollments.some((entry) => entry.id === createdEnrollmentId));

  const myEnrollments = await request('/scolarite/me/enrollments', { token: studentUser.token });
  assert.equal(myEnrollments.status, 200);
  assert.ok(Array.isArray(myEnrollments.payload.enrollments));

  const deletedEnrollment = await request(`/scolarite/enrollments/${createdEnrollmentId}`, {
    method: 'DELETE',
    token: adminToken
  });
  assert.equal(deletedEnrollment.status, 204);
  testEnrollmentIds.splice(testEnrollmentIds.indexOf(createdEnrollmentId), 1);

  const lockedCourse = await db.query(
    `INSERT INTO unites_enseignement (code, intitule, filiere_id, niveau, semestre, ects)
     VALUES ($1, 'UE verrouillage', $2, 'L2', 4, 6)
     RETURNING id`,
    [`UE-LOCK-${randomUUID().slice(0, 8)}`, testCourses.rows[0].filiere_id]
  );
  testCourseIds.push(lockedCourse.rows[0].id);
  const lockedEnrollment = await db.query(
    `INSERT INTO inscriptions_ue (etudiant_id, ue_id, annee_academique)
     VALUES ($1, $2, '2026-2027')
     RETURNING id`,
    [testStudentId, lockedCourse.rows[0].id]
  );
  testEnrollmentIds.push(lockedEnrollment.rows[0].id);

  const staffGrade = await request('/notes', {
    method: 'POST',
    token: staffToken,
    body: { inscription_ue_id: lockedEnrollment.rows[0].id, type_evaluation: 'CC', note: 11 }
  });
  assert.equal(staffGrade.status, 200);
  assert.equal(staffGrade.payload.grade.verrouillee, true);

  const staffLockedUpdate = await request('/notes', {
    method: 'POST',
    token: staffToken,
    body: { inscription_ue_id: lockedEnrollment.rows[0].id, type_evaluation: 'CC', note: 12 }
  });
  assert.equal(staffLockedUpdate.status, 403);

  const adminUnlockUpdate = await request('/notes', {
    method: 'POST',
    token: adminToken,
    body: { inscription_ue_id: lockedEnrollment.rows[0].id, type_evaluation: 'CC', note: 12, verrouillee: false }
  });
  assert.equal(adminUnlockUpdate.status, 200);
  assert.equal(adminUnlockUpdate.payload.grade.verrouillee, false);

  const examGrade = await request('/notes', {
    method: 'POST',
    token: adminToken,
    body: { inscription_ue_id: lockedEnrollment.rows[0].id, type_evaluation: 'EXAM', note: 8 }
  });
  assert.equal(examGrade.status, 200);
  const retakeGrade = await request('/notes', {
    method: 'POST',
    token: adminToken,
    body: { inscription_ue_id: lockedEnrollment.rows[0].id, type_evaluation: 'RATTRAPAGE', note: 14 }
  });
  assert.equal(retakeGrade.status, 200);

  const transcriptAfterRetake = await request(`/notes/student/${testStudentId}/transcript`, { token: adminToken });
  assert.equal(transcriptAfterRetake.status, 200);
  const retakeCourse = transcriptAfterRetake.payload.courses.find((course) => Number(course.inscription_ue_id) === Number(lockedEnrollment.rows[0].id));
  assert.ok(retakeCourse);
  assert.equal(retakeCourse.exam, 8);
  assert.equal(retakeCourse.rattrapage, 14);
  assert.equal(retakeCourse.exam_retenu, 14);
  assert.equal(retakeCourse.average, 13.2);
  assert.equal(retakeCourse.validee, true);

  const otherProgram = await db.query(`INSERT INTO filieres (code, nom) VALUES ($1, $2) RETURNING id`, [`TST-${randomUUID().slice(0, 8)}`, `Filière test ${randomUUID().slice(0, 8)}`]);
  testFiliereIds.push(otherProgram.rows[0].id);
  const otherProgramCourse = await db.query(
    `INSERT INTO unites_enseignement (code, intitule, filiere_id, niveau, semestre, ects)
     VALUES ($1, 'UE autre programme', $2, 'L2', 4, 3)
     RETURNING id`,
    [`UE-OTH-${randomUUID().slice(0, 8)}`, otherProgram.rows[0].id]
  );
  testCourseIds.push(otherProgramCourse.rows[0].id);

  // Create a separate student for enrollment contract tests to avoid duplicate enrollment conflicts
  const contractTestStudent = await db.query(
    `INSERT INTO etudiants (numero_etudiant, filiere_id, niveau, annee_academique)
     VALUES ($1, $2, 'L2', '2026-2027')
     RETURNING id`,
    [`SIG-CT-${randomUUID().slice(0, 20)}`, testCourses.rows[0].filiere_id]
  );
  testStudentIds.push(contractTestStudent.rows[0].id);
  const contractTestStudentId = contractTestStudent.rows[0].id;

  // Create a second course in the same program for the documented field test
  const sameProgramCourse = await db.query(
    `INSERT INTO unites_enseignement (code, intitule, filiere_id, niveau, semestre, ects)
     VALUES ($1, 'UE même programme', $2, 'L2', 5, 4)
     RETURNING id`,
    [`UE-SAME-${randomUUID().slice(0, 8)}`, testCourses.rows[0].filiere_id]
  );
  testCourseIds.push(sameProgramCourse.rows[0].id);

  // Test enrollment contract: frontend field unite_enseignement_id works
  const enrollmentWithFrontendField = await request('/scolarite/enrollments', {
    method: 'POST',
    token: adminToken,
    body: { etudiant_id: contractTestStudentId, unite_enseignement_id: lockedCourse.rows[0].id, annee_academique: '2026-2027' }
  });
  assert.equal(enrollmentWithFrontendField.status, 201);
  assert.ok(enrollmentWithFrontendField.payload.enrollment.id);
  testEnrollmentIds.push(enrollmentWithFrontendField.payload.enrollment.id);

  // Test enrollment contract: documented ue_id field still works
  const enrollmentWithDocumentedField = await request('/scolarite/enrollments', {
    method: 'POST',
    token: adminToken,
    body: { etudiant_id: contractTestStudentId, ue_id: sameProgramCourse.rows[0].id, annee_academique: '2026-2027' }
  });
  assert.equal(enrollmentWithDocumentedField.status, 201);
  assert.ok(enrollmentWithDocumentedField.payload.enrollment.id);
  testEnrollmentIds.push(enrollmentWithDocumentedField.payload.enrollment.id);

  // Test enrollment contract: conflicting ue_id and unite_enseignement_id returns 400
  const conflictingEnrollment = await request('/scolarite/enrollments', {
    method: 'POST',
    token: adminToken,
    body: { etudiant_id: contractTestStudentId, ue_id: lockedCourse.rows[0].id, unite_enseignement_id: sameProgramCourse.rows[0].id, annee_academique: '2026-2027' }
  });
  assert.equal(conflictingEnrollment.status, 400);
  assert.match(conflictingEnrollment.payload.error, /ne peuvent pas avoir des valeurs diff/);

  const wrongProgramEnrollment = await request('/scolarite/enrollments', {
    method: 'POST',
    token: adminToken,
    body: { etudiant_id: testStudentId, ue_id: otherProgramCourse.rows[0].id, annee_academique: '2026-2027' }
  });
  assert.equal(wrongProgramEnrollment.status, 400);

  const duplicateEnrollment = await request('/scolarite/enrollments', {
    method: 'POST',
    token: adminToken,
    body: { etudiant_id: testStudentId, ue_id: lockedCourse.rows[0].id, annee_academique: '2026-2027' }
  });
  assert.equal(duplicateEnrollment.status, 409);

  const progressionStudent = await db.query(
    `INSERT INTO etudiants (numero_etudiant, filiere_id, niveau, annee_academique)
     VALUES ($1, $2, 'L1', '2026-2027')
     RETURNING id`,
    [`SIG-P-${randomUUID().slice(0, 20)}`, otherProgram.rows[0].id]
  );
  testStudentIds.push(progressionStudent.rows[0].id);
  const adminUserIdRow = await db.query(`SELECT id FROM utilisateurs WHERE email = 'admin@sigis.local' LIMIT 1`);
  const adminUserId = adminUserIdRow.rows[0].id;
  for (let i = 0; i < 5; i += 1) {
    const c = await db.query(
      `INSERT INTO unites_enseignement (code, intitule, filiere_id, niveau, semestre, ects)
       VALUES ($1, $2, $3, 'L1', 1, 12)
       RETURNING id`,
      [`UE-P-${randomUUID().slice(0, 6)}${i}`, `UE progression ${i}`, otherProgram.rows[0].id]
    );
    testCourseIds.push(c.rows[0].id);
    const ins = await db.query(
      `INSERT INTO inscriptions_ue (etudiant_id, ue_id, annee_academique) VALUES ($1, $2, '2026-2027') RETURNING id`,
      [progressionStudent.rows[0].id, c.rows[0].id]
    );
    testEnrollmentIds.push(ins.rows[0].id);
    await db.query(
      `INSERT INTO notes (inscription_ue_id, type_evaluation, note, saisi_par, verrouillee, verrouillee_at)
       VALUES ($1, 'EXAM', $2, $3, TRUE, NOW())`,
      [ins.rows[0].id, i === 4 ? 8 : 12, adminUserId]
    );
  }
  const progressionTranscript = await request(`/notes/student/${progressionStudent.rows[0].id}/transcript`, { token: adminToken });
  assert.equal(progressionTranscript.status, 200);
  assert.equal(progressionTranscript.payload.summary.ects_validated, 48);
  assert.equal(progressionTranscript.payload.summary.ects_required, 60);
  assert.equal(progressionTranscript.payload.summary.annee_validee, false);
  assert.equal(progressionTranscript.payload.summary.decision, 'REDOUBLEMENT');
});
