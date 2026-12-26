import express from 'express';
import helmet from 'helmet';

export const app = express();

app.use(helmet());

app.get('/', (req, res) => {
  res.send('Mkatoliki is running');
});