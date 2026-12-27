import { Router } from 'express';
import multer from 'multer';

// Reads the form (and its image) before the forged-form check runs
export const announcementUpload = Router();
const read = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } })
  .single('image');

announcementUpload.post('/institutions/:institutionId/announcements', (req, res, next) => {
  if (!req.session.userId) return res.redirect('/login');
  read(req, res, (error) => {
    if (error) return res.status(400).send('The image must be 5 MB or smaller. Go back and try again.');
    next();
  });
});