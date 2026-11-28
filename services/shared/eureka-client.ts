export interface ServiceInstance {
  instanceId: string;
  appName: string;
  host: string;
  port: number;
  healthUrl: string;
  status: 'UP' | 'DOWN';
  registeredAt: string;
  lastHeartbeatAt: string;
  metadata?: Record<string, string>;
}

export function getEurekaUrl(): string {
  return (process.env.EUREKA_URL || 'http://127.0.0.1:8761').replace(/\/+$/, '');
}

export async function registerWithEureka(params: {
  appName: string;
  instanceId: string;
  host?: string;
  port: number;
  metadata?: Record<string, string>;
}): Promise<{ stop: () => Promise<void> }> {
  const eurekaUrl = getEurekaUrl();
  const appName = params.appName.toUpperCase();
  const host = params.host || '127.0.0.1';
  const payload = {
    instanceId: params.instanceId,
    appName,
    host,
    port: params.port,
    healthUrl: `http://${host}:${params.port}/health`,
    metadata: params.metadata || {},
  };

  const registerOnce = async () => {
    const res = await fetch(`${eurekaUrl}/eureka/apps/${encodeURIComponent(appName)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(`Eureka registration failed for ${params.instanceId}: ${res.status}`);
    }
  };

  await registerOnce();

  const heartbeatInterval = setInterval(async () => {
    try {
      const res = await fetch(
        `${eurekaUrl}/eureka/apps/${encodeURIComponent(appName)}/${encodeURIComponent(params.instanceId)}`,
        { method: 'PUT' },
      );
      if (res.status === 404) {
        await registerOnce();
      }
    } catch {
      // Heartbeat will retry on next interval
    }
  }, 15_000);

  if (typeof heartbeatInterval.unref === 'function') {
    heartbeatInterval.unref();
  }

  return {
    stop: async () => {
      clearInterval(heartbeatInterval);
      try {
        await fetch(
          `${eurekaUrl}/eureka/apps/${encodeURIComponent(appName)}/${encodeURIComponent(params.instanceId)}`,
          { method: 'DELETE' },
        );
      } catch {
        // Ignore deregistration error on shutdown
      }
    },
  };
}

export async function discoverInstances(appName: string): Promise<ServiceInstance[]> {
  const eurekaUrl = getEurekaUrl();
  const normalized = appName.toUpperCase();
  const res = await fetch(`${eurekaUrl}/eureka/apps/${encodeURIComponent(normalized)}`);
  if (!res.ok) {
    throw new Error(`Service discovery failed for ${normalized} (${res.status})`);
  }
  const data = (await res.json()) as { instances: ServiceInstance[] };
  return (data.instances || []).filter((inst) => inst.status === 'UP');
}

export class RoundRobinLoadBalancer {
  private counters = new Map<string, number>();
  private dispatchStats = new Map<string, number>();

  async pickInstance(appName: string): Promise<ServiceInstance> {
    const normalized = appName.toUpperCase();
    const instances = await discoverInstances(normalized);
    if (instances.length === 0) {
      throw new Error(`No UP instances registered in Eureka for ${normalized}`);
    }
    const current = this.counters.get(normalized) || 0;
    const chosen = instances[current % instances.length];
    this.counters.set(normalized, current + 1);
    this.dispatchStats.set(
      chosen.instanceId,
      (this.dispatchStats.get(chosen.instanceId) || 0) + 1,
    );
    return chosen;
  }

  getStats(): Record<string, number> {
    return Object.fromEntries(this.dispatchStats.entries());
  }

  async callService(
    appName: string,
    path: string,
    options: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
      maxRetries?: number;
      timeoutMs?: number;
    } = {},
  ): Promise<{ response: Response; instance: ServiceInstance }> {
    const maxRetries = options.maxRetries ?? 2;
    const timeoutMs = options.timeoutMs ?? 12_000;
    let lastError: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const instance = await this.pickInstance(appName);
      const targetUrl = `http://${instance.host}:${instance.port}${path}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetch(targetUrl, {
          method: options.method || 'GET',
          headers: options.headers,
          body: options.body,
          signal: controller.signal,
        });
        clearTimeout(timer);
        return { response, instance };
      } catch (err) {
        clearTimeout(timer);
        lastError = err;
        if (attempt === maxRetries) {
          throw err;
        }
      }
    }
    throw lastError;
  }
}

export const sharedLoadBalancer = new RoundRobinLoadBalancer();
