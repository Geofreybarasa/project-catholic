import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/permissions.js';
import { sacramentsToEdit, updateSacrament, startHousehold, requestsPage, sendRequest, answerRequest } from './records.service.js';

export const recordRoutes = Router();
const can = requirePermission('membership.manage');
const person = '/institutions/:institutionId/people/:personId';
const requests = '/institutions/:institutionId/requests';
const parish = (req) => Number(req.params.institutionId);
const num = (v) => Number(v) || 0;
const optional = z.string().trim().max(160).default('').transform((v) => v || null);
const sacrament = z.object({
  parishName: z.string().trim().min(2).max(160),
  date: z.string().default('').refine((v) => !v || new Date(v) <= new Date()).transform((v) => v || null),
  minister: optional, registerNumber: optional, sponsors: optional,
});

async function showSacraments(req, res, status = 200, message = '') {
  const data = await sacramentsToEdit(parish(req), num(req.params.personId));
  if (!data) return res.status(404).send('Person not found in this parish.');
  res.status(status).render('sacrament-edit', { ...data, parishId: parish(req), message });
}
recordRoutes.get(`${person}/sacraments/edit`, can, (req, res) => showSacraments(req, res));
recordRoutes.post(`${person}/sacraments/:recordId/edit`, can, async (req, res) => {
  const result = sacrament.safeParse(req.body);
  if (!result.success) return showSacraments(req, res, 400, 'Enter the parish and check the date.');
  try {
    await updateSacrament(parish(req), req.session.userId, num(req.params.personId), num(req.params.recordId), result.data);
  } catch (error) {
    if (error.message === 'NOT_FOUND') return res.status(404).send('Record not found.');
    throw error;
  }
  return showSacraments(req, res, 200, 'Corrected.');
});

recordRoutes.post(`${person}/household`, can, async (req, res) => {
  const name = String(req.body?.name ?? '').trim().slice(0, 120);
  if (name.length < 3) return res.status(400).send('Give the new household a name. Go back and try again.');
  try {
    await startHousehold(parish(req), req.session.userId, num(req.params.personId), name, req.body?.children === 'on');
  } catch (error) {
    if (error.message === 'NOT_FOUND') return res.status(404).send('Person not found in this parish.');
    throw error;
  }
  res.redirect(`/institutions/${parish(req)}/people/${num(req.params.personId)}`);
});

async function showRequests(req, res, status = 200, message = '') {
  res.status(status).render('requests', { ...(await requestsPage(parish(req))), parishId: parish(req), message });
}
recordRoutes.get(requests, can, (req, res) => showRequests(req, res));
recordRoutes.post(requests, can, async (req, res) => {
  const kind = req.body?.kind === 'transfer' ? 'transfer' : 'details';
  const r = { kind, toParish: num(req.body?.toParish), personId: num(req.body?.personId) || null,
    note: String(req.body?.note ?? '').trim().slice(0, 1000) };
  if (!r.toParish || r.note.length < 5 || (kind === 'transfer' && !r.personId)) {
    return showRequests(req, res, 400, 'Choose the parish, write a note and, for a transfer, choose the person.');
  }
  try {
    await sendRequest(parish(req), req.session.userId, r);
  } catch (error) {
    if (error.code === '23505') return showRequests(req, res, 409, 'A transfer for this person is already waiting.');
    if (error.message === 'NOT_FOUND') return showRequests(req, res, 400, 'Check the parish and person.');
    throw error;
  }
  return showRequests(req, res, 200, 'Request sent.');
});
recordRoutes.post(`${requests}/:id/answer`, can, async (req, res) => {
  const decision = ['accepted', 'declined', 'answered'].includes(req.body?.decision) ? req.body.decision : null;
  const reply = String(req.body?.reply ?? '').trim().slice(0, 1000) || null;
  if (!decision || (decision === 'answered' && !reply)) return showRequests(req, res, 400, 'Write a reply first.');
  try {
    await answerRequest(parish(req), req.session.userId, num(req.params.id), decision, reply);
  } catch (error) {
    if (error.message === 'NOT_FOUND') return showRequests(req, res, 409, 'That request can no longer be accepted.');
    throw error;
  }
  return showRequests(req, res, 200, 'Done.');
});