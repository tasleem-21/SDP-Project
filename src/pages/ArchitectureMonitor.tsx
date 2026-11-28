import { Play, RefreshCw } from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { api, extractApiError } from '../services/api';
import type { EurekaRegistryResponse, LoadBalanceProbeResponse } from '../types';

interface OpenApiPathItem {
  [method: string]: {
    tags?: string[];
    summary?: string;
    security?: unknown[];
  };
}

interface OpenApiDoc {
  info: { title: string; version: string; description: string };
  paths: Record<string, OpenApiPathItem>;
}

export const ArchitectureMonitor: React.FC = () => {
  const [registry, setRegistry] = useState<EurekaRegistryResponse | null>(null);
  const [openApi, setOpenApi] = useState<OpenApiDoc | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [probeService, setProbeService] = useState<'EXAM-SERVICE' | 'EVALUATION-SERVICE'>(
    'EXAM-SERVICE',
  );
  const [probeCount, setProbeCount] = useState(6);
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<LoadBalanceProbeResponse | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [regRes, docRes] = await Promise.all([
        api.get<EurekaRegistryResponse>('/gateway/registry'),
        api.get<OpenApiDoc>('/docs/openapi.json'),
      ]);
      setRegistry(regRes.data);
      setOpenApi(docRes.data);
    } catch (err) {
      setError(extractApiError(err, 'Failed to query Eureka Service Registry.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleRunProbe = async () => {
    setProbing(true);
    setError(null);
    try {
      const res = await api.post<LoadBalanceProbeResponse>('/gateway/load-balance-probe', {
        serviceName: probeService,
        count: probeCount,
      });
      setProbeResult(res.data);
      await loadData();
    } catch (err) {
      setError(extractApiError(err, 'Load balancer probe failed.'));
    } finally {
      setProbing(false);
    }
  };

  const allEndpoints: Array<{ method: string; path: string; tag: string; summary: string; secured: boolean }> = [];
  if (openApi?.paths) {
    for (const [pathKey, methods] of Object.entries(openApi.paths)) {
      for (const [method, details] of Object.entries(methods)) {
        allEndpoints.push({
          method: method.toUpperCase(),
          path: `/api${pathKey}`,
          tag: details.tags?.[0] || 'General',
          summary: details.summary || '',
          secured: Boolean(details.security && details.security.length > 0),
        });
      }
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Eureka Service Discovery & Load Balancing
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Live microservice registrations, API Gateway routing table, round-robin load balancer
            probe, and OpenAPI 3.0 contract.
          </p>
        </div>
        <button
          type="button"
          onClick={loadData}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Registry</span>
        </button>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Eureka Registered Instances Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Eureka Registered Microservices
            </h2>
            <p className="text-xs text-slate-500">
              Eureka Server: {registry?.eureka.eurekaServer || '—'} · Uptime:{' '}
              <span className="font-mono tabular-nums">
                {registry?.eureka.uptimeSeconds ?? 0}s
              </span>
            </p>
          </div>
          <a
            href="/api/docs/openapi.json"
            target="_blank"
            rel="noreferrer"
            className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
          >
            Download OpenAPI JSON
          </a>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
              <tr>
                <th className="px-6 py-3">Application</th>
                <th className="px-6 py-3">Instance ID</th>
                <th className="px-6 py-3">Endpoint</th>
                <th className="px-6 py-3">Status</th>
                <th className="px-6 py-3 text-right">Gateway Dispatches</th>
                <th className="px-6 py-3 text-right">Last Heartbeat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {registry?.eureka.applications.flatMap((app) =>
                app.instances.map((inst) => (
                  <tr key={inst.instanceId} className="hover:bg-slate-50">
                    <td className="px-6 py-3 font-medium text-slate-900">{app.name}</td>
                    <td className="px-6 py-3 font-mono text-xs text-slate-700">
                      {inst.instanceId}
                    </td>
                    <td className="px-6 py-3 font-mono text-xs text-slate-600 tabular-nums">
                      {inst.host}:{inst.port}
                    </td>
                    <td className="px-6 py-3">
                      <span
                        className={`text-xs font-semibold ${
                          inst.status === 'UP' ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {inst.status}
                      </span>
                    </td>
                    <td className="px-6 py-3 text-right font-mono tabular-nums text-slate-900">
                      {registry.loadBalancerDispatchCounts[inst.instanceId] ?? 0}
                    </td>
                    <td className="px-6 py-3 text-right font-mono text-xs tabular-nums text-slate-500">
                      {new Date(inst.lastHeartbeatAt).toLocaleTimeString()}
                    </td>
                  </tr>
                )),
              )}
              {!loading && (!registry || registry.eureka.applications.length === 0) && (
                <tr>
                  <td colSpan={6} className="px-6 py-8 text-center text-slate-500">
                    No microservice instances currently registered.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Live Round-Robin Load Balancer Verification */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Live Round-Robin Load Balancer Probe
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Dispatch live HTTP requests through the API Gateway to replicated microservice
              instances discovered via Eureka.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={probeService}
              onChange={(e) =>
                setProbeService(e.target.value as 'EXAM-SERVICE' | 'EVALUATION-SERVICE')
              }
              aria-label="Target service"
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            >
              <option value="EXAM-SERVICE">lb://EXAM-SERVICE (2 instances)</option>
              <option value="EVALUATION-SERVICE">lb://EVALUATION-SERVICE (2 instances)</option>
            </select>
            <select
              value={probeCount}
              onChange={(e) => setProbeCount(Number(e.target.value))}
              aria-label="Request count"
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-900"
            >
              <option value={4}>4 requests</option>
              <option value={6}>6 requests</option>
              <option value={8}>8 requests</option>
              <option value={10}>10 requests</option>
            </select>
            <button
              type="button"
              onClick={handleRunProbe}
              disabled={probing}
              className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="w-4 h-4" />
              <span>{probing ? 'Running Probe...' : 'Run Load-Balance Test'}</span>
            </button>
          </div>
        </div>

        {probeResult && (
          <div className="space-y-4 pt-2 border-t border-slate-200">
            <div className="grid sm:grid-cols-3 gap-4">
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-md">
                <p className="text-xs text-slate-500">Target Route</p>
                <p className="mt-1 font-mono text-sm font-semibold text-slate-900">
                  {probeResult.lbUri}
                </p>
              </div>
              {Object.entries(probeResult.distribution).map(([instId, count]) => (
                <div key={instId} className="p-4 bg-slate-50 border border-slate-200 rounded-md">
                  <p className="text-xs text-slate-500 font-mono">{instId}</p>
                  <p className="mt-1 font-mono text-lg font-bold tabular-nums text-blue-700">
                    {count} / {probeResult.totalRequests} requests
                  </p>
                </div>
              ))}
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="px-4 py-2">Request #</th>
                    <th className="px-4 py-2">Served By Instance</th>
                    <th className="px-4 py-2">Port</th>
                    <th className="px-4 py-2">HTTP Status</th>
                    <th className="px-4 py-2 text-right">Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 font-mono tabular-nums">
                  {probeResult.trace.map((item) => (
                    <tr key={item.seq}>
                      <td className="px-4 py-2 text-slate-500">#{item.seq}</td>
                      <td className="px-4 py-2 text-slate-900 font-medium">{item.instanceId}</td>
                      <td className="px-4 py-2 text-slate-600">{item.port}</td>
                      <td className="px-4 py-2 text-emerald-700">{item.status} OK</td>
                      <td className="px-4 py-2 text-right text-slate-600">{item.latencyMs} ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* OpenAPI Endpoint Reference */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">
            API Gateway Endpoints (OpenAPI 3.0)
          </h2>
          <p className="text-xs text-slate-500">
            All requests are routed through the API Gateway using Eureka service discovery.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
              <tr>
                <th className="px-6 py-3">Method</th>
                <th className="px-6 py-3">Endpoint</th>
                <th className="px-6 py-3">Service</th>
                <th className="px-6 py-3">Auth</th>
                <th className="px-6 py-3">Description</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {allEndpoints.map((ep, idx) => (
                <tr key={`${ep.method}-${ep.path}-${idx}`} className="hover:bg-slate-50">
                  <td className="px-6 py-2.5 font-mono text-xs font-semibold text-blue-700">
                    {ep.method}
                  </td>
                  <td className="px-6 py-2.5 font-mono text-xs text-slate-900">{ep.path}</td>
                  <td className="px-6 py-2.5 text-xs text-slate-600 whitespace-nowrap">{ep.tag}</td>
                  <td className="px-6 py-2.5 text-xs text-slate-600 whitespace-nowrap">
                    {ep.secured ? 'JWT Bearer' : 'Public'}
                  </td>
                  <td className="px-6 py-2.5 text-xs text-slate-600">{ep.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
