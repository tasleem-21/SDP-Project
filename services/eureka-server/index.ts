import express from 'express';
import type { Server } from 'http';
import type { ServiceInstance } from '../shared/eureka-client.ts';

const LEASE_EXPIRATION_MS = 45_000;

export function createEurekaServerApp() {
  const app = express();
  app.use(express.json());

  const registry = new Map<string, Map<string, ServiceInstance>>();
  const startedAt = Date.now();

  const evictStaleInstances = () => {
    const now = Date.now();
    for (const [appName, instances] of registry.entries()) {
      for (const [instanceId, instance] of instances.entries()) {
        const lastBeat = new Date(instance.lastHeartbeatAt).getTime();
        if (now - lastBeat > LEASE_EXPIRATION_MS) {
          instances.delete(instanceId);
        }
      }
      if (instances.size === 0) {
        registry.delete(appName);
      }
    }
  };

  const evictionTimer = setInterval(evictStaleInstances, 15_000);
  if (typeof evictionTimer.unref === 'function') {
    evictionTimer.unref();
  }

  app.get('/health', (_req, res) => {
    evictStaleInstances();
    let totalInstances = 0;
    for (const map of registry.values()) {
      totalInstances += map.size;
    }
    res.json({
      service: 'EUREKA-SERVER',
      status: 'UP',
      registeredServices: registry.size,
      totalInstances,
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    });
  });

  // Register a microservice instance
  app.post('/eureka/apps/:appName', (req, res) => {
    const appName = req.params.appName.toUpperCase();
    const { instanceId, host, port, healthUrl, metadata } = req.body || {};
    if (!instanceId || !host || !port) {
      return res.status(400).json({
        error: 'INVALID_REGISTRATION',
        message: 'instanceId, host, and port are required.',
      });
    }

    if (!registry.has(appName)) {
      registry.set(appName, new Map());
    }

    const nowIso = new Date().toISOString();
    const existing = registry.get(appName)!.get(instanceId);
    const instance: ServiceInstance = {
      instanceId: String(instanceId),
      appName,
      host: String(host),
      port: Number(port),
      healthUrl: String(healthUrl || `http://${host}:${port}/health`),
      status: 'UP',
      registeredAt: existing?.registeredAt || nowIso,
      lastHeartbeatAt: nowIso,
      metadata: typeof metadata === 'object' && metadata ? metadata : {},
    };

    registry.get(appName)!.set(instance.instanceId, instance);
    return res.status(201).json({ message: 'Registered', instance });
  });

  // Renew heartbeat lease
  app.put('/eureka/apps/:appName/:instanceId', (req, res) => {
    const appName = req.params.appName.toUpperCase();
    const instanceId = req.params.instanceId;
    const appMap = registry.get(appName);
    const instance = appMap?.get(instanceId);
    if (!instance) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Instance not registered.' });
    }
    instance.lastHeartbeatAt = new Date().toISOString();
    instance.status = 'UP';
    return res.json({ message: 'Heartbeat renewed', instance });
  });

  // Deregister an instance
  app.delete('/eureka/apps/:appName/:instanceId', (req, res) => {
    const appName = req.params.appName.toUpperCase();
    const instanceId = req.params.instanceId;
    const appMap = registry.get(appName);
    if (!appMap || !appMap.has(instanceId)) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Instance not found.' });
    }
    appMap.delete(instanceId);
    if (appMap.size === 0) {
      registry.delete(appName);
    }
    return res.json({ message: 'Deregistered', instanceId });
  });

  // List all registered applications and instances
  app.get('/eureka/apps', (_req, res) => {
    evictStaleInstances();
    const applications = Array.from(registry.entries()).map(([name, map]) => ({
      name,
      instanceCount: map.size,
      instances: Array.from(map.values()),
    }));
    res.json({
      eurekaServer: 'UP',
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      applications,
    });
  });

  // Discover instances for a specific application
  app.get('/eureka/apps/:appName', (req, res) => {
    evictStaleInstances();
    const appName = req.params.appName.toUpperCase();
    const appMap = registry.get(appName);
    const instances = appMap ? Array.from(appMap.values()) : [];
    res.json({
      appName,
      instanceCount: instances.length,
      instances,
    });
  });

  return { app, stopTimer: () => clearInterval(evictionTimer) };
}

export async function startEurekaServer(port = Number(process.env.EUREKA_PORT || 8761)): Promise<{
  server: Server;
  port: number;
  stop: () => Promise<void>;
}> {
  const { app, stopTimer } = createEurekaServerApp();
  return new Promise((resolve, reject) => {
    const server = app.listen(port, '0.0.0.0', () => {
      resolve({
        server,
        port,
        stop: () =>
          new Promise<void>((done) => {
            stopTimer();
            server.close(() => done());
          }),
      });
    });
    server.on('error', reject);
  });
}

// Allow running standalone in Docker container
if (process.argv[1] && process.argv[1].endsWith('eureka-server/index.ts')) {
  startEurekaServer().then(({ port }) => {
    console.log(`[EUREKA-SERVER] Listening on port ${port}`);
  });
}
