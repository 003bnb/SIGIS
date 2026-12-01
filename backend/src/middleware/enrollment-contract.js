function normalizeEnrollmentBody(req, res, next) {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return next();

  const alias = body.unite_enseignement_id;
  if (alias !== undefined && body.ue_id !== undefined && String(alias) !== String(body.ue_id)) {
    return res.status(400).json({ error: 'Les champs ue_id et unite_enseignement_id ne peuvent pas avoir des valeurs différentes.' });
  }
  if (body.ue_id === undefined && alias !== undefined) body.ue_id = alias;
  delete body.unite_enseignement_id;
  return next();
}

module.exports = { normalizeEnrollmentBody };
