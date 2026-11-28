import 'dotenv/config';
import express from 'express';
import { createApiGatewayRouter } from './index.ts';

const app = express();
const port = Number(process.env.GATEWAY_PORT || 8080);

app.use('/api', createApiGatewayRouter());

app.listen(port, '0.0.0.0', () => {
  console.log(`[API-GATEWAY] Standalone gateway listening on port ${port}`);
});
