const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalizeEnrollmentBody } = require('../src/middleware/enrollment-contract');

function runMiddleware(body) {
  const req = { body };
  let nextCalled = false;
  let response;
  const res = {
    status(status) {
      response = { status };
      return this;
    },
    json(payload) {
      response.payload = payload;
      return response;
    }
  };
  normalizeEnrollmentBody(req, res, () => { nextCalled = true; });
  return { req, nextCalled, response };
}

test('enrollment contract accepts the frontend UE field and normalizes it', () => {
  const result = runMiddleware({ etudiant_id: '12', unite_enseignement_id: '34', annee_academique: '2026-2027' });
  assert.equal(result.nextCalled, true);
  assert.equal(result.req.body.ue_id, '34');
  assert.equal('unite_enseignement_id' in result.req.body, false);
});

test('enrollment contract preserves the documented ue_id field', () => {
  const result = runMiddleware({ etudiant_id: '12', ue_id: 34, annee_academique: '2026-2027' });
  assert.equal(result.nextCalled, true);
  assert.equal(result.req.body.ue_id, 34);
});

test('enrollment contract rejects conflicting UE field aliases', () => {
  const result = runMiddleware({ ue_id: 34, unite_enseignement_id: 35 });
  assert.equal(result.nextCalled, false);
  assert.equal(result.response.status, 400);
});
