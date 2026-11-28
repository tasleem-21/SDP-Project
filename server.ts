import 'dotenv/config';
import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createApiGatewayRouter } from './services/api-gateway/index.ts';
import { startAuthService } from './services/auth-service/index.ts';
import { startEurekaServer } from './services/eureka-server/index.ts';
import { startEvaluationService } from './services/evaluation-service/index.ts';
import { startExamService } from './services/exam-service/index.ts';
import { startSubmissionService } from './services/submission-service/index.ts';

async function bootstrapMicroservicesCluster() {
  const eurekaPort = Number(process.env.EUREKA_PORT || 8761);
  process.env.EUREKA_URL = process.env.EUREKA_URL || `http://127.0.0.1:${eurekaPort}`;

  // 1. Start Eureka Service Discovery Server first
  const eureka = await startEurekaServer(eurekaPort);
  console.log(`[CLUSTER] Eureka Server started on port ${eureka.port}`);

  // 2. Start all business microservices (including replicated EXAM & EVALUATION instances for real Load Balancing)
  const authPort = Number(process.env.AUTH_SERVICE_PORT || 8081);
  const examPort1 = Number(process.env.EXAM_SERVICE_PORT || 8082);
  const examPort2 = Number(process.env.EXAM_SERVICE_PORT_2 || 8092);
  const submissionPort = Number(process.env.SUBMISSION_SERVICE_PORT || 8083);
  const evalPort1 = Number(process.env.EVALUATION_SERVICE_PORT || 8084);
  const evalPort2 = Number(process.env.EVALUATION_SERVICE_PORT_2 || 8094);

  const started = await Promise.all([
    startAuthService(authPort, `auth-service-${authPort}`),
    startExamService(examPort1, `exam-service-1`),
    startExamService(examPort2, `exam-service-2`),
    startSubmissionService(submissionPort, `submission-service-${submissionPort}`),
    startEvaluationService(evalPort1, `evaluation-service-1`),
    startEvaluationService(evalPort2, `evaluation-service-2`),
  ]);

  console.log(
    `[CLUSTER] Registered ${started.length} microservice instances with Eureka (${process.env.EUREKA_URL})`,
  );

  return {
    stopAll: async () => {
      await Promise.all(started.map((s) => s.stop()));
      await eureka.stop();
    },
  };
}

async function startServer() {
  const cluster = await bootstrapMicroservicesCluster();

  const app = express();
  const PORT = Number(process.env.PORT || process.env.GATEWAY_PORT || 3000);

  // Mount centralized API Gateway at /api
  app.use('/api', createApiGatewayRouter());

  // Serve Vite dev middleware in development or built static dist in production
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[API-GATEWAY + FRONTEND] EduAssess Global listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = async () => {
    httpServer.close();
    await cluster.stopAll();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('[FATAL] Failed to start EduAssess Global server:', err);
  process.exit(1);
});
